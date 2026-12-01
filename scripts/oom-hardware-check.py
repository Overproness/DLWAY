"""Phase 4 of the OOM-recovery plan (docs/module-plans/M7-oom-recovery.md): the guard against a real GPU, not an injected error.

    python scripts/oom-hardware-check.py [--json out.json] [--other-process-gb 3]

Needs a CUDA PyTorch. It measures, on whatever GPU is there:

  0. whether the driver lends the card's work to ordinary memory (Windows' "sysmem fallback"), which turns an out-of-memory error into a crawl: the guard holds a Windows
     process to the card's free memory (`cap_device_memory`) so that a shortfall is a real error again;
  1. a real out-of-memory error: its type and message go through `classify` (facts F1, F2);
  2. a guarded step that does not fit: what the guard chose, that the update equals the update of the same rows taken in the micro-batches it settled on (the effective batch is kept),
     the time the split costs, and what is left of the memory afterwards (fact F4: the failed step's tensors are let go);
  3. activation checkpointing: the time and memory it costs on the same step;
  4. another program holding memory: a second process allocates some, and the diagnosis of a step that cannot fit says so (fact F8);
  5. expandable segments (fact F7).

Nothing here is a test of the guard's logic (the unit tests do that on a CPU with injected errors); it is the measurement the plan asks for on real hardware.
"""
import argparse
import gc
import json
import os
import subprocess
import sys
import time

if sys.platform != "win32":
    os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib", "training", "oom", "python"))
import dlway_oom  # noqa: E402
import torch  # noqa: E402
from torch import nn  # noqa: E402

GB = 1024 ** 3


def mem():
    free, total = torch.cuda.mem_get_info()
    return {"free": free, "total": total, "allocated": torch.cuda.memory_allocated(), "reserved": torch.cuda.memory_reserved(), "peak": torch.cuda.max_memory_allocated()}


def fmt(n):
    return "%.2f GB" % (n / GB)


def model_for(width, depth):
    layers = []
    for _ in range(depth):
        layers += [nn.Linear(width, width), nn.ReLU()]
    layers.append(nn.Linear(width, 10))
    return nn.Sequential(*layers).cuda()


def reset():
    gc.collect()
    torch.cuda.empty_cache()
    torch.cuda.reset_peak_memory_stats()


def one_step(model, optimizer, x, y, guard=None, checkpoint=False):
    """A plain step over x, y; with a guard, the guard's."""
    loss_fn = nn.CrossEntropyLoss(reduction="sum")

    def forward(rows, weight):
        # `weight` is this piece's share of the step's rows, so the pieces' gradients add up to the whole step's mean
        xs, ys = x[rows], y[rows]
        out = model(xs) if not checkpoint else torch.utils.checkpoint.checkpoint_sequential(model, 4, xs, use_reentrant=False)
        loss = loss_fn(out, ys) / xs.shape[0] * weight
        loss.backward()
        return float(loss.detach())

    if guard is None:
        optimizer.zero_grad(set_to_none=True)
        value = forward(slice(0, len(x)), 1.0)
        optimizer.step()
        return value
    return guard.step(
        list(range(len(x))),
        lambda rows, weight: forward(rows, weight),
        zero_grad=lambda: optimizer.zero_grad(set_to_none=True),
        optimizer_step=lambda: optimizer.step(),
    )


