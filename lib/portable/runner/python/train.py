"""Trains the design's model on the dataset version a run names.

    python train.py --run dlway/runs/<run-id> [--device auto|cuda|cpu|mps] [--resume]

Reads config.json and ir.json from the paths the run names (through dlway.json) and the dataset's files, after checking their hashes. Writes, in the run
folder: events.jsonl as it goes, checkpoint.pt after every epoch, then history.json, weights.safetensors, model.onnx when the onnx package is installed,
and run.json last. Exit codes: 0 completed or stopped (SIGINT), 2 configuration or data error, 3 out of memory, 1 anything else.

Out of memory (dlway_oom.py, beside this file): an error in a step redoes that step in smaller pieces of the same batch, so the update is the one it would have been;
the recoveries are events, and run.json lists them. Exit code 3 means one of two things, told apart by run.json: with none, the run asks to be started again with
--resume from its last checkpoint (a CUDA context that broke, an error in the optimizer); with a run.json that says failed, nothing smaller fits and the run is over.
--no-oom-recovery turns the guard off.
"""
import argparse
import json
import os
import signal
import sys
import time
import warnings
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import common  # noqa: E402
import dlway_oom  # noqa: E402
from common import Fail  # noqa: E402


def sha_artifact(run_dir, name):
    return {"path": str((run_dir / name).relative_to(run_dir.parents[2])).replace("\\", "/"), "sha256": common.sha256_file(run_dir / name)}


SAMPLE_ROWS = 32
SAMPLE_NUMBERS = 200_000


