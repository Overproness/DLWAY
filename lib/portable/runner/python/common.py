"""Shared by the portable runner's commands (train, evaluate, predict, self_check). Part of DLWAY's portable project format, runner template
portable-runner@1: docs/project-format.md describes every file this reads and writes. Python 3.10+; needs torch, numpy, pyarrow and safetensors
(Pillow only for an image dataset, onnx only for the optional ONNX export)."""
import hashlib
import importlib.util
import json
import math
import os
import platform
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

RUNNER_VERSION = "portable-runner@1"
FORMAT_VERSION = 1

# Exit codes (docs/project-format.md, "Running"): 0 completed or stopped, 2 configuration or data error, 3 out of memory, 1 anything else.
EXIT_OK, EXIT_ERROR, EXIT_CONFIG, EXIT_MEMORY = 0, 1, 2, 3

# @@PYTHON_CANONICAL@@


class Fail(Exception):
    """A run that cannot go on, with a stable `code` the caller can act on."""

    def __init__(self, code, message, exit_code=EXIT_CONFIG):
        super().__init__(message)
        self.code = code
        self.exit_code = exit_code


def digest(value):
    return "sha256:" + hashlib.sha256(canonical(value).encode("utf-8")).hexdigest()


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            h.update(chunk)
    return "sha256:" + h.hexdigest()


