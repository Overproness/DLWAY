"""Writes ONNX files with the tools people really use (torch.onnx.export, skl2onnx), with what each framework itself answered for one fixed input,
so that __tests__/deploy/importRealOnnx.test.ts can hold DLWAY's reader, signature and runtime to what those tools write rather than to files written to look like them.

    python -m venv .venv-onnx-tools
    .venv-onnx-tools/Scripts/python -m pip install torch scikit-learn skl2onnx onnx onnxscript numpy
    .venv-onnx-tools/Scripts/python scripts/make-real-onnx-fixtures.py __tests__/deploy/fixtures/real-onnx

The files are small (a few kilobytes) and are kept in the repository, with the versions of the tools in manifest.json. Run again to make them with other versions.
"""

from __future__ import annotations

import importlib.metadata as metadata
import json
import sys
import warnings
from pathlib import Path

import numpy as np

warnings.filterwarnings("ignore")
out = Path(sys.argv[1] if len(sys.argv) > 1 else "__tests__/deploy/fixtures/real-onnx")
out.mkdir(parents=True, exist_ok=True)
for old in out.glob("*"):
    old.unlink()

import torch  # noqa: E402
import torch.nn as nn  # noqa: E402

torch.manual_seed(7)
rng = np.random.default_rng(7)
cases: list[dict] = []


def save(name: str, tool: str, note: str, input_name: str, sample: np.ndarray, expected: dict[str, list], **extra) -> None:
    cases.append({"file": f"{name}.onnx", "tool": tool, "note": note, "input": input_name, "sample": sample.tolist(), "dtype": str(sample.dtype), "expected": expected, **extra})


def tidy(path: Path) -> bool:
    """True when the weights are inside the file. The new exporter may write them beside it."""
    side = path.with_suffix(".onnx.data")
    if side.exists() and side.stat().st_size == 0:
        side.unlink()  # the exporter leaves an empty file when every weight is small enough to stay in the model
    return not side.exists()


# -- torch.onnx.export --------------------------------------------------------------------------------------------------------------------

mlp = nn.Sequential(nn.Linear(4, 8), nn.ReLU(), nn.Linear(8, 3)).eval()
x = torch.tensor(rng.normal(size=(1, 4)), dtype=torch.float32)
with torch.no_grad():
    want = mlp(x).numpy()[0].tolist()

# The exporter every tutorial shows (TorchScript), at the opset DLWAY writes.
torch.onnx.export(mlp, x, str(out / "torch-mlp-legacy.onnx"), input_names=["input"], output_names=["logits"], dynamic_axes={"input": {0: "batch"}, "logits": {0: "batch"}}, opset_version=17, dynamo=False)
save("torch-mlp-legacy", "torch.onnx.export(dynamo=False)", "a classifier on a table, scores not yet probabilities", "input", x.numpy(), {"logits": want}, classes=3)

# The default exporter of current PyTorch (torch.export), as someone who simply calls torch.onnx.export(model, x, "m.onnx") gets it.
try:
    torch.onnx.export(mlp, (x,), str(out / "torch-mlp-default.onnx"), input_names=["input"], output_names=["logits"], dynamic_shapes={"input": {0: "batch"}})
    save("torch-mlp-default", "torch.onnx.export() with the default exporter", "the same classifier, as the current default exporter writes it", "input", x.numpy(), {"logits": want}, classes=3, weightsBesideFile=not tidy(out / "torch-mlp-default.onnx"))
except Exception as error:  # noqa: BLE001 - say what the tool did, the test decides what that means
    cases.append({"file": "torch-mlp-default.onnx", "tool": "torch.onnx.export() with the default exporter", "error": f"{type(error).__name__}: {str(error)[:300]}"})

# The same default exporter on a model with enough weights that it writes them beside the file (model.onnx.data), which one file cannot carry. Only the small file is kept.
big = nn.Sequential(nn.Linear(1000, 1000), nn.ReLU(), nn.Linear(1000, 10)).eval()
torch.onnx.export(big, (torch.randn(1, 1000),), str(out / "torch-big-external.onnx"), input_names=["input"], output_names=["logits"], dynamic_shapes={"input": {0: "batch"}})
side = out / "torch-big-external.onnx.data"
cases.append({"file": "torch-big-external.onnx", "tool": "torch.onnx.export() with the default exporter", "note": "a 4 MB model whose weights were written to a file beside it", "input": "input", "sample": [[0.0]], "dtype": "float32", "expected": {}, "weightsBesideFile": side.exists() and side.stat().st_size > 1_000_000})
if side.exists():
    side.unlink()

# A small convolutional network on a channels-first picture.
cnn = nn.Sequential(nn.Conv2d(3, 4, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2), nn.Flatten(), nn.Linear(4 * 4 * 4, 3), nn.Softmax(dim=1)).eval()
pic = torch.tensor(rng.uniform(-1, 1, size=(1, 3, 8, 8)), dtype=torch.float32)
with torch.no_grad():
    want = cnn(pic).numpy()[0].tolist()