def find_failing_batch(width, depth):
    """The smallest power-of-two batch that really runs out of memory for this model, and the error PyTorch raised."""
    batch = 1024
    while batch <= 1 << 22:
        model = model_for(width, depth)
        optimizer = torch.optim.SGD(model.parameters(), lr=0.0)
        try:
            x = torch.randn(batch, width, device="cuda")
            y = torch.randint(0, 10, (batch,), device="cuda")
            one_step(model, optimizer, x, y)
            del x, y
        except BaseException as error:  # noqa: BLE001
            text = "%s: %s" % (type(error).__name__, str(error).strip().splitlines()[0])
            del model, optimizer
            reset()
            return batch, error, text
        del model, optimizer
        reset()
        batch *= 2
    raise SystemExit("this GPU never ran out of memory: nothing to measure")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--json")
    parser.add_argument("--other-process-gb", type=float, default=3.0)
    args = parser.parse_args()
    if not torch.cuda.is_available():
        raise SystemExit("no CUDA device: this check needs one")
    props = torch.cuda.get_device_properties(0)
    report = {"device": props.name, "totalBytes": props.total_memory, "torch": torch.__version__, "cuda": torch.version.cuda, "allocConf": os.environ.get("PYTORCH_CUDA_ALLOC_CONF")}
    print("device: %s, %s, torch %s, CUDA %s" % (props.name, fmt(props.total_memory), torch.__version__, torch.version.cuda))

    # 0. does the driver lend the card's work to ordinary memory? Allocate more than the card has, in 1 GB pieces, and time a pass over them.
    spill = {"supported": sys.platform == "win32"}
    chunk = torch.empty(GB // 4, dtype=torch.float32, device="cuda")

    def gbps(tensors, passes=3):
        torch.cuda.synchronize()
        t = time.perf_counter()
        for _ in range(passes):
            for item in tensors:
                item.add_(1.0)
        torch.cuda.synchronize()
        return passes * len(tensors) * (item.numel() * 4) / GB / (time.perf_counter() - t)

    inside = [chunk]
    spill["fastGBps"] = gbps(inside)
    pieces = [chunk]
    try:
        while len(pieces) * 1.0 < props.total_memory / GB * 1.6:
            pieces.append(torch.empty(GB // 4, dtype=torch.float32, device="cuda"))
        spill["allocatedGb"] = len(pieces)
        spill["exceedsCard"] = len(pieces) * GB > props.total_memory
        spill["spilledGBps"] = gbps(pieces, passes=1)
        spill["slowdown"] = spill["fastGBps"] / spill["spilledGBps"]
    except BaseException as error:  # noqa: BLE001
        spill["allocatedGb"] = len(pieces)
        spill["exceedsCard"] = False
        spill["stoppedWith"] = type(error).__name__
    del pieces, chunk, inside
    reset()
    report["sysmemFallback"] = spill
    print("0. %s GB allocated on a %s card without a cap (exceeds the card: %s); a pass over it runs %s of the speed of one inside the card" % (
        spill.get("allocatedGb"), fmt(props.total_memory), spill.get("exceedsCard"), ("1/%.0f" % spill["slowdown"]) if spill.get("slowdown") else "n/a"))
    cap = dlway_oom.cap_device_memory()
    report["cap"] = {"bytes": cap, "applied": cap is not None}
    print("   the guard's cap: %s" % (fmt(cap) if cap else "none (not Windows, or no card)"))

    width, depth = 2048, 8
    # 1. a real error
    failing, error, text = find_failing_batch(width, depth)
    kind = dlway_oom.classify(error)
    report["realError"] = {"batch": failing, "type": type(error).__name__, "text": text, "classified": kind, "isOutOfMemoryError": isinstance(error, torch.cuda.OutOfMemoryError), "requestedBytes": dlway_oom.requested_bytes(str(error))}
    print("1. real error at batch %d: %s -> classified %r" % (failing, text[:140], kind))
    assert kind == "oom", "a real out-of-memory error was not classified as one"
    del error
    reset()

    # 2. a guarded step that does not fit
    batch = failing
    model = model_for(width, depth)
    optimizer = torch.optim.SGD(model.parameters(), lr=0.01)
    x = torch.randn(batch, width, device="cuda")
    y = torch.randint(0, 10, (batch,), device="cuda")
    start_state = {k: v.clone() for k, v in model.state_dict().items()}
    events = []
    guard = dlway_oom.OomGuard(events.append, effective_batch=batch, policy={"restart": False})
    reset()
    t0 = time.perf_counter()
    loss = one_step(model, optimizer, x, y, guard=guard)
    torch.cuda.synchronize()
    guarded_seconds = time.perf_counter() - t0
    settled = guard.micro_batch
    recoveries = [e for e in events if e.get("kind") == "recovery"]
    after = mem()
    print("2. guarded step at batch %d: settled on micro-batch %d after %d recoveries in %.2f s; allocated afterwards %s" % (batch, settled, len(recoveries), guarded_seconds, fmt(after["allocated"])))
    guarded_weights = {k: v.clone() for k, v in model.state_dict().items()}
    # the same rows, accumulated by hand at the settled micro-batch, from the same start
    model.load_state_dict(start_state)
    optimizer = torch.optim.SGD(model.parameters(), lr=0.01)
    reset()
    t0 = time.perf_counter()
    optimizer.zero_grad(set_to_none=True)
    loss_fn = nn.CrossEntropyLoss(reduction="sum")
    for first in range(0, batch, settled):
        rows = slice(first, min(batch, first + settled))
        (loss_fn(model(x[rows]), y[rows]) / batch).backward()
    optimizer.step()
    torch.cuda.synchronize()
    manual_seconds = time.perf_counter() - t0
    max_diff = max(float((guarded_weights[k] - v).abs().max()) for k, v in model.state_dict().items())
    print("   the same rows accumulated by hand at %d: %.2f s; the largest weight difference from the guarded update: %.2e" % (settled, manual_seconds, max_diff))
    report["guardedStep"] = {
        "batch": batch, "settledMicroBatch": settled, "recoveries": len(recoveries), "actions": [e.get("action") for e in recoveries], "effectiveBatchKept": all(e.get("effectiveBatch") == batch for e in recoveries),
        "guardedSeconds": guarded_seconds, "manualSeconds": manual_seconds, "overheadSeconds": guarded_seconds - manual_seconds, "maxWeightDifference": max_diff, "allocatedAfterBytes": after["allocated"],
        "firstMessage": recoveries[0].get("message") if recoveries else None,
    }
    assert recoveries, "the step that did not fit was not recovered"
    assert max_diff < 1e-5, "the guarded update is not the update of the same rows"

    # 3. activation checkpointing
    del x, y
    reset()
    small = max(256, settled)
    xs = torch.randn(small, width, device="cuda")
    ys = torch.randint(0, 10, (small,), device="cuda")
    model2 = model_for(width, depth)
    opt2 = torch.optim.SGD(model2.parameters(), lr=0.01)
    results = {}
    for name, flag in (("plain", False), ("checkpointed", True)):
        reset()
        one_step(model2, opt2, xs, ys, checkpoint=flag)  # warm-up
        torch.cuda.synchronize()
        reset()
        t0 = time.perf_counter()
        for _ in range(5):
            one_step(model2, opt2, xs, ys, checkpoint=flag)
        torch.cuda.synchronize()
        results[name] = {"secondsPerStep": (time.perf_counter() - t0) / 5, "peakBytes": torch.cuda.max_memory_allocated()}
    report["checkpointing"] = {"batch": small, **results, "slowdown": results["checkpointed"]["secondsPerStep"] / results["plain"]["secondsPerStep"], "memorySaved": 1 - results["checkpointed"]["peakBytes"] / results["plain"]["peakBytes"]}
    print("3. checkpointing at batch %d: %.3f s -> %.3f s a step (x%.2f); peak %s -> %s" % (small, results["plain"]["secondsPerStep"], results["checkpointed"]["secondsPerStep"], report["checkpointing"]["slowdown"], fmt(results["plain"]["peakBytes"]), fmt(results["checkpointed"]["peakBytes"])))
    del xs, ys, model2, opt2, model, optimizer
    reset()

    # 4. another program holds memory. A second process takes memory and keeps touching it (an untouched allocation can be moved out of the card by the driver on Windows).
    def hold(gigabytes):
        code = "\n".join([
            "import torch, time, sys",
            "x = torch.ones(int(float(sys.argv[1]) * 1024**3), dtype=torch.uint8, device='cuda')",
            "print('held', flush=True)",
            "end = time.time() + 300",
            "while time.time() < end:",
            "    x.add_(1); torch.cuda.synchronize(); time.sleep(0.2)",
        ])
        process = subprocess.Popen([sys.executable, "-c", code, str(gigabytes)], stdout=subprocess.PIPE, text=True)
        assert process.stdout.readline().strip() == "held", "the second process did not take its memory"
        time.sleep(1.5)
        return process

    other = {}
    # 4a. another program holds a good part of the card: the step that fitted alone is recovered by a smaller piece
    model4 = model_for(width, depth)
    opt4 = torch.optim.SGD(model4.parameters(), lr=0.01)
    x4 = torch.randn(batch, width, device="cuda")
    y4 = torch.randint(0, 10, (batch,), device="cuda")
    holder = hold(args.other_process_gb)
    try:
        events4 = []
        guard4 = dlway_oom.OomGuard(events4.append, effective_batch=batch, policy={"restart": False})
        free_with_holder = mem()["free"]
        t0 = time.perf_counter()
        one_step(model4, opt4, x4, y4, guard=guard4)
        torch.cuda.synchronize()
        other["withHolder"] = {
            "heldGb": args.other_process_gb, "freeBytes": free_with_holder, "capBytes": guard4.cap_bytes, "settledMicroBatch": guard4.micro_batch,
            "recoveries": len([e for e in events4 if e.get("kind") == "recovery"]), "seconds": time.perf_counter() - t0,
        }
        print("4a. another program holding %.1f GB (%s free): the step of %d rows settled on %d after %d recoveries, %.1f s" % (
            args.other_process_gb, fmt(free_with_holder), batch, guard4.micro_batch, other["withHolder"]["recoveries"], other["withHolder"]["seconds"]))
    finally:
        holder.kill()
    del model4, opt4, x4, y4
    reset()
    time.sleep(1.0)

    # 4b. what the guard's diagnosis measures while another program holds memory (it names the program's memory when it is more than 30% of the card). Whether a step then fails
    # at all is up to the driver, which on Windows moves the other program's memory aside, so this reads the diagnosis directly instead of waiting for a failure.
    holder = hold(args.other_process_gb)
    try:
        guard5 = dlway_oom.OomGuard(None, effective_batch=64, policy={"restart": False, "reload": False})
        diagnosis = guard5.diagnose()
        other["diagnosis"] = {
            "heldGb": args.other_process_gb, "otherProcessesBytes": diagnosis.get("otherProcessesBytes"), "message": diagnosis.get("message"),
            "namesAnotherProgram": bool(diagnosis.get("message") and "Another program" in diagnosis["message"]),
        }
        print("4b. the diagnosis while another program holds %.1f GB: it measures %s of other programs; %s" % (args.other_process_gb, fmt(diagnosis.get("otherProcessesBytes") or 0), diagnosis.get("message")))
    finally:
        holder.kill()
    report["otherProgram"] = other
    reset()

    # 5. expandable segments (what the OS here allows)
    report["expandableSegments"] = {"requested": os.environ.get("PYTORCH_CUDA_ALLOC_CONF"), "supportedOnThisOs": sys.platform != "win32"}
    print("5. PYTORCH_CUDA_ALLOC_CONF = %r (expandable segments are not supported on Windows)" % os.environ.get("PYTORCH_CUDA_ALLOC_CONF"))

    if args.json:
        with open(args.json, "w", encoding="utf-8") as handle:
            json.dump(report, handle, indent=2)
    print(json.dumps(report, indent=2)[:3000])


if __name__ == "__main__":
    main()