def now_iso():
    moment = datetime.now(timezone.utc)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + "%03dZ" % (moment.microsecond // 1000)


def atomic_write(path, data):
    """Writes a file so that it is either whole or not there: to a temporary name, then renamed over the real one."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    mode = "wb" if isinstance(data, (bytes, bytearray)) else "w"
    with open(temporary, mode, **({} if mode == "wb" else {"encoding": "utf-8"})) as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temporary, path)


def atomic_json(path, value):
    atomic_write(path, json.dumps(value, indent=2, allow_nan=False, ensure_ascii=False) + "\n")


def read_json(path, what):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise Fail("FILE_MISSING", "%s is not there: %s" % (what, path))
    except ValueError as error:
        raise Fail("FILE_INVALID", "%s is not valid JSON (%s): %s" % (what, error, path))


class Events:
    """`events.jsonl`: one JSON object per line, flushed as it is written, so a person or a program can follow a run live."""

    def __init__(self, path, append):
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.handle = open(path, "a" if append else "w", encoding="utf-8")

    def emit(self, kind, **fields):
        # `t` is a Unix time in milliseconds, so events of a run resumed later still sort.
        event = {"kind": kind, "t": int(time.time() * 1000), **fields}
        self.handle.write(json.dumps(event, allow_nan=False, ensure_ascii=False) + "\n")
        self.handle.flush()
        return event

    def close(self):
        self.handle.close()


# ─── The project: where things are ───────────────────────────────────────────────────────────────


class Context:
    """Everything a run reads, resolved from the run folder through `dlway.json`."""


def open_context(run_dir):
    run_dir = Path(run_dir).resolve()
    if not (run_dir / "config.json").is_file():
        raise Fail("FILE_MISSING", "%s has no config.json: it is not a run folder" % run_dir)
    ctx = Context()
    ctx.run_dir = run_dir
    ctx.root = run_dir.parents[2]
    ctx.project = read_json(ctx.root / "dlway.json", "the project index (dlway.json)")
    if ctx.project.get("format") != "dlway-project":
        raise Fail("FILE_INVALID", "%s is not a DLWAY portable project" % (ctx.root / "dlway.json"))
    if ctx.project.get("formatVersion", 0) > FORMAT_VERSION:
        raise Fail("FORMAT_TOO_NEW", "This project was written by a newer version of the format (%s); this runner understands %d" % (ctx.project.get("formatVersion"), FORMAT_VERSION))
    ctx.config = read_json(run_dir / "config.json", "config.json")
    design = next((d for d in ctx.project["designs"] if d["id"] == ctx.config["designId"]), None)
    if design is None:
        raise Fail("DESIGN_UNKNOWN", "The run names design %s, which dlway.json does not list" % ctx.config["designId"])
    ctx.design_dir = ctx.root / design["path"]
    ctx.ir = read_json(ctx.design_dir / "ir.json", "ir.json")
    ctx.ir_hash = digest(ctx.ir)
    version = None
    for dataset in ctx.project["datasets"]:
        for candidate in dataset["versions"]:
            if candidate["id"] == ctx.config["datasetVersionId"]:
                version = candidate
    if version is None:
        raise Fail("DATASET_UNKNOWN", "The run names dataset version %s, which dlway.json does not list" % ctx.config["datasetVersionId"])
    ctx.version = version
    ctx.version_dir = ctx.root / version["path"]
    ctx.manifest = read_json(ctx.version_dir / "manifest.json", "the dataset manifest")
    return ctx


def verify_inputs(ctx, events=None):
    """The hashes the run recorded must be the hashes of what is on disk, before anything trains on it."""
    if ctx.config["irHash"] != ctx.ir_hash:
        raise Fail("IR_HASH_MISMATCH", "ir.json hashes to %s, but the run was configured for %s" % (ctx.ir_hash, ctx.config["irHash"]))
    if ctx.config["dataContentHash"] != ctx.manifest["contentHash"]:
        raise Fail("DATA_HASH_MISMATCH", "The run was configured for data %s, but the manifest says %s" % (ctx.config["dataContentHash"], ctx.manifest["contentHash"]))
    pairs = []
    missing = []
    for entry in ctx.manifest["files"]:
        path = ctx.root / entry["path"]
        if not path.is_file():
            missing.append(entry["path"])
            continue
        actual = sha256_file(path)
        if actual != entry["sha256"]:
            raise Fail("DATA_HASH_MISMATCH", "%s hashes to %s, but the manifest says %s" % (entry["path"], actual, entry["sha256"]))
        pairs.append([entry["path"], actual])
    if missing:
        if ctx.version.get("storage") == "external":
            raise Fail("DATA_NOT_PRESENT", "This dataset version is stored outside the project (source: %s). Fetch it, then run again." % json.dumps(ctx.manifest.get("source")))
        raise Fail("DATA_NOT_PRESENT", "%d data file(s) are missing, for example %s" % (len(missing), missing[0]))
    pairs.sort(key=lambda pair: pair[0].encode("utf-16be"))
    if digest(pairs) != ctx.manifest["contentHash"]:
        raise Fail("DATA_HASH_MISMATCH", "The files hash to a different content hash than the manifest's %s" % ctx.manifest["contentHash"])


# ─── The model ───────────────────────────────────────────────────────────────────────────────────


def load_model_class(design_dir):
    path = Path(design_dir) / "pytorch" / "model.py"
    if not path.is_file():
        raise Fail("FILE_MISSING", "%s is not there" % path)
    spec = importlib.util.spec_from_file_location("dlway_design_model", path)
    module = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(module)
    except Exception as error:
        raise Fail("MODEL_INVALID", "model.py does not load: %s: %s" % (type(error).__name__, error))
    if not hasattr(module, "Model"):
        raise Fail("MODEL_INVALID", "model.py defines no class Model")
    return module.Model


def select_device(requested):
    import torch

    if requested in (None, "auto"):
        if torch.cuda.is_available():
            return "cuda"
        if getattr(torch.backends, "mps", None) is not None and torch.backends.mps.is_available():
            return "mps"
        return "cpu"
    if requested == "cuda" and not torch.cuda.is_available():
        raise Fail("DEVICE_UNAVAILABLE", "CUDA was asked for, but this PyTorch cannot see a GPU")
    if requested == "mps" and not (getattr(torch.backends, "mps", None) is not None and torch.backends.mps.is_available()):
        raise Fail("DEVICE_UNAVAILABLE", "MPS was asked for, but it is not available")
    if requested not in ("cpu", "cuda", "mps"):
        raise Fail("DEVICE_UNAVAILABLE", "Unknown device %r" % requested)
    return requested


def seed_everything(seed):
    # Imported here: the single-file script export copies this function on its own.
    import os
    import random

    # Without this CuBLAS cannot repeat a run exactly on an NVIDIA card, and PyTorch warns for every layer. It is read at the
    # first GPU operation, so it is set here; a value the person has set is kept.
    os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")

    import numpy as np
    import torch

    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)
    # Deterministic kernels where PyTorch has them; an operation that has none warns instead of failing the run.
    torch.use_deterministic_algorithms(True, warn_only=True)


def hardware_info(device):
    import torch

    info = {"device": device}
    if device == "cuda":
        properties = torch.cuda.get_device_properties(0)
        info.update({"name": torch.cuda.get_device_name(0), "memoryGB": round(properties.total_memory / 1e9, 2)})
        if torch.version.cuda:
            info["cuda"] = torch.version.cuda
    elif device == "mps":
        info["name"] = "Apple GPU (MPS)"
    else:
        info["name"] = platform.processor() or platform.machine() or "CPU"
        try:
            with open("/proc/meminfo") as handle:
                kib = int(next(line for line in handle if line.startswith("MemTotal")).split()[1])
            info["memoryGB"] = round(kib / 1e6, 2)
        except Exception:
            pass
    return info


def environment_info():
    import numpy
    import torch

    info = {"python": platform.python_version(), "torch": torch.__version__, "numpy": numpy.__version__, "runner": RUNNER_VERSION}
    for name in ("pyarrow", "safetensors", "onnx", "PIL"):
        try:
            module = __import__(name)
            info[name if name != "PIL" else "pillow"] = getattr(module, "__version__", "unknown")
        except Exception:
            pass
    return info


# ─── The data ────────────────────────────────────────────────────────────────────────────────────


class Data:
    """The rows a run reads: model inputs in the IR's layout, targets, and the split of every row."""


def _column(table, name, strings=False):
    if name not in table.column_names:
        raise Fail("DATA_INVALID", "The data has no column %r" % name)
    column = table.column(name)
    return column.to_pylist() if strings else column.to_numpy(zero_copy_only=False)


def resize_bilinear(image, height, width):
    """TensorFlow.js's `tf.image.resizeBilinear` with its defaults (no align-corners, no half-pixel centres), which is how the browser fits an image to the
    model's input. It is not what Pillow or torch do, and a model trained on one resize should not be fed the other."""
    import numpy as np

    in_h, in_w = image.shape[0], image.shape[1]
    if (in_h, in_w) == (height, width):
        return image.astype("float32")
    row_scale = in_h / height
    col_scale = in_w / width
    ys = np.arange(height) * row_scale
    xs = np.arange(width) * col_scale
    y0 = np.floor(ys).astype(int)
    y1 = np.minimum(in_h - 1, np.ceil(ys).astype(int))
    x0 = np.floor(xs).astype(int)
    x1 = np.minimum(in_w - 1, np.ceil(xs).astype(int))
    fy = (ys - y0).astype("float32")[:, None, None]
    fx = (xs - x0).astype("float32")[None, :, None]
    image = image.astype("float32")
    top = image[y0][:, x0] + (image[y0][:, x1] - image[y0][:, x0]) * fx
    bottom = image[y1][:, x0] + (image[y1][:, x1] - image[y1][:, x0]) * fx
    return top + (bottom - top) * fy


def load_image(path, height, width, channels):
    """An image as the browser feeds it to the model: its first `channels` colour channels, resized as TensorFlow.js resizes, divided by 255."""
    import numpy as np

    try:
        from PIL import Image
    except ImportError:
        raise Fail("DEPENDENCY_MISSING", "Pillow is needed to read images: pip install pillow")
    with Image.open(path) as image:
        rgba = np.asarray(image.convert("RGBA"), dtype="float32")
    pixels = rgba[:, :, :channels]
    return resize_bilinear(pixels, height, width) / 255.0


# Above this many bytes the pictures are kept in a file on disk and read as they are needed, not all held in memory.
IMAGE_MEMORY_BYTES = int(os.environ.get("DLWAY_IMAGE_MEMORY_BYTES", str(2 * 1024**3)))


def load_images(paths, height, width, channels):
    """Every picture as the model reads it: an array in memory, or (past IMAGE_MEMORY_BYTES) one mapped from a temporary file with the same numbers."""
    import atexit
    import shutil
    import tempfile

    import numpy as np

    shape = (len(paths), height, width, channels)
    size = shape[0] * height * width * channels * 4
    if size <= IMAGE_MEMORY_BYTES:
        return np.stack([load_image(p, height, width, channels) for p in paths]).astype("float32")
    folder = tempfile.mkdtemp(prefix="dlway-images-")
    atexit.register(shutil.rmtree, folder, ignore_errors=True)
    print("The pictures take %.1f GB as numbers: they are kept in a temporary file (%s) and read as they are needed." % (size / 1024**3, folder), flush=True)
    x = np.memmap(os.path.join(folder, "images.f32"), dtype="float32", mode="w+", shape=shape)
    for i, path in enumerate(paths):
        x[i] = load_image(path, height, width, channels)
    x.flush()
    return x


class Rows:
    """Some rows of an array kept on disk, read into memory only when asked for."""

    def __init__(self, x, rows):
        self.x, self.rows = x, rows

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, index):
        import numpy as np

        return np.array(self.x[self.rows[index]])