torch.onnx.export(cnn, pic, str(out / "torch-cnn-legacy.onnx"), input_names=["pixel_values"], output_names=["probabilities"], dynamic_axes={"pixel_values": {0: "batch"}, "probabilities": {0: "batch"}}, opset_version=17, dynamo=False)
save("torch-cnn-legacy", "torch.onnx.export(dynamo=False)", "a picture classifier, channels first, ending in a softmax", "pixel_values", pic.numpy(), {"probabilities": want}, classes=3, picture=[8, 8, 3])


class Words(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.embed = nn.Embedding(50, 6)
        self.out = nn.Linear(6, 2)

    def forward(self, ids: torch.Tensor) -> torch.Tensor:
        return self.out(self.embed(ids).mean(dim=1))


words = Words().eval()
ids = torch.tensor([[3, 14, 15, 9, 2, 6]], dtype=torch.int64)
with torch.no_grad():
    want = words(ids).numpy()[0].tolist()
torch.onnx.export(words, ids, str(out / "torch-words-legacy.onnx"), input_names=["input_ids"], output_names=["logits"], dynamic_axes={"input_ids": {0: "batch"}, "logits": {0: "batch"}}, opset_version=17, dynamo=False)
save("torch-words-legacy", "torch.onnx.export(dynamo=False)", "token ids in, as 64-bit integers", "input_ids", ids.numpy(), {"logits": want}, classes=2)

# A model exported with its batch fixed at 1 (no dynamic axes): the first export most people make.
torch.onnx.export(mlp, x, str(out / "torch-mlp-fixed.onnx"), input_names=["input"], output_names=["logits"], opset_version=17, dynamo=False)
save("torch-mlp-fixed", "torch.onnx.export(dynamo=False), no dynamic axes", "the same classifier with the batch fixed at 1", "input", x.numpy(), {"logits": mlp(x).detach().numpy()[0].tolist()}, classes=3)

# -- skl2onnx -----------------------------------------------------------------------------------------------------------------------------

from sklearn.ensemble import GradientBoostingRegressor, RandomForestClassifier  # noqa: E402
from sklearn.linear_model import LogisticRegression  # noqa: E402
from sklearn.pipeline import make_pipeline  # noqa: E402
from sklearn.preprocessing import StandardScaler  # noqa: E402
from skl2onnx import to_onnx  # noqa: E402

X = rng.normal(size=(200, 4)).astype(np.float32)
y = (X[:, 0] + 0.5 * X[:, 1] > 0).astype(int) + (X[:, 2] > 0.8).astype(int)
sample = X[:1]


def classifier(name: str, model, options, note: str) -> None:
    model.fit(X, y)
    path = out / f"{name}.onnx"
    path.write_bytes(to_onnx(model, X[:1], options=options, target_opset=17).SerializeToString())
    save(name, "skl2onnx.to_onnx", note, "X", sample, {"probabilities": model.predict_proba(sample)[0].tolist(), "label": [int(model.predict(sample)[0])]}, classes=3)


# The default, with the probabilities as a list of dictionaries (ZipMap), which is what most examples produce.
lr = LogisticRegression(max_iter=500).fit(X, y)
(out / "sklearn-logistic-zipmap.onnx").write_bytes(to_onnx(lr, X[:1], target_opset=17).SerializeToString())
save("sklearn-logistic-zipmap", "skl2onnx.to_onnx, default options", "a logistic regression whose probabilities come back as a sequence of maps", "X", sample, {"probabilities": lr.predict_proba(sample)[0].tolist(), "label": [int(lr.predict(sample)[0])]}, classes=3)
classifier("sklearn-logistic", LogisticRegression(max_iter=500), {LogisticRegression: {"zipmap": False}}, "a logistic regression with the probabilities as a plain array (zipmap off)")
classifier("sklearn-pipeline", make_pipeline(StandardScaler(), LogisticRegression(max_iter=500)), {"zipmap": False}, "a scaler and a logistic regression in one pipeline")
classifier("sklearn-forest", RandomForestClassifier(n_estimators=8, max_depth=4, random_state=0), {RandomForestClassifier: {"zipmap": False}}, "a random forest (a tree ensemble operator)")

reg = GradientBoostingRegressor(n_estimators=10, max_depth=2, random_state=0).fit(X, X[:, 0] * 2 + X[:, 1])
(out / "sklearn-boosting-regressor.onnx").write_bytes(to_onnx(reg, X[:1], target_opset=17).SerializeToString())
save("sklearn-boosting-regressor", "skl2onnx.to_onnx", "a number out", "X", sample, {"variable": reg.predict(sample).astype(float).tolist()})

tools = {name: metadata.version(name) for name in ("torch", "scikit-learn", "skl2onnx", "onnx", "onnxscript", "numpy")}
(out / "manifest.json").write_text(json.dumps({"tools": tools, "cases": cases}, indent=2) + "\n", encoding="utf8")
print(f"wrote {len(cases)} cases to {out}: " + ", ".join(c["file"] + (" (FAILED)" if "error" in c else "") for c in cases))
