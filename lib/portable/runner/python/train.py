"""Trains the design's model on the dataset version a run names.

    python train.py --run dlway/runs/<run-id> [--device auto|cuda|cpu|mps] [--resume]

Reads config.json and ir.json from the paths the run names (through dlway.json) and the dataset's files, after checking their hashes. Writes, in the run
folder: events.jsonl as it goes, checkpoint.pt after every epoch, then history.json, weights.safetensors, model.onnx when the onnx package is installed,
and run.json last. Exit codes: 0 completed or stopped (SIGINT), 2 configuration or data error, 3 out of memory, 1 anything else.
"""
import argparse
import os
import signal
import sys
import time
import warnings
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import common  # noqa: E402
from common import Fail  # noqa: E402


def sha_artifact(run_dir, name):
    return {"path": str((run_dir / name).relative_to(run_dir.parents[2])).replace("\\", "/"), "sha256": common.sha256_file(run_dir / name)}


def train(args):
    import numpy as np
    import torch
    from safetensors.torch import load_file, save_file

    run_dir = Path(args.run).resolve()
    ctx = common.open_context(run_dir)
    ir, config = ctx.ir, ctx.config
    training = ir["training"]
    stopping = {"requested": False}

    def request_stop(signum, frame):
        stopping["requested"] = True

    signal.signal(signal.SIGINT, request_stop)
    try:
        signal.signal(signal.SIGTERM, request_stop)
    except (AttributeError, ValueError):
        pass

    finished = run_dir / "run.json"
    if finished.exists() and not args.resume:
        raise Fail("RUN_EXISTS", "%s already has a run.json: a finished run is never overwritten. Make a new run." % run_dir.name)
    if finished.exists() and common.read_json(finished, "run.json").get("status") == "completed":
        raise Fail("RUN_FINISHED", "%s is completed; there is nothing to resume" % run_dir.name)
    checkpoint_path = run_dir / "checkpoint.pt"
    resuming = bool(args.resume and checkpoint_path.exists())
    if not args.resume and ((run_dir / "events.jsonl").exists() or checkpoint_path.exists()) and not finished.exists():
        raise Fail("RUN_EXISTS", "%s has been started already: use --resume to continue it, or make a new run" % run_dir.name)

    events = common.Events(run_dir / "events.jsonl", append=resuming)
    started_at = common.now_iso()
    clock = time.monotonic()
    device = common.select_device(args.device)
    hardware = common.hardware_info(device)
    environment = common.environment_info()
    events.emit("started", runtime="native-pytorch", device=device, hardware=hardware, resumed=resuming, runner=common.RUNNER_VERSION, seed=training["seed"])

    common.verify_inputs(ctx)
    common.seed_everything(training["seed"])
    data = common.load_data(ctx)
    train_rows = common.rows_of(data, "train")
    validation_rows = common.rows_of(data, "validation")
    test_rows = common.rows_of(data, "test")
    if len(train_rows) == 0:
        raise Fail("DATA_INVALID", "No row of the data is marked train")

    Model = common.load_model_class(ctx.design_dir)
    model = Model().to(device)
    if config.get("startFrom"):
        source = ctx.root / config["startFrom"]
        if not source.is_file():
            raise Fail("FILE_MISSING", "startFrom names %s, which is not there" % config["startFrom"])
        result = model.load_state_dict({k: v.to(device) for k, v in load_file(str(source)).items()}, strict=False)
        events.emit("warning", message="Started from the weights of %s" % config["startFrom"], missing=sorted(result.missing_keys), unexpected=sorted(result.unexpected_keys))
    optimizer = common.make_optimizer(ir, model.parameters())
    loss_fn = common.loss_function(ir)
    classification = ir["data"]["task"] != "regression"
    generator = torch.Generator().manual_seed(training["seed"])

    history, first_epoch = [], 0
    best, wait = None, 0
    if resuming:
        saved = torch.load(checkpoint_path, map_location="cpu", weights_only=True)
        model.load_state_dict(saved["model"])
        optimizer.load_state_dict(saved["optimizer"])
        generator.set_state(saved["generator"])
        torch.set_rng_state(saved["torch_rng"])
        history, first_epoch = saved["history"], saved["epoch"]
        best, wait = saved["best"], saved["wait"]

    epochs, batch_size = training["epochs"], training["batchSize"]
    x_train, y_train = data.x[train_rows], data.y[train_rows]
    stopped_early = False
    monitor = (training.get("earlyStopping") or {}).get("monitor")
    higher_is_better = monitor in ("accuracy", "val_accuracy")

    for epoch in range(first_epoch, epochs):
        model.train()
        order = torch.randperm(len(train_rows), generator=generator).numpy() if training["shuffle"] else np.arange(len(train_rows))
        total, right, seen = 0.0, 0, 0
        partial = False
        for start in range(0, len(order), batch_size):
            index = order[start : start + batch_size]
            xb = torch.from_numpy(x_train[index]).to(device)
            yb = torch.from_numpy(y_train[index]).to(device)
            optimizer.zero_grad()
            output = model(xb)
            loss = loss_fn(output, yb)
            if not torch.isfinite(loss):
                raise Fail("NON_FINITE_LOSS", "The loss became %s in epoch %d: training has diverged. Try a smaller learning rate." % (loss.item(), epoch + 1), common.EXIT_ERROR)
            loss.backward()
            optimizer.step()
            total += float(loss.item()) * len(index)
            right += common.correct_count(ir, output.detach(), yb)
            seen += len(index)
            if stopping["requested"] and start + batch_size < len(order):
                partial = True
                break
        if partial:
            # Stopped part-way through an epoch: that epoch is discarded, and the weights are those after the last whole one (the checkpoint), so the
            # history, the weights and what `--resume` continues from all say the same thing.
            if checkpoint_path.exists():
                model.load_state_dict(torch.load(checkpoint_path, map_location=device, weights_only=True)["model"])
            events.emit("warning", message="Stopped in epoch %d; that epoch is discarded and the weights are those after epoch %d" % (epoch + 1, epoch))
            break
        entry = {"epoch": epoch + 1, "loss": total / max(seen, 1)}
        if classification:
            entry["accuracy"] = right / max(seen, 1)
        if len(validation_rows):
            measured = common.evaluate(model, ir, data.x[validation_rows], data.y[validation_rows], device, batch_size)
            entry["valLoss"] = measured["loss"]
            if classification:
                entry["valAccuracy"] = measured["accuracy"]
        history.append(entry)
        events.emit("epoch", totalEpochs=epochs, **entry)

        watched = {"loss": entry["loss"], "val_loss": entry.get("valLoss"), "accuracy": entry.get("accuracy"), "val_accuracy": entry.get("valAccuracy")}.get(monitor) if monitor else None
        if watched is not None:
            improved = best is None or (watched > best if higher_is_better else watched < best)
            if improved:
                best, wait = watched, 0
            else:
                wait += 1
        # The checkpoint holds tensors and plain numbers only, so `torch.load(weights_only=True)` can read it back without running pickled code.
        temporary = checkpoint_path.with_name(checkpoint_path.name + ".tmp")
        torch.save({"epoch": epoch + 1, "model": model.state_dict(), "optimizer": optimizer.state_dict(), "generator": generator.get_state(), "torch_rng": torch.get_rng_state(), "history": history, "best": best, "wait": wait}, temporary)
        os.replace(temporary, checkpoint_path)
        events.emit("checkpoint", epoch=epoch + 1, path=str(checkpoint_path.relative_to(ctx.root)).replace("\\", "/"))
        if stopping["requested"]:
            break
        if monitor and watched is not None and wait >= training["earlyStopping"]["patience"]:
            events.emit("warning", message="Early stopping: %s did not improve for %d epochs" % (monitor, wait))
            stopped_early = True
            break

    stopped = stopping["requested"]
    metrics = {}
    if history:
        last = history[-1]
        metrics.update({k: v for k, v in last.items() if k in ("loss", "accuracy", "valLoss", "valAccuracy")})
    if not stopped and len(test_rows):
        tested = common.evaluate(model, ir, data.x[test_rows], data.y[test_rows], device, batch_size)
        metrics["testLoss"] = tested["loss"]
        if classification:
            metrics["testAccuracy"] = tested["accuracy"]
        events.emit("warning", message="Test rows (%d): loss %.4f" % (len(test_rows), tested["loss"]))

    state = {name: value.detach().cpu().contiguous() for name, value in model.state_dict().items()}
    save_file(state, str(run_dir / "weights.tmp"))
    os.replace(run_dir / "weights.tmp", run_dir / "weights.safetensors")
    common.atomic_json(run_dir / "history.json", {"epochs": history})

    onnx = None
    try:
        import onnx as _onnx  # noqa: F401

        model.eval()
        example = torch.from_numpy(data.x[:1]).to(device)
        names = {"input_names": ["input"], "output_names": ["output"], "dynamic_axes": {"input": {0: "batch"}, "output": {0: "batch"}}, "opset_version": 17}
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")  # PyTorch 2.9+ warns that the TorchScript exporter is the legacy one; it is the one this runner pins
            try:
                torch.onnx.export(model, example, str(run_dir / "model.tmp"), dynamo=False, **names)
            except TypeError:
                torch.onnx.export(model, example, str(run_dir / "model.tmp"), **names)
        os.replace(run_dir / "model.tmp", run_dir / "model.onnx")
        onnx = sha_artifact(run_dir, "model.onnx")
    except ImportError:
        pass
    except Exception as error:  # the ONNX export is a bonus: its failure never fails the run
        events.emit("warning", message="ONNX export failed: %s: %s" % (type(error).__name__, error))
        for leftover in (run_dir / "model.tmp",):
            if leftover.exists():
                leftover.unlink()

    finished_at = common.now_iso()
    record = {
        "formatVersion": common.FORMAT_VERSION,
        "id": config["id"],
        "designId": config["designId"],
        "irHash": ctx.ir_hash,
        "datasetVersionId": config["datasetVersionId"],
        "dataContentHash": ctx.manifest["contentHash"],
        "runtime": "native-pytorch",
        "status": "stopped" if stopped else "completed",
        "config": training,
        "seed": training["seed"],
        "hardware": hardware,
        "environment": environment,
        "startedAt": started_at,
        "finishedAt": finished_at,
        "durationMs": int((time.monotonic() - clock) * 1000),
        "metrics": metrics,
        "artifacts": {"weights": sha_artifact(run_dir, "weights.safetensors"), "onnx": onnx},
        "writer": {"app": "runner", "version": common.RUNNER_VERSION, "at": finished_at},
    }
    common.atomic_json(run_dir / "run.json", record)
    events.emit("completed", status=record["status"], epochs=len(history), stoppedEarly=stopped_early, durationMs=record["durationMs"])
    events.close()
    return common.EXIT_OK


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--run", required=True, help="the run folder, dlway/runs/<run-id>")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu", "mps"])
    parser.add_argument("--resume", action="store_true", help="continue from the run's last checkpoint")
    args = parser.parse_args(argv)
    run_dir = Path(args.run).resolve()
    started = common.now_iso()
    clock = time.monotonic()
    try:
        return train(args)
    except BaseException as error:  # noqa: BLE001
        if isinstance(error, KeyboardInterrupt):
            return common.EXIT_OK
        code, detail = common.run_python_exit(error)
        print("%s: %s" % (detail["code"], detail["message"]), file=sys.stderr)
        _record_failure(run_dir, started, clock, detail)
        return code