def take(x, rows):
    """x[rows]: a copy for an array in memory, a lazy view for one on disk."""
    import numpy as np

    return Rows(x, rows) if isinstance(x, np.memmap) else x[rows]


def load_data(ctx):
    import numpy as np
    import pyarrow.parquet as pq

    ir = ctx.ir
    data = ir["data"]
    result = Data()
    result.task = data["task"]
    result.classes = list(data["classes"])
    shape = list(ir["input"]["shape"])
    if isinstance(data["features"], list):
        table = pq.read_table(ctx.version_dir / "data.parquet")
        columns = [np.asarray(_column(table, name), dtype="float64") for name in data["features"]]
        x = np.stack(columns, axis=1).astype("float32")
        result.x = x.reshape([x.shape[0]] + shape)
        target = _column(table, data["target"], strings=data["task"] != "regression")
    else:
        table = pq.read_table(ctx.version_dir / "labels.parquet")
        paths = _column(table, "path", strings=True)
        height, width, channels = data["features"]["image"]["shape"]
        result.x = load_images([ctx.version_dir / p for p in paths], height, width, channels)
        target = _column(table, data["target"], strings=data["task"] != "regression")
    result.split = np.array(_column(table, "__split", strings=True))
    if data["task"] == "regression":
        result.y = np.asarray(target, dtype="float32").reshape(-1, 1)
    else:
        index = {name: i for i, name in enumerate(result.classes)}
        unknown = sorted({label for label in target if label not in index})
        if unknown:
            raise Fail("DATA_INVALID", "The data has class %r, which ir.json does not list (%s)" % (unknown[0], ", ".join(result.classes[:6])))
        labels = np.array([index[label] for label in target], dtype="int64")
        result.labels = labels
        result.y = labels.astype("float32").reshape(-1, 1) if data["task"] == "binary" else labels
    return result


