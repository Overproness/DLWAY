"""Measures how much GPU memory training a design takes, at several batch sizes, before the run trains.

    python probe_memory.py --run dlway/runs/<run-id> [--device auto|cuda] [--sizes 16,32,64]

Reads the run's design and data as train.py does, then for each batch size takes one real training step on the run's own training rows
(forward, backward, the optimizer's update) and records the most memory the card held (torch.cuda.max_memory_allocated). The step's numbers
are thrown away and nothing is written: the run folder stays as it was, ready for train.py. Prints one JSON object on stdout:

    {"device": "cuda", "name": "...", "totalBytes": ..., "freeBytes": ..., "limitBytes": ..., "baselineBytes": ..., "chosen": 64,
     "sizes": [{"batchSize": 16, "peakBytes": ..., "seconds": ...}, ...], "outOfMemoryAt": 1024 or null, "largestFitting": 512 or null}

`limitBytes` is what a run may use: on Windows the share of the card the out-of-memory guard holds a run to (dlway_oom.cap_device_memory),
elsewhere what is free. A size is "fitting" when it peaks below nine tenths of that, so the run keeps room for what a step does differently
(the data, the allocator). Sizes after the first that runs out of memory are not tried. Without a CUDA card it says so ("device": "cpu") and
measures nothing. Exit codes as train.py: 0 measured, 2 configuration or data error, 1 anything else.
"""
import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import common  # noqa: E402
from common import Fail  # noqa: E402

FITS = 0.9


def default_sizes(chosen, rows):
    """Powers of two from a quarter of the chosen size up to eight times it (never above the training rows), with the chosen size itself."""
    sizes = {max(1, int(chosen))}
    size = 1
    while size <= max(1, chosen) * 8:
        if size >= max(1, chosen // 4) and size <= max(1, rows):
            sizes.add(size)
        size *= 2
    return sorted(sizes)


def is_out_of_memory(error):
    import torch

    return isinstance(error, getattr(torch.cuda, "OutOfMemoryError", ())) or "out of memory" in str(error).lower()


def probe(args):
    import numpy as np
    import torch

    run_dir = Path(args.run).resolve()
    ctx = common.open_context(run_dir)
    ir = ctx.ir
    training = ir["training"]
    device = common.select_device(args.device)
    chosen = int(training["batchSize"])
    result = {"device": device, "chosen": chosen, "sizes": [], "outOfMemoryAt": None, "largestFitting": None}
    if device != "cuda":
        print(json.dumps(result))
        return common.EXIT_OK

    common.verify_inputs(ctx)
    common.seed_everything(training["seed"])
    data = common.load_data(ctx)
    train_rows = common.rows_of(data, "train")
    if len(train_rows) == 0:
        raise Fail("DATA_INVALID", "No row of the data is marked train")

    import dlway_oom

    cap = dlway_oom.cap_device_memory()
    free, total = torch.cuda.mem_get_info()
    limit = int(cap) if cap else int(free)
    result.update(name=torch.cuda.get_device_name(0), totalBytes=int(total), freeBytes=int(free), limitBytes=limit)

    Model = common.load_model_class(ctx.design_dir)
    model = Model().to(device)
    model.train()
    optimizer = common.make_optimizer(ir, model.parameters())
    loss_fn = common.loss_function(ir)
    torch.cuda.synchronize()
    result["baselineBytes"] = int(torch.cuda.memory_allocated())

    x_train, y_train = common.take(data.x, train_rows), data.y[train_rows]
    result["trainRows"] = int(len(train_rows))
    sizes = sorted({int(s) for s in args.sizes.split(",") if s.strip()}) if args.sizes else default_sizes(chosen, len(train_rows))

    def step(size):
        # Rows repeat when the data has fewer than `size`, so a large size can still be measured.
        rows = np.resize(np.arange(len(train_rows)), size)
        xb = torch.from_numpy(x_train[rows]).to(device)
        yb = torch.from_numpy(y_train[rows]).to(device)
        optimizer.zero_grad(set_to_none=True)
        loss = loss_fn(model(xb), yb)
        loss.backward()
        optimizer.step()
        torch.cuda.synchronize()

    # One step first, not measured: CUDA's start-up (about a second) and the optimizer's state, which every later
    # step holds too, so the measured steps are what training's steps are.
    try:
        step(sizes[0])
    except BaseException as error:  # noqa: BLE001
        if not is_out_of_memory(error):
            raise
    optimizer.zero_grad(set_to_none=True)
    torch.cuda.empty_cache()
    for size in sizes:
        torch.cuda.reset_peak_memory_stats()
        started = time.perf_counter()
        try:
            step(size)
        except BaseException as error:  # noqa: BLE001
            if not is_out_of_memory(error):
                raise
            result["outOfMemoryAt"] = size
            optimizer.zero_grad(set_to_none=True)
            torch.cuda.empty_cache()
            break
        result["sizes"].append({"batchSize": size, "peakBytes": int(torch.cuda.max_memory_allocated()), "seconds": round(time.perf_counter() - started, 4)})
        optimizer.zero_grad(set_to_none=True)
        torch.cuda.empty_cache()
    fitting = [entry["batchSize"] for entry in result["sizes"] if entry["peakBytes"] <= limit * FITS]
    result["largestFitting"] = max(fitting) if fitting else None
    print(json.dumps(result))
    return common.EXIT_OK


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--run", required=True, help="the run folder, dlway/runs/<run-id>")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu", "mps"])
    parser.add_argument("--sizes", default="", help="batch sizes to try, comma-separated (default: around the run's own)")
    args = parser.parse_args(argv)
    try:
        return probe(args)
    except BaseException as error:  # noqa: BLE001
        if isinstance(error, KeyboardInterrupt):
            return common.EXIT_OK
        code, detail = common.run_python_exit(error)
        print("%s: %s" % (detail["code"], detail["message"]), file=sys.stderr)
        return code


if __name__ == "__main__":
    sys.exit(main())