def _record_failure(run_dir, started, clock, detail):
    """A run that ended in an error still leaves a run.json (status failed) and a closing event, so nothing waits on it."""
    try:
        if not (run_dir / "config.json").is_file():
            return
        config = common.read_json(run_dir / "config.json", "config.json")
        if (run_dir / "run.json").exists():
            return
        events = common.Events(run_dir / "events.jsonl", append=True)
        events.emit("failed", **detail)
        events.close()
        finished = common.now_iso()
        record = {
            "formatVersion": common.FORMAT_VERSION,
            "id": config["id"],
            "designId": config["designId"],
            "irHash": config["irHash"],
            "datasetVersionId": config["datasetVersionId"],
            "dataContentHash": config["dataContentHash"],
            "runtime": "native-pytorch",
            "status": "failed",
            "config": config["training"],
            "seed": config["training"]["seed"],
            "hardware": None,
            "environment": {"runner": common.RUNNER_VERSION, "python": sys.version.split()[0]},
            "startedAt": started,
            "finishedAt": finished,
            "durationMs": int((time.monotonic() - clock) * 1000),
            "metrics": {},
            "artifacts": {"weights": None, "onnx": None},
            "error": detail,
            "writer": {"app": "runner", "version": common.RUNNER_VERSION, "at": finished},
        }
        common.atomic_json(run_dir / "run.json", record)
    except Exception as error:  # noqa: BLE001
        print("Could not write run.json for the failure: %s" % error, file=sys.stderr)


if __name__ == "__main__":
    sys.exit(main())
