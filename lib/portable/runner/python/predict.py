"""Predicts with a finished run's weights.

    python predict.py --run dlway/runs/<run-id> --input rows.parquet --output predictions.parquet [--device auto|cuda|cpu|mps]

The input is a Parquet file with the feature columns the design reads (an image design reads a `path` column of image files, relative to the input file).
The output has the input's row count and, for a classification, `prediction` (the class name) and one `p_<class>` column of probabilities per class; for a
regression, `prediction`.
"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import common  # noqa: E402
from common import Fail  # noqa: E402


def predict(args):
    import numpy as np
    import pyarrow as pa
    import pyarrow.parquet as pq
    import torch
    from safetensors.torch import load_file

    run_dir = Path(args.run).resolve()
    ctx = common.open_context(run_dir)
    ir = ctx.ir
    weights = run_dir / "weights.safetensors"
    if not weights.is_file():
        raise Fail("FILE_MISSING", "%s has no weights.safetensors: it has not finished training" % run_dir.name)
    table = pq.read_table(args.input)
    data = ir["data"]
    shape = list(ir["input"]["shape"])
    if isinstance(data["features"], list):
        x = np.stack([np.asarray(common._column(table, name), dtype="float64") for name in data["features"]], axis=1).astype("float32").reshape([table.num_rows] + shape)
    else:
        height, width, channels = data["features"]["image"]["shape"]
        base = Path(args.input).resolve().parent
        x = np.stack([common.load_image(base / p, height, width, channels) for p in common._column(table, "path", strings=True)]).astype("float32")
    device = common.select_device(args.device)
    model = common.load_model_class(ctx.design_dir)().to(device)
    model.load_state_dict({k: v.to(device) for k, v in load_file(str(weights)).items()})
    model.eval()
    outputs = []
    with torch.no_grad():
        for start in range(0, len(x), ir["training"]["batchSize"]):
            outputs.append(model(torch.from_numpy(x[start : start + ir["training"]["batchSize"]]).to(device)).cpu().numpy())
    y = np.concatenate(outputs)
    columns = {}
    # A row's own id (an image dataset's `sample_id`) leads the output, so a prediction can be traced to the sample it is for.
    if "sample_id" in table.column_names:
        columns["sample_id"] = table["sample_id"]
    if data["task"] == "regression":
        columns["prediction"] = y.reshape(-1).astype("float64")
    elif data["task"] == "binary":
        p = y.reshape(-1).astype("float64")
        columns["prediction"] = [data["classes"][int(v > 0.5)] for v in p]
        columns["p_" + data["classes"][1]] = p
        columns["p_" + data["classes"][0]] = 1 - p
    else:
        columns["prediction"] = [data["classes"][int(i)] for i in y.argmax(axis=1)]
        for i, name in enumerate(data["classes"]):
            columns["p_" + name] = y[:, i].astype("float64")
    pq.write_table(pa.table(columns), args.output)
    print("Wrote %d predictions to %s" % (table.num_rows, args.output))
    return common.EXIT_OK


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--run", required=True)
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu", "mps"])
    args = parser.parse_args(argv)
    try:
        return predict(args)
    except BaseException as error:  # noqa: BLE001
        code, detail = common.run_python_exit(error)
        print("%s: %s" % (detail["code"], detail["message"]), file=sys.stderr)
        return code


if __name__ == "__main__":
    sys.exit(main())
