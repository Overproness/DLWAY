#!/usr/bin/env python3
"""Writes the golden fixtures of the portable project format (docs/project-format.md) to __tests__/fixtures/portable/v1/.

    pip install pyarrow numpy scikit-learn
    python scripts/make-portable-fixtures.py

Two projects, each a complete v1 folder as the Web Studio writes one before a run is handed to a runner:

    iris-mlp     a two-layer MLP on Iris (the repository's own public/samples/iris.csv): tabular features, three classes
    digits-cnn   a small CNN on 300 rows of scikit-learn's 8x8 digits: 64 columns reshaped to [8, 8, 1], ten classes, a Flatten and a Dense after it

Each holds a design (graph.json, ir.json, and a model.py that is the output of lib/portable/lower/pytorch.ts: this script keeps the one that is committed, and
__tests__/portable/fixtureModels.test.ts requires it to equal what the generator writes from ir.json), a dataset version as real Parquet with a manifest, an environment, and ONE PENDING
RUN (config.json only: the state "Open in Desktop" leaves for the runner). There is no completed run. A completed run's weights and metrics must come
from the portable runner or the browser, and until those exist writing them here would be inventing numbers; the phases that build them add the run.

The hashes are real: every one is computed here from the bytes or the canonical JSON it names, and __tests__/portable/fixtures.test.ts recomputes
them from the committed files. The canonical-JSON function is not rewritten here: it is read out of lib/portable/hash.ts (PYTHON_CANONICAL), so
TypeScript and this script cannot disagree about it. Regenerating changes the Parquet bytes (pyarrow writes its own version into the file), so
regenerate when the format changes, not as a habit.
"""
import hashlib
import json
import math
import re
import shutil
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
from sklearn.datasets import load_digits

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "__tests__" / "fixtures" / "portable" / "v1"

# ── canonical JSON, from the one definition ───────────────────────────────────────────────────────
_source = (ROOT / "lib" / "portable" / "hash.ts").read_text(encoding="utf-8")
_match = re.search(r"PYTHON_CANONICAL = String\.raw`(.*?)`;", _source, re.S)
assert _match, "PYTHON_CANONICAL not found in lib/portable/hash.ts"
_namespace = {"math": math, "json": json}
exec(_match.group(1), _namespace)
canonical = _namespace["canonical"]