def rows_of(data, split):
    import numpy as np

    return np.nonzero(data.split == split)[0]


# ─── Loss, accuracy, optimizer ───────────────────────────────────────────────────────────────────

EPSILON = 1e-7  # TensorFlow.js clips probabilities to [1e-7, 1 - 1e-7] before taking logs


def loss_function(ir):
    import torch
    import torch.nn.functional as F

    spec = ir["training"]["loss"]
    kind = spec["kind"]
    if kind == "cross_entropy":
        if spec["from"] != "probabilities":
            raise Fail("IR_UNSUPPORTED", "Cross-entropy from %s is not supported by this runner" % spec["from"])

        def cross_entropy(output, target):
            p = output / output.sum(dim=-1, keepdim=True)
            p = p.clamp(EPSILON, 1 - EPSILON)
            return -(torch.log(p).gather(1, target.view(-1, 1))).mean()

        return cross_entropy
    if kind == "bce":
        def bce(output, target):
            p = output.clamp(EPSILON, 1 - EPSILON)
            return -(target * torch.log(p) + (1 - target) * torch.log(1 - p)).mean()

        return bce
    if kind == "mse":
        return lambda output, target: F.mse_loss(output, target)
    if kind == "mae":
        return lambda output, target: F.l1_loss(output, target)
    if kind == "huber":
        return lambda output, target: F.huber_loss(output, target, delta=1.0)
    raise Fail("IR_UNSUPPORTED", "The loss %r is not supported by this runner" % kind)


def correct_count(ir, output, target):
    """How many of a batch the model got right (0 for a regression, which has no accuracy)."""
    task = ir["data"]["task"]
    if task == "classification":
        return int((output.argmax(dim=1) == target).sum().item())
    if task == "binary":
        return int(((output > 0.5).float() == target).sum().item())
    return 0


