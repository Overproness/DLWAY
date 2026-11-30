"""Evaluates a finished run's weights on one split of its dataset.

    python evaluate.py --run dlway/runs/<run-id> --split validation|test [--device auto|cuda|cpu|mps]

Prints the result as JSON and writes it to evaluation-<split>.json in the run folder.
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import common  # noqa: E402
from common import Fail  # noqa: E402


def evaluate(args):
    import torch
    from safetensors.torch import load_file

    run_dir = Path(args.run).resolve()
    ctx = common.open_context(run_dir)
    weights = run_dir / "weights.safetensors"
    if not weights.is_file():
        raise Fail("FILE_MISSING", "%s has no weights.safetensors: it has not finished training" % run_dir.name)
    common.verify_inputs(ctx)
    data = common.load_data(ctx)
    rows = common.rows_of(data, args.split)
    if len(rows) == 0:
        raise Fail("DATA_INVALID", "No row of the data is in the %s split" % args.split)
    device = common.select_device(args.device)
    model = common.load_model_class(ctx.design_dir)().to(device)
    model.load_state_dict({k: v.to(device) for k, v in load_file(str(weights)).items()})
    result = common.evaluate(model, ctx.ir, common.take(data.x, rows), data.y[rows], device, ctx.ir["training"]["batchSize"])
    result.update({"split": args.split, "rows": int(len(rows)), "run": run_dir.name, "irHash": ctx.ir_hash})
    common.atomic_json(run_dir / ("evaluation-%s.json" % args.split), result)
    print(json.dumps(result))
    return common.EXIT_OK


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--run", required=True)
    parser.add_argument("--split", required=True, choices=["validation", "test", "train"])
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu", "mps"])
    args = parser.parse_args(argv)
    try:
        return evaluate(args)
    except BaseException as error:  # noqa: BLE001
        code, detail = common.run_python_exit(error)
        print("%s: %s" % (detail["code"], detail["message"]), file=sys.stderr)
        return code


if __name__ == "__main__":
    sys.exit(main())