def write_samples(run_dir, model, x, rows, device):
    """A few rows this run's model answered, with its answers: what the Web Studio holds a deployed copy of the model to. The first test rows (or validation, or any), as many as fit."""
    import torch

    if len(x) == 0:
        return
    width = int(x[0].size)
    count = min(SAMPLE_ROWS, max(1, SAMPLE_NUMBERS // max(width, 1)), len(x))
    chosen = list(rows[:count]) if len(rows) else list(range(count))
    model.eval()
    with torch.no_grad():
        outputs = model(torch.from_numpy(x[chosen]).to(device)).cpu().numpy()
    common.atomic_json(
        run_dir / "sample_predictions.json",
        {
            "formatVersion": 1,
            "weights": common.sha256_file(run_dir / "weights.safetensors"),
            "shape": [int(d) for d in x[0].shape],
            "inputs": [[float(v) for v in x[i].reshape(-1)] for i in chosen],
            "outputs": [[float(v) for v in row.reshape(-1)] for row in outputs],
        },
    )


STOP_FILE = "stop.request"


class StopFlag(dict):
    """`stopping["requested"]` turns true when the run is asked to stop: by a signal (SIGINT, SIGTERM, SIGBREAK on Windows) or by a file called stop.request in the run's
    folder, which is how a program that cannot send a signal to a console process (the Desktop on Windows) asks. The file is looked for at most five times a second."""

    def __init__(self, path):
        super().__init__(requested=False)
        self.path = str(path)
        self.last = 0.0

    def clear_stale(self):
        # a request left by an earlier stop must not stop a run that is only now starting or resuming
        try:
            os.remove(self.path)
        except OSError:
            pass

    def __getitem__(self, key):
        if key == "requested" and not dict.__getitem__(self, "requested"):
            now = time.monotonic()
            if now - self.last >= 0.2:
                self.last = now
                if os.path.exists(self.path):
                    dict.__setitem__(self, "requested", True)
        return dict.__getitem__(self, key)


def train(args):
    import numpy as np
    import torch
    from safetensors.torch import load_file, save_file

    run_dir = Path(args.run).resolve()
    ctx = common.open_context(run_dir)
    ir, config = ctx.ir, ctx.config
    training = ir["training"]
    stopping = StopFlag(run_dir / STOP_FILE)
    stopping.clear_stale()

    def request_stop(signum, frame):
        stopping["requested"] = True

    signal.signal(signal.SIGINT, request_stop)
    for name in ("SIGTERM", "SIGBREAK"):
        try:
            signal.signal(getattr(signal, name), request_stop)
        except (AttributeError, ValueError, OSError):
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

    epochs, batch_size = training["epochs"], training["batchSize"]

    # If the GPU runs out of memory, the same step is redone in smaller pieces of the same batch.
    recoveries = []

    def on_guard_event(event):
        fields = {key: value for key, value in event.items() if key != "kind"}
        if event["kind"] in ("oom", "recovery"):
            recoveries.append({"kind": event["kind"], **fields})
        events.emit(event["kind"], **fields)

    def checkpointing_on():
        """Recompute each layer's activations in the backward pass instead of keeping them. Done to the model's own layers, so the generated model.py is unchanged."""
        from torch.utils.checkpoint import checkpoint

        for module in model.modules():
            if any(True for _ in module.children()) or not any(p.requires_grad for p in module.parameters(recurse=False)):
                continue
            if isinstance(module, torch.nn.modules.batchnorm._BatchNorm):
                continue  # a recomputed forward would update its running statistics twice

            def wrapped(*inputs, _module=module, _forward=module.forward, **named):
                if _module.training and torch.is_grad_enabled():
                    return checkpoint(_forward, *inputs, use_reentrant=False, preserve_rng_state=True, **named)
                return _forward(*inputs, **named)

            module.forward = wrapped

    guard = dlway_oom.OomGuard(
        on_guard_event,
        effective_batch=batch_size,
        micro_batch=batch_size,
        policy={"enabled": not args.no_oom_recovery, "precision": "never"},
        hooks={"checkpointing": checkpointing_on, "can_restart": lambda: checkpoint_path.exists()},
        state_path=str(run_dir / "oom_state.json"),
    )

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
        # What the guard had reached: the state a restart left (it is newer than the checkpoint's), else the checkpoint's.
        guard.load_state_dict(dlway_oom.OomGuard.load_state_file(str(run_dir / "oom_state.json")) or saved.get("guard"))
        # What the guard said before the restart is in the events the earlier process appended to.
        if (run_dir / "events.jsonl").exists():
            for line in (run_dir / "events.jsonl").read_text(encoding="utf-8").splitlines():
                try:
                    earlier = json.loads(line)
                except ValueError:
                    continue
                if earlier.get("kind") in ("oom", "recovery"):
                    recoveries.append({key: value for key, value in earlier.items() if key != "t"})

    x_train, y_train = common.take(data.x, train_rows), data.y[train_rows]
    # What each layer does after every epoch (dlway_xray), when the run asks for it. It reads in evaluation mode and changes nothing about training.
    xray = None
    if config.get("xray") or args.xray:
        import dlway_xray

        rows = validation_rows if len(validation_rows) else train_rows
        xray = dlway_xray.Xray(model, ir, common.take(data.x, rows), data.y[rows], loss_fn, device)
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
            attempt = {"right": 0}

            def clear_gradients():
                optimizer.zero_grad()
                attempt["right"] = 0  # a step redone counts its rows once

            def run_micro(rows, weight, _epoch=epoch):
                xb = torch.from_numpy(x_train[rows]).to(device)
                yb = torch.from_numpy(y_train[rows]).to(device)
                output = model(xb)
                loss = loss_fn(output, yb)
                if not torch.isfinite(loss):
                    raise Fail("NON_FINITE_LOSS", "The loss became %s in epoch %d: training has diverged. Try a smaller learning rate." % (loss.item(), _epoch + 1), common.EXIT_ERROR)
                (loss * weight).backward()
                attempt["right"] += common.correct_count(ir, output.detach(), yb)
                return float(loss.item()) * len(rows)

            total += guard.step(index, run_micro, zero_grad=clear_gradients, optimizer_step=optimizer.step)
            right += attempt["right"]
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
            measured = common.evaluate(model, ir, common.take(data.x, validation_rows), data.y[validation_rows], device, batch_size)
            entry["valLoss"] = measured["loss"]
            if classification:
                entry["valAccuracy"] = measured["accuracy"]
        history.append(entry)
        events.emit("epoch", totalEpochs=epochs, **entry)
        if xray is not None:
            frame = xray.probe(epoch + 1, steps=(len(train_rows) + batch_size - 1) // batch_size)
            if frame:
                events.emit("xray", frame=frame)

        watched = {"loss": entry["loss"], "val_loss": entry.get("valLoss"), "accuracy": entry.get("accuracy"), "val_accuracy": entry.get("valAccuracy")}.get(monitor) if monitor else None
        if watched is not None:
            improved = best is None or (watched > best if higher_is_better else watched < best)
            if improved:
                best, wait = watched, 0
            else:
                wait += 1
        # The checkpoint holds tensors and plain numbers only, so `torch.load(weights_only=True)` can read it back without running pickled code.
        temporary = checkpoint_path.with_name(checkpoint_path.name + ".tmp")
        torch.save({"epoch": epoch + 1, "model": model.state_dict(), "optimizer": optimizer.state_dict(), "generator": generator.get_state(), "torch_rng": torch.get_rng_state(), "history": history, "best": best, "wait": wait, "guard": guard.state_dict()}, temporary)
        os.replace(temporary, checkpoint_path)
        events.emit("checkpoint", epoch=epoch + 1, path=str(checkpoint_path.relative_to(ctx.root)).replace("\\", "/"))
        if stopping["requested"]:
            break
        if monitor and watched is not None and wait >= training["earlyStopping"]["patience"]:
            events.emit("warning", message="Early stopping: %s did not improve for %d epochs" % (monitor, wait))
            stopped_early = True
            break

    stopped = stopping["requested"]
    stopping.clear_stale()
    metrics = {}
    if history:
        last = history[-1]
        metrics.update({k: v for k, v in last.items() if k in ("loss", "accuracy", "valLoss", "valAccuracy")})
    if not stopped and len(test_rows):
        tested = common.evaluate(model, ir, common.take(data.x, test_rows), data.y[test_rows], device, batch_size)
        metrics["testLoss"] = tested["loss"]
        if classification:
            metrics["testAccuracy"] = tested["accuracy"]
        said = "Test rows (%d): loss %.4f" % (len(test_rows), tested["loss"])
        if classification:
            said += ", accuracy %.4f" % tested["accuracy"]
        # Kept as a "warning" event so that older readers still show it; level says it is only information.
        events.emit("warning", message=said, level="info")

    state = {name: value.detach().cpu().contiguous() for name, value in model.state_dict().items()}
    save_file(state, str(run_dir / "weights.tmp"))
    os.replace(run_dir / "weights.tmp", run_dir / "weights.safetensors")
    common.atomic_json(run_dir / "history.json", {"epochs": history})
    try:
        write_samples(run_dir, model, data.x, test_rows if len(test_rows) else validation_rows, device)
    except Exception as error:  # a check for later: its failure never fails the run
        events.emit("warning", message="Sample predictions were not written: %s: %s" % (type(error).__name__, error))
    if args.explain > 0:
        try:
            import dlway_explain

            held = test_rows if len(test_rows) else validation_rows
            chosen = held[: args.explain]
            common.atomic_json(run_dir / "explanations.json", dlway_explain.explain_run(model, ir, common.take(data.x, train_rows[:5000]), common.take(data.x, chosen), chosen, device, args.explain))
        except ImportError:
            events.emit("warning", message="No explanations: they need Captum (pip install captum).")
        except Exception as error:  # an explanation never fails a run
            events.emit("warning", message="No explanations: %s: %s" % (type(error).__name__, error))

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
        # Silent for a design the browser can build as well (its TF.js copy deploys); not for one it cannot: the ONNX file is the only form of that model.
        if any(op.get("pytorchOnly") for op in ir.get("ops", [])):
            events.emit("warning", message="No ONNX file was written: the onnx package is not installed in this Python (pip install onnx). This design has layers only ONNX can carry to a deployment, so install it and train again.")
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
    if any(entry["kind"] == "recovery" for entry in recoveries):
        record["recoveries"] = recoveries[-200:]
        record["finalTraining"] = guard.settings()
    common.atomic_json(run_dir / "run.json", record)
    events.emit("completed", status=record["status"], epochs=len(history), stoppedEarly=stopped_early, durationMs=record["durationMs"])
    events.close()
    return common.EXIT_OK


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--run", required=True, help="the run folder, dlway/runs/<run-id>")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu", "mps"])
    parser.add_argument("--resume", action="store_true", help="continue from the run's last checkpoint")
    parser.add_argument("--no-oom-recovery", action="store_true", help="let an out-of-memory error end the run instead of redoing the step in smaller pieces")
    parser.add_argument("--xray", action="store_true", help="record what each layer does after every epoch")
    parser.add_argument("--explain", type=int, default=0, metavar="N", help="after training, explain N held-out rows or pictures with Captum (explanations.json)")
    args = parser.parse_args(argv)
    run_dir = Path(args.run).resolve()
    started = common.now_iso()
    clock = time.monotonic()
    try:
        return train(args)
    except SystemExit as asked:
        # The guard asking to be started again from the last checkpoint (exit code 3, and no run.json): not a failure, so nothing is recorded as one.
        return asked.code if isinstance(asked.code, int) else common.EXIT_ERROR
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