def _tf_rmsprop(torch):
    """RMSProp as TensorFlow.js computes it, which is not torch.optim.RMSprop: the epsilon is added *inside* the square root, the learning rate is applied before the
    momentum buffer, and a centred variant subtracts the epsilon inside the root too. (`tf.train.rmsprop(lr, decay, momentum, epsilon, centered)`.)"""

    class TfRMSprop(torch.optim.Optimizer):
        def __init__(self, params, lr, rho, momentum, epsilon, centered):
            super().__init__(params, {"lr": lr, "rho": rho, "momentum": momentum, "epsilon": epsilon, "centered": centered})

        @torch.no_grad()
        def step(self, closure=None):
            loss = None
            if closure is not None:
                with torch.enable_grad():
                    loss = closure()
            for group in self.param_groups:
                lr, rho, momentum, epsilon = group["lr"], group["rho"], group["momentum"], group["epsilon"]
                for p in group["params"]:
                    if p.grad is None:
                        continue
                    g = p.grad
                    state = self.state[p]
                    if not state:
                        state["mean_square"] = torch.zeros_like(p)
                        state["moment"] = torch.zeros_like(p)
                        if group["centered"]:
                            state["mean_grad"] = torch.zeros_like(p)
                    mean_square, moment = state["mean_square"], state["moment"]
                    mean_square.mul_(rho).add_(g * g, alpha=1 - rho)
                    if group["centered"]:
                        mean_grad = state["mean_grad"]
                        mean_grad.mul_(rho).add_(g, alpha=1 - rho)
                        contribution = g * lr / (mean_square - (mean_grad * mean_grad + epsilon)).sqrt()
                    else:
                        contribution = g * lr / (mean_square + epsilon).sqrt()
                    moment.mul_(momentum).add_(contribution)
                    p.sub_(moment)
            return loss

    return TfRMSprop


def make_optimizer(ir, parameters):
    import torch

    spec = ir["training"]["optimizer"]
    kind = spec["kind"]
    if kind == "adam":
        return torch.optim.Adam(parameters, lr=spec["lr"], betas=(spec["beta1"], spec["beta2"]), eps=spec["epsilon"], weight_decay=spec.get("weightDecay", 0))
    if kind == "adamw":
        return torch.optim.AdamW(parameters, lr=spec["lr"], betas=(spec["beta1"], spec["beta2"]), eps=spec["epsilon"], weight_decay=spec.get("weightDecay", 0))
    if kind == "sgd":
        return torch.optim.SGD(parameters, lr=spec["lr"], momentum=spec.get("momentum", 0), nesterov=spec.get("nesterov", False))
    if kind == "rmsprop":
        return _tf_rmsprop(torch)(parameters, lr=spec["lr"], rho=spec.get("rho", 0.9), momentum=spec.get("momentum", 0), epsilon=spec.get("epsilon", 1e-7), centered=spec.get("centered", False))
    raise Fail("IR_UNSUPPORTED", "The optimizer %r is not supported by this runner" % kind)


def evaluate(model, ir, x, y, device, batch_size):
    """Mean loss and accuracy over some rows, in evaluation mode."""
    import torch

    loss_fn = loss_function(ir)
    classification = ir["data"]["task"] != "regression"
    model.eval()
    total, right, seen = 0.0, 0, 0
    with torch.no_grad():
        for start in range(0, len(x), batch_size):
            xb = torch.from_numpy(x[start : start + batch_size]).to(device)
            yb = torch.from_numpy(y[start : start + batch_size]).to(device)
            output = model(xb)
            total += float(loss_fn(output, yb).item()) * len(xb)
            right += correct_count(ir, output, yb)
            seen += len(xb)
    return {"loss": total / max(seen, 1), **({"accuracy": right / max(seen, 1)} if classification else {})}


def run_python_exit(error):
    """The exit code and the `{code, message}` of an exception that ended a run."""
    if isinstance(error, Fail):
        return error.exit_code, {"code": error.code, "message": str(error)}
    if type(error).__name__ == "RecoveryFailed":
        # The out-of-memory guard has nothing smaller to try (dlway_oom.py): its message is the measured diagnosis.
        return EXIT_MEMORY, {"code": "OUT_OF_MEMORY", "message": str(error)}
    try:
        import torch

        if isinstance(error, (MemoryError, torch.OutOfMemoryError)):
            return EXIT_MEMORY, {"code": "OUT_OF_MEMORY", "message": str(error) or "Out of memory"}
    except Exception:
        pass
    if isinstance(error, MemoryError):
        return EXIT_MEMORY, {"code": "OUT_OF_MEMORY", "message": "Out of memory"}
    return EXIT_ERROR, {"code": "RUNTIME_ERROR", "message": "%s: %s" % (type(error).__name__, error)}