def sha_bytes(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def sha_json(value) -> str:
    return sha_bytes(canonical(value).encode("utf-8"))


# ── the writer that "made" the fixtures: fixed, so regenerating does not move a timestamp ──────────
WRITER = {"app": "web-studio", "version": "1.47.9", "at": "2026-11-01T00:00:00.000Z"}
SEED = 1234
STAMP = 1761955200000  # the millisecond part of the canvas node ids below, as the Builder makes them (node_<n>_<ms>)


class Project:
    """Collects the files of one fixture folder and the hash of each, as dlway.json's `files` map records them."""

    def __init__(self, slug: str):
        self.root = OUT / slug
        self.files: dict[str, str] = {}
        # The generated model.py of an earlier run survives the rebuild (the TypeScript generator, not this script, writes it).
        self.kept: dict[str, bytes] = {}
        if self.root.exists():
            for kept in self.root.rglob("model.py"):
                self.kept[kept.relative_to(self.root).as_posix()] = kept.read_bytes()
            shutil.rmtree(self.root)
        self.root.mkdir(parents=True)

    def write(self, rel: str, data: str | bytes) -> bytes:
        raw = data.encode("utf-8") if isinstance(data, str) else data
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(raw)
        self.files[rel] = sha_bytes(raw)
        return raw

    def write_json(self, rel: str, value) -> bytes:
        return self.write(rel, json.dumps(value, indent=2, ensure_ascii=False) + "\n")


def split_column(rows: int) -> list[str]:
    """70 / 15 / 15, dealt by a seeded permutation. (The Web's own split function is ported in a later phase; this is the generator's.)"""
    order = np.random.RandomState(SEED).permutation(rows)
    names = np.empty(rows, dtype=object)
    train, validation = int(rows * 0.70), int(rows * 0.15)
    names[order[:train]] = "train"
    names[order[train : train + validation]] = "validation"
    names[order[train + validation :]] = "test"
    return list(names)


def dataset_files(project: Project, slug: str, table: pa.Table) -> dict:
    """Writes data.parquet and manifest.json for version 1 of a dataset; returns what dlway.json and the run need to know."""
    folder = f"dlway/datasets/{slug}/v1"
    buffer = pa.BufferOutputStream()
    pq.write_table(table, buffer, compression="zstd")
    data = project.write(f"{folder}/data.parquet", buffer.getvalue().to_pybytes())
    entry = {"path": f"{folder}/data.parquet", "sha256": sha_bytes(data), "bytes": len(data)}
    content_hash = sha_json([[entry["path"], entry["sha256"]]])
    return {"folder": folder, "entry": entry, "content_hash": content_hash, "bytes": len(data), "rows": table.num_rows}


TRAINING = {
    "loss": {"kind": "cross_entropy", "from": "probabilities", "labelSmoothing": 0},
    "optimizer": {"kind": "adam", "lr": 0.001, "beta1": 0.9, "beta2": 0.999, "epsilon": 1e-7, "weightDecay": 0},
    "epochs": 20,
    "batchSize": 16,
    "shuffle": True,
    "seed": SEED,
    "earlyStopping": None,
}

ENVIRONMENT = {
    "formatVersion": 1,
    "python": ">=3.10,<3.14",
    "torch": ">=2.3,<3",
    "torchBackend": "auto",
    "packages": {"numpy": ">=1.26", "pandas": ">=2.1", "pyarrow": ">=15", "safetensors": ">=0.4", "onnx": ">=1.16"},
    "tfjs": "4.22.0",
    "runnerTemplate": "portable-runner@1",
}

REQUIREMENTS = "# torch is a range on purpose: the right CUDA / ROCm / MPS build is the installer's choice (uv pip install torch --torch-backend=auto).\ntorch>=2.3,<3\nnumpy>=1.26\npandas>=2.1\npyarrow>=15\nsafetensors>=0.4\nonnx>=1.16\n"


def node(index: int, kind: str, x: int, y: int, config: dict) -> dict:
    return {"id": f"node_{index}_{STAMP}", "type": kind, "x": x, "y": y, "config": config}


def link(a: dict, b: dict) -> dict:
    return {"id": f"conn_{a['id']}_{b['id']}", "fromNode": a["id"], "fromPort": 0, "toNode": b["id"], "toPort": 0}


def graph_document(name: str, nodes: list[dict], chain: list[dict], **extra) -> dict:
    return {
        "nodes": nodes,
        "connections": [link(a, b) for a, b in zip(chain, chain[1:])],
        "viewport": {"pan": {"x": 0, "y": 0}, "zoom": 0.8, "gridSnap": True},
        "training": {
            "modelName": name, "checkpointFrequency": 1, "resume": False, "epochs": 20, "batchSize": 16,
            "shuffle": True, "earlyStoppingEnabled": False, "earlyStoppingPatience": 3, "startFrom": None, "seed": SEED, **extra,
        },
    }


def finish(project: Project, *, project_id: str, name: str, design: dict, dataset: dict, ds_slug: str, ds_id: str, version_id: str, graph: dict, ir: dict, model_py: str) -> None:
    slug = design["slug"]
    base = f"dlway/designs/{slug}"
    project.write_json(f"{base}/graph.json", graph)
    ir_bytes = project.write_json(f"{base}/ir.json", ir)
    assert json.loads(ir_bytes) == ir
    model_path = f"{base}/pytorch/model.py"
    project.write(model_path, project.kept.get(model_path, model_py))
    project.write(f"{base}/pytorch/requirements.txt", REQUIREMENTS)
    project.write_json("dlway/env/environment.json", ENVIRONMENT)
    ir_hash = sha_json(ir)
    # The pending run: what the Web writes just before it asks a runner to start (docs/project-format.md "Runs").
    run_id = "run_pending_1"
    project.write_json(
        f"dlway/runs/{run_id}/config.json",
        {
            "formatVersion": 1, "id": run_id, "designId": design["id"], "irHash": ir_hash,
            "datasetVersionId": version_id, "dataContentHash": dataset["content_hash"],
            "training": ir["training"], "startFrom": None, "createdBy": WRITER,
        },
    )
    project.write_json(
        "dlway.json",
        {
            "format": "dlway-project", "formatVersion": 1, "id": project_id, "name": name, "revision": 1, "writer": WRITER,
            "designs": [{"id": design["id"], "slug": slug, "path": base, "irHash": ir_hash, "portable": True, "notPortable": []}],
            "datasets": [{
                "id": ds_id, "slug": ds_slug,
                "versions": [{
                    "id": version_id, "number": 1, "path": dataset["folder"], "treeId": "tree-" + dataset["content_hash"][7:39],
                    "contentHash": dataset["content_hash"], "rows": dataset["rows"], "bytes": dataset["bytes"], "storage": "folder",
                }],
            }],
            "runs": [],  # finished runs only; a run folder with config.json and no run.json is in progress elsewhere
            "files": dict(sorted(project.files.items())),
        },
    )


def op(op_id: str, node_id: str, kind: str, inputs: list[str], params: dict) -> dict:
    return {"id": op_id, "nodeId": node_id, "kind": kind, "inputs": inputs, "params": params}


def manifest(project: Project, dataset: dict, *, dataset_id: str, version_id: str, table: pa.Table, features: list[str], target: str, classes: list[str], source: dict) -> None:
    project.write_json(
        f"{dataset['folder']}/manifest.json",
        {
            "formatVersion": 1, "datasetId": dataset_id, "versionId": version_id, "versionNumber": 1,
            "treeId": "tree-" + dataset["content_hash"][7:39], "contentHash": dataset["content_hash"],
            "files": [dataset["entry"]], "rows": dataset["rows"],
            "schema": [{"name": f.name, "type": str(f.type)} for f in table.schema],
            "roles": {"features": features, "target": target, "split": "__split"},
            "classes": classes, "source": source,
        },
    )


# ── iris-mlp ──────────────────────────────────────────────────────────────────────────────────────
def build_iris() -> None:
    project = Project("iris-mlp")
    rows = [line.split(",") for line in (ROOT / "public" / "samples" / "iris.csv").read_text().strip().splitlines()[1:]]
    features = ["sepal_length", "sepal_width", "petal_length", "petal_width"]
    columns = {name: pa.array([float(r[i]) for r in rows], pa.float64()) for i, name in enumerate(features)}
    columns["species"] = pa.array([r[4] for r in rows], pa.string())
    columns["__split"] = pa.array(split_column(len(rows)), pa.string())
    table = pa.table(columns)
    classes = ["setosa", "versicolor", "virginica"]

    dataset = dataset_files(project, "iris", table)
    manifest(project, dataset, dataset_id="ds_iris", version_id="dsv_iris_1", table=table, features=features, target="species", classes=classes,
             source={"kind": "file", "ref": "public/samples/iris.csv"})

    # The canvas: Input(4) -> Dense(8, relu) -> Dense(3, softmax) -> Output(species), with the loss and optimizer nodes beside it.
    n_in, n_d1, n_d2, n_out, n_loss, n_opt = (
        node(1, "input", 400, 40, {"shape": "4"}),
        node(2, "dense", 400, 160, {"units": 8, "activation": "relu", "use_bias": "true", "kernelInitializer": "glorotUniform", "biasInitializer": "zeros"}),
        node(3, "dense", 400, 280, {"units": 3, "activation": "softmax", "use_bias": "true", "kernelInitializer": "glorotUniform", "biasInitializer": "zeros"}),
        node(4, "output", 400, 400, {"name": "species", "targetColumn": "species", "taskType": "classification", "lossFn": "categorical_crossentropy", "lossWeight": 1}),
        node(5, "cross_entropy", 640, 160, {"label_smoothing": 0}),
        node(6, "adam", 640, 280, {"lr": 0.001, "betas": "0.9,0.999", "epsilon": 1e-7, "weight_decay": 0}),
    )
    graph = graph_document("iris-mlp", [n_in, n_d1, n_d2, n_out, n_loss, n_opt], [n_in, n_d1, n_d2, n_out])

    # The IR: each Dense with an activation becomes two ops. The last is a softmax, so the model's output is probabilities (the loss reads them as such).
    ir = {
        "irVersion": 1, "designId": "mg_iris_mlp",
        "input": {"shape": [4], "layout": "NC"},
        "ops": [
            op("fc1", n_d1["id"], "dense", ["input"], {"units": 8, "bias": True}),
            op("fc1_act", n_d1["id"], "relu", ["fc1"], {}),
            op("fc2", n_d2["id"], "dense", ["fc1_act"], {"units": 3, "bias": True}),
            op("fc2_act", n_d2["id"], "softmax", ["fc2"], {}),
        ],
        "output": {"id": "fc2_act", "kind": "probabilities"},
        "parameters": [
            {"name": "fc1.weight", "shape": [8, 4], "dtype": "float32", "tfjs": {"layer": f"L_{n_d1['id']}", "var": "kernel", "perm": [1, 0]}},
            {"name": "fc1.bias", "shape": [8], "dtype": "float32", "tfjs": {"layer": f"L_{n_d1['id']}", "var": "bias"}},
            {"name": "fc2.weight", "shape": [3, 8], "dtype": "float32", "tfjs": {"layer": f"L_{n_d2['id']}", "var": "kernel", "perm": [1, 0]}},
            {"name": "fc2.bias", "shape": [3], "dtype": "float32", "tfjs": {"layer": f"L_{n_d2['id']}", "var": "bias"}},
        ],
        "training": TRAINING,
        "data": {"task": "classification", "features": features, "target": "species", "classes": classes, "split": {"column": "__split"}},
        "provenance": {"graphHash": sha_json(graph), "compiler": "portable-ir@1"},
    }
    model_py = '''"""Golden fixture, hand-written to the portable format's spec: design "iris-mlp" (IR sha256 in dlway.json). The Phase 2 generator must
produce this file byte for byte from ir.json. state_dict() keys are exactly the `parameters` names of ir.json."""
import torch.nn as nn
import torch.nn.functional as F


class IrisMlp(nn.Module):
    def __init__(self):
        super().__init__()
        self.fc1 = nn.Linear(4, 8)
        self.fc2 = nn.Linear(8, 3)

    def forward(self, x):
        x = self.fc1(x)
        x = F.relu(x)  # fc1_act
        x = self.fc2(x)
        return F.softmax(x, dim=-1)  # fc2_act: the output is probabilities, so the loss is NLLLoss on their log
'''
    finish(project, project_id="proj_fixture_iris", name="Iris MLP", design={"id": "mg_iris_mlp", "slug": "iris-mlp"}, dataset=dataset,
           ds_slug="iris", ds_id="ds_iris", version_id="dsv_iris_1", graph=graph, ir=ir, model_py=model_py)


# ── digits-cnn ────────────────────────────────────────────────────────────────────────────────────
def build_digits() -> None:
    project = Project("digits-cnn")
    digits = load_digits()
    count = 300
    features = [f"p{i:02d}" for i in range(64)]
    columns = {name: pa.array(digits.data[:count, i].astype(np.int8), pa.int8()) for i, name in enumerate(features)}
    columns["digit"] = pa.array(digits.target[:count].astype(np.int64), pa.int64())
    columns["__split"] = pa.array(split_column(count), pa.string())
    table = pa.table(columns)
    classes = [str(i) for i in range(10)]

    dataset = dataset_files(project, "digits", table)
    manifest(project, dataset, dataset_id="ds_digits", version_id="dsv_digits_1", table=table, features=features, target="digit", classes=classes,
             source={"kind": "derived", "ref": "sklearn.datasets.load_digits, first 300 rows"})

    # Input[8,8,1] -> Conv2D(4, 3x3, same, relu) -> MaxPool2D(2) -> Flatten -> Dense(10, softmax) -> Output(digit)
    n_in, n_conv, n_pool, n_flat, n_fc, n_out = (
        node(1, "input", 400, 40, {"shape": "8,8,1"}),
        node(2, "conv2d", 400, 160, {"out_channels": 4, "kernel_size": 3, "stride": 1, "padding": "same", "activation": "relu", "kernelInitializer": "glorotUniform", "biasInitializer": "zeros"}),
        node(3, "max_pool2d", 400, 280, {"kernel_size": 2, "stride": 2}),
        node(4, "flatten", 400, 400, {}),
        node(5, "dense", 400, 520, {"units": 10, "activation": "softmax", "use_bias": "true", "kernelInitializer": "glorotUniform", "biasInitializer": "zeros"}),
        node(6, "output", 400, 640, {"name": "digit", "targetColumn": "digit", "taskType": "classification", "lossFn": "categorical_crossentropy", "lossWeight": 1}),
    )
    extra = [node(7, "cross_entropy", 640, 160, {"label_smoothing": 0}), node(8, "adam", 640, 280, {"lr": 0.001, "betas": "0.9,0.999", "epsilon": 1e-7, "weight_decay": 0})]
    graph = graph_document("digits-cnn", [n_in, n_conv, n_pool, n_flat, n_fc, n_out, *extra], [n_in, n_conv, n_pool, n_flat, n_fc, n_out], epochs=20)

    no_pad = {"mode": "explicit", "pads": [0, 0, 0, 0]}
    ir = {
        "irVersion": 1, "designId": "mg_digits_cnn",
        "input": {"shape": [8, 8, 1], "layout": "NHWC"},
        "ops": [
            op("conv1", n_conv["id"], "conv2d", ["input"], {"filters": 4, "kernel": [3, 3], "stride": [1, 1], "padding": {"mode": "explicit", "pads": [1, 1, 1, 1]}, "dilation": [1, 1], "bias": True}),
            op("conv1_act", n_conv["id"], "relu", ["conv1"], {}),
            op("pool1", n_pool["id"], "maxpool2d", ["conv1_act"], {"kernel": [2, 2], "stride": [2, 2], "padding": no_pad}),
            op("flat", n_flat["id"], "flatten", ["pool1"], {}),
            op("fc", n_fc["id"], "dense", ["flat"], {"units": 10, "bias": True}),
            op("fc_act", n_fc["id"], "softmax", ["fc"], {}),
        ],
        "output": {"id": "fc_act", "kind": "probabilities"},
        "parameters": [
            {"name": "conv1.weight", "shape": [4, 1, 3, 3], "dtype": "float32", "tfjs": {"layer": f"L_{n_conv['id']}", "var": "kernel", "perm": [3, 2, 0, 1]}},
            {"name": "conv1.bias", "shape": [4], "dtype": "float32", "tfjs": {"layer": f"L_{n_conv['id']}", "var": "bias"}},
            # After a Flatten of a 4x4x4 NHWC tensor, TF.js lists the Dense inputs as H*W*C; PyTorch flattens C*H*W. `flattenFrom` is that re-ordering.
            {"name": "fc.weight", "shape": [10, 64], "dtype": "float32", "tfjs": {"layer": f"L_{n_fc['id']}", "var": "kernel", "perm": [1, 0], "flattenFrom": {"hwc": [4, 4, 4]}}},
            {"name": "fc.bias", "shape": [10], "dtype": "float32", "tfjs": {"layer": f"L_{n_fc['id']}", "var": "bias"}},
        ],
        "training": TRAINING,
        "data": {"task": "classification", "features": features, "target": "digit", "classes": classes, "split": {"column": "__split"}},
        "provenance": {"graphHash": sha_json(graph), "compiler": "portable-ir@1"},
    }
    model_py = '''"""Golden fixture, hand-written to the portable format's spec: design "digits-cnn" (IR sha256 in dlway.json). The Phase 2 generator must
produce this file byte for byte from ir.json. state_dict() keys are exactly the `parameters` names of ir.json. The model takes NCHW: the runner
reshapes the 64 stored columns, row-major, into [N, 1, 8, 8] (for one channel that is also the stored NHWC order)."""
import torch.nn as nn
import torch.nn.functional as F


class DigitsCnn(nn.Module):
    def __init__(self):
        super().__init__()
        self.conv1 = nn.Conv2d(1, 4, kernel_size=3, stride=1, padding=1)
        self.pool1 = nn.MaxPool2d(kernel_size=2, stride=2)
        self.flat = nn.Flatten()
        self.fc = nn.Linear(64, 10)

    def forward(self, x):
        x = self.conv1(x)
        x = F.relu(x)  # conv1_act
        x = self.pool1(x)
        x = self.flat(x)  # C*H*W order
        x = self.fc(x)
        return F.softmax(x, dim=-1)  # fc_act: the output is probabilities, so the loss is NLLLoss on their log
'''
    finish(project, project_id="proj_fixture_digits", name="Digits CNN", design={"id": "mg_digits_cnn", "slug": "digits-cnn"}, dataset=dataset,
           ds_slug="digits", ds_id="ds_digits", version_id="dsv_digits_1", graph=graph, ir=ir, model_py=model_py)


if __name__ == "__main__":
    build_iris()
    build_digits()
    print("wrote", OUT)
