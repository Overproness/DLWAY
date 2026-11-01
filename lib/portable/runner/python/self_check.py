"""Checks that a design's model.py is the model its ir.json describes, before anything trains.

    python self_check.py --design dlway/designs/<slug>

It loads model.py, requires its state_dict() to have exactly the tensors of the IR's `parameters` (same names, same shapes), and runs one forward pass of
zeros through it, requiring the output shape ir.json implies. Exits 0 when they agree, 2 when they do not, with the reason on stderr.
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import common  # noqa: E402
from common import Fail  # noqa: E402


def check(design_dir):
    import torch

    design_dir = Path(design_dir).resolve()
    ir = common.read_json(design_dir / "ir.json", "ir.json")
    Model = common.load_model_class(design_dir)
    model = Model()
    state = model.state_dict()
    wanted = {p["name"]: list(p["shape"]) for p in ir["parameters"]}
    # PyTorch keeps a batch-norm's batch counter, which the IR does not list (TensorFlow.js has none).
    have = {name: list(tensor.shape) for name, tensor in state.items() if not name.endswith(".num_batches_tracked")}
    problems = []
    for name in sorted(set(wanted) - set(have)):
        problems.append("model.py has no tensor %s, which ir.json lists" % name)
    for name in sorted(set(have) - set(wanted)):
        problems.append("model.py has a tensor %s that ir.json does not list" % name)
    for name in sorted(set(wanted) & set(have)):
        if wanted[name] != have[name]:
            problems.append("%s is %s in model.py and %s in ir.json" % (name, have[name], wanted[name]))
    source = (design_dir / "pytorch" / "model.py").read_text(encoding="utf-8")
    ir_hash = common.digest(ir)
    marked = [line.split("ir.json:", 1)[1].strip() for line in source.splitlines() if line.startswith("ir.json: sha256:")]
    if marked and marked[0] != ir_hash:
        problems.append("model.py was generated from an ir.json that hashed to %s, but ir.json now hashes to %s" % (marked[0], ir_hash))
    if not problems:
        model.eval()
        shape = [1] + list(ir["input"]["shape"])
        with torch.no_grad():
            output = model(torch.zeros(shape))
        if not torch.isfinite(output).all():
            problems.append("a forward pass of zeros gave a non-finite output")
        classes = len(ir["data"]["classes"])
        task = ir["data"]["task"]
        want = classes if task == "classification" else 1
        if output.dim() == 2 and output.shape[1] != want:
            problems.append("the model outputs %d numbers per row, but the %s task needs %d" % (output.shape[1], task, want))
    if problems:
        raise Fail("MODEL_MISMATCH", "model.py does not match ir.json:\n  " + "\n  ".join(problems))
    return {"design": design_dir.name, "parameters": len(wanted), "irHash": ir_hash}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--design", required=True)
    args = parser.parse_args(argv)
    try:
        print(json.dumps({"ok": True, **check(args.design)}))
        return common.EXIT_OK
    except BaseException as error:  # noqa: BLE001
        code, detail = common.run_python_exit(error)
        print("%s: %s" % (detail["code"], detail["message"]), file=sys.stderr)
        return code


if __name__ == "__main__":
    sys.exit(main())
