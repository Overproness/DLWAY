"""dlway_oom.py: what to do when a training step runs out of GPU memory.

One module, written beside every generated training script (Fine-Tune's kernel folder, Research's native runtime, the portable runner). It needs `torch` and
nothing from DLWAY.

An out-of-memory error in the middle of a step is not the end of a run. The guard redoes *the same optimizer step* with the batch split into smaller
micro-batches, so the effective batch and the maths of the update stay what they were, and nothing is reloaded or lost. If splitting reaches one example it
turns on activation checkpointing, then (only where the person allowed it) mixed precision. An out-of-memory error in the optimizer, or a CUDA context that
broke, asks for the last checkpoint instead. Every OOM and every recovery is an event; when nothing fits the run ends with a diagnosis measured from what the
GPU held, not a stack trace.

The ladder, in order (docs/module-plans/M7-oom-recovery.md, section 5.2):

    0  retry once, unchanged, when the allocator's own fragmentation looks like the cause
    1  split: micro-batch -> the largest divisor of the effective batch that is at most half of it
    2  activation checkpointing
    3  mixed precision (changes the numbers, so only when allowed)
    R  reload the last checkpoint (an OOM in the optimizer step, or nothing else left)
    X  exit with code 3 so the launcher restarts the script from its checkpoint (a CUDA context that is no longer usable)
    F  recovery-failed, with the diagnosis

Fault injection, for tests and demos. DLWAY_OOM_INJECT="step=5,micro>8,phase=backward[,times=2][,fresh]" raises a real torch.cuda.OutOfMemoryError at that point,
on any machine ("fatal" raises a broken-context error instead; "fresh" only before the run has been restarted). It does nothing unless the variable is set.
"""

from __future__ import annotations

import gc
import json
import os
import re
import sys
import time
import traceback

GUARD_VERSION = 1
EXIT_RESTART = 3

# Memory failures that are not torch.cuda.OutOfMemoryError: they arrive as RuntimeError text.
_OOM_TEXT = re.compile(
    r"out of memory|CUBLAS_STATUS_ALLOC_FAILED|CUDNN_STATUS_NOT_ENOUGH_WORKSPACE|CUDNN_STATUS_ALLOC_FAILED|MPS backend out of memory|Failed to allocate .*memory",
    re.IGNORECASE,
)
# Failures that leave the CUDA context unusable for the rest of the process.
_FATAL_TEXT = re.compile(
    r"illegal memory access|device-side assert|unspecified launch failure|misaligned address|uncorrectable ECC|illegal instruction|cudaErrorLaunchFailure|CUDA error: (?:unknown|invalid) ",
    re.IGNORECASE,
)
_ALLOCATE = re.compile(r"Tried to allocate ([0-9.]+) ?(GiB|MiB|KiB|B)\b", re.IGNORECASE)
_UNITS = {"b": 1, "kib": 1024, "mib": 1024**2, "gib": 1024**3}

PRECISIONS = ("fp32", "bf16", "fp16")


class RecoveryFailed(RuntimeError):
    """The ladder is out of steps. `diagnosis` says why, in numbers."""

    def __init__(self, message, diagnosis=None, reason="static"):
        super().__init__(message)
        self.diagnosis = diagnosis or {}
        self.reason = reason


def largest_divisor_at_most(total, limit):
    """The largest divisor of `total` that is no more than `limit` (at least 1)."""
    total = max(1, int(total))
    for candidate in range(min(max(1, int(limit)), total), 0, -1):
        if total % candidate == 0:
            return candidate
    return 1


def classify(error):
    """"oom" (recoverable), "fatal-cuda" (the process needs replacing) or "other" (not ours)."""
    message = str(error)
    if _FATAL_TEXT.search(message):
        return "fatal-cuda"
    if type(error).__name__ == "OutOfMemoryError" or isinstance(error, MemoryError):
        return "oom"
    if isinstance(error, RuntimeError) and _OOM_TEXT.search(message):
        return "oom"
    return "other"


def requested_bytes(message):
    """How much the failed allocation asked for, when PyTorch said."""
    found = _ALLOCATE.search(message or "")
    return int(float(found.group(1)) * _UNITS[found.group(2).lower()]) if found else None


def _phase_of(error, default):
    """`backward` when the failure came out of autograd, else what the caller was doing."""
    try:
        for frame in traceback.extract_tb(error.__traceback__):
            if frame.name in ("backward", "_engine_run_backward"):
                return "backward"
    except Exception:  # noqa: BLE001
        pass
    return default


def _torch():
    try:
        import torch

        return torch
    except Exception:  # noqa: BLE001
        return None


def _cuda(torch):
    return torch is not None and torch.cuda.is_available()


# On Windows the graphics driver can lend a card's work to ordinary memory instead of failing (NVIDIA's "CUDA - Sysmem Fallback Policy", on by default on laptops):
# an allocation beyond the card's own memory succeeds and every use of it crosses the PCIe bus, so the step does not run out of memory, it runs 10 to 100 times
# slower. Measured on an RTX 3050 6 GB laptop (scripts/oom-hardware-check.py): 9 GB "allocated" on a 6 GB card, a step of 200 seconds. The guard therefore holds the
# process's allocations to what the card has free, so a shortfall is a real out-of-memory error, which is recovered from by a smaller piece, not by crawling.
SPILL_HEADROOM = 0.95


def cap_device_memory(headroom=SPILL_HEADROOM):
    """Limits this process's CUDA allocations to `headroom` of the memory that is free on the card now (plus what this process already holds).

    Returns the limit in bytes, or None when there is nothing to do: not Windows (a Linux driver fails instead of lending), no CUDA card, or DLWAY_OOM_NO_CAP is set.
    """
    torch = _torch()
    if sys.platform != "win32" or not _cuda(torch) or os.environ.get("DLWAY_OOM_NO_CAP"):
        return None
    free, total = torch.cuda.mem_get_info()
    cap = int((free + torch.cuda.memory_reserved()) * headroom)
    torch.cuda.set_per_process_memory_fraction(min(1.0, cap / max(1, total)))
    return cap


def _format_bytes(value):
    if value is None:
        return "an unknown amount"
    for unit, size in (("GB", 1024**3), ("MB", 1024**2), ("KB", 1024)):
        if abs(value) >= size:
            return "%.1f %s" % (value / size, unit)
    return "%d B" % value


class _Injection:
    """DLWAY_OOM_INJECT: where to raise a real out-of-memory error."""

    def __init__(self, text):
        self.step = None
        self.micro_over = None
        self.phase = "forward"
        self.times = None
        self.fatal = False
        self.fresh = False
        for part in (text or "").split(","):
            part = part.strip()
            if not part:
                continue
            if part == "fatal":
                self.fatal = True
            elif part == "fresh":
                self.fresh = True
            elif part.startswith("step="):
                self.step = int(part[5:])
            elif part.startswith("micro>"):
                self.micro_over = int(part[6:])
            elif part.startswith("phase="):
                self.phase = part[6:]
            elif part.startswith("times="):
                self.times = int(part[6:])
        self.fired = 0

    def check(self, phase, step, micro, restarts=0):
        if phase != self.phase:
            return
        if self.fresh and restarts > 0:
            return
        if self.step is not None and step != self.step:
            return
        if self.micro_over is not None and micro <= self.micro_over:
            return
        if self.times is not None and self.fired >= self.times:
            return
        self.fired += 1
        torch = _torch()
        if self.fatal:
            raise RuntimeError("CUDA error: an illegal memory access was encountered (injected by DLWAY_OOM_INJECT)")
        message = "CUDA out of memory. Tried to allocate 2.00 GiB (injected by DLWAY_OOM_INJECT)"
        error_class = getattr(torch, "OutOfMemoryError", None) or getattr(getattr(torch, "cuda", None), "OutOfMemoryError", None) or RuntimeError
        raise error_class(message)


class OomGuard:
    """Runs optimizer steps so that an out-of-memory error is recovered from, not fatal.

    effective_batch  rows in one optimizer step (batch size x accumulation): what recovery never changes
    micro_batch      rows in one forward/backward pass at the start (defaults to the whole effective batch)
    emit             a function taking one event dict (kind, ...); the host writes it where its screen reads it
    policy           dict: enabled, split, checkpointing, precision ("never"|"allowed"), reload, restart, max_recoveries, max_restarts, max_reloads
    hooks            dict of callables the host supplies: checkpointing() turns activation checkpointing on, precision(name) turns mixed precision on and
                     returns the name it chose, reload() loads the last checkpoint and returns True when it did
    state_path       where the guard state is written before an exit-3 restart (oom_state.json)
    """

    DEFAULT_POLICY = {
        "enabled": True,
        "split": True,
        "checkpointing": True,
        "precision": "never",
        "reload": True,
        "restart": True,
        "max_recoveries": 8,
        "max_restarts": 2,
        "max_reloads": 2,
        "cap_device_memory": True,
    }

    def __init__(self, emit=None, *, effective_batch, micro_batch=None, policy=None, hooks=None, state_path=None, memory_every=20, inject=None):
        self.emit = emit or (lambda event: None)
        self.effective_batch = max(1, int(effective_batch))
        self.policy = {**self.DEFAULT_POLICY, **(policy or {})}
        self.hooks = hooks or {}
        self.state_path = state_path
        self.memory_every = memory_every
        self.state = {
            "microBatch": max(1, min(int(micro_batch or self.effective_batch), self.effective_batch)),
            "evalMicroBatch": None,
            "checkpointing": False,
            "precision": "fp32",
            "recoveries": 0,
            "restarts": 0,
            "reloads": 0,
            "retried": False,
            "history": [],
        }
        self.start_settings = self.settings()
        self.step_index = 0
        self.static_bytes = None
        self.row_bytes = None
        self.history = []
        spec = inject if inject is not None else os.environ.get("DLWAY_OOM_INJECT")
        self.injection = _Injection(spec) if spec else None
        self.cap_bytes = cap_device_memory() if self.policy["enabled"] and self.policy["cap_device_memory"] else None
        if self.cap_bytes:
            self.emit({
                "kind": "warning",
                "message": "Windows can lend a graphics card's work to ordinary memory instead of failing, which makes a step 10 to 100 times slower. This run is held to %s of the card, so a shortfall is handled by a smaller piece instead of by slowing down." % _format_bytes(self.cap_bytes),
            })

    # ── settings and state ──────────────────────────────────────────────────────────────────────────────────────────────────────

    @property
    def micro_batch(self):
        return self.state["microBatch"]

    def settings(self):
        micro = self.state["microBatch"]
        return {
            "microBatch": micro,
            "accumulation": max(1, -(-self.effective_batch // micro)),
            "checkpointing": self.state["checkpointing"],
            "precision": self.state["precision"],
        }

    def state_dict(self):
        return json.loads(json.dumps(self.state))

    def load_state_dict(self, state):
        """Takes what a checkpoint (or oom_state.json) recorded, so a resumed run goes on at the split it had reached."""
        if not state:
            return
        for key in ("microBatch", "evalMicroBatch", "checkpointing", "precision", "recoveries", "restarts", "reloads", "retried", "history"):
            if key in state:
                self.state[key] = state[key]
        self.state["microBatch"] = max(1, min(int(self.state["microBatch"]), self.effective_batch))
        # The settings the hooks switched on do not survive a new process: put them back.
        if self.state["checkpointing"] and self.hooks.get("checkpointing"):
            self.hooks["checkpointing"]()
        if self.state["precision"] != "fp32" and self.hooks.get("precision"):
            self.hooks["precision"](self.state["precision"])

    def save_state(self, path=None):
        path = path or self.state_path
        if not path:
            return
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as handle:
            json.dump({"guardVersion": GUARD_VERSION, "effectiveBatch": self.effective_batch, "state": self.state_dict()}, handle)
        os.replace(tmp, path)

    @classmethod
    def load_state_file(cls, path):
        try:
            with open(path, "r", encoding="utf-8") as handle:
                return json.load(handle).get("state")
        except Exception:  # noqa: BLE001
            return None

    # ── memory ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

    def memory(self):
        torch = _torch()
        if not _cuda(torch):
            return {"device": "cpu", "capBytes": None, "allocatedBytes": None, "reservedBytes": None, "peakBytes": None, "deviceFreeBytes": None, "deviceTotalBytes": None}
        free, total = torch.cuda.mem_get_info()
        return {
            "device": torch.cuda.get_device_name(),
            "capBytes": self.cap_bytes,
            "allocatedBytes": int(torch.cuda.memory_allocated()),
            "reservedBytes": int(torch.cuda.memory_reserved()),
            "peakBytes": int(torch.cuda.max_memory_allocated()),
            "deviceFreeBytes": int(free),
            "deviceTotalBytes": int(total),
        }

    def _free(self):
        """Gives memory back. Called outside the `except` block that caught the error, whose traceback still holds the failed step's tensors."""
        gc.collect()
        torch = _torch()
        if _cuda(torch):
            torch.cuda.empty_cache()

    def _note_step_memory(self, micro):
        torch = _torch()
        if not _cuda(torch):
            return
        allocated = torch.cuda.memory_allocated()
        peak = torch.cuda.max_memory_allocated()
        self.static_bytes = int(allocated)
        row = (peak - allocated) / max(1, micro)
        self.row_bytes = row if self.row_bytes is None else 0.7 * self.row_bytes + 0.3 * row
        torch.cuda.reset_peak_memory_stats()
        if self.step_index == 1 or (self.memory_every and self.step_index % self.memory_every == 0):
            event = {"kind": "memory", "step": self.step_index}
            event.update({key: value for key, value in self.memory().items() if key != "device"})
            self.emit(event)

    # ── the step ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

    def _chunks(self, rows, micro):
        for start in range(0, len(rows), micro):
            yield rows[start : start + micro]

    def _inject(self, phase, micro):
        if self.injection:
            self.injection.check(phase, self.step_index, micro, self.state["restarts"])

    def step(self, group_rows, run_micro, *, zero_grad, optimizer_step):
        """One optimizer step over `group_rows`, in micro-batches, redone smaller if the GPU runs out of memory.

        run_micro(rows, weight)  forward and backward for these rows, with the loss scaled by `weight` (rows / the step's rows); returns the loss it added
        zero_grad()              clears the gradients; called at the start of every attempt (a failure part-way leaves a partial gradient)
        optimizer_step()         clips and steps the optimizer

        Returns the summed loss of the step.
        """
        if not self.policy["enabled"]:
            total = 0.0
            zero_grad()
            for chunk in self._chunks(group_rows, self.micro_batch):
                total = total + run_micro(chunk, len(chunk) / max(1, len(group_rows)))
            optimizer_step()
            return total
        self.step_index += 1
        count = max(1, len(group_rows))
        while True:
            phase = "forward"
            failure = None
            total = 0.0
            micro = self.micro_batch
            try:
                zero_grad()
                for index, chunk in enumerate(self._chunks(group_rows, micro)):
                    phase = "forward"
                    self._inject("forward", micro)
                    value = run_micro(chunk, len(chunk) / count)
                    total = total + value
                    if index == 0:
                        phase = "backward"
                        self._inject("backward", micro)
                phase = "optimizer"
                self._inject("optimizer", micro)
                optimizer_step()
            except BaseException as error:  # noqa: BLE001
                kind = classify(error)
                if kind == "other":
                    raise
                # Keep what is needed and let the exception, whose traceback holds the failed step's tensors, go (F4).
                failure = (kind, phase if phase == "optimizer" else _phase_of(error, phase), str(error))
            if failure is None:
                self._note_step_memory(micro)
                return total
            self._recover(*failure)

    def eval_step(self, rows, run_micro):
        """Runs an evaluation pass over `rows` in micro-batches and returns each chunk's result, in order. An out-of-memory error splits this pass only: it never
        changes the training settings."""
        while True:
            micro = self.state["evalMicroBatch"] or max(1, len(rows))
            results, failure = [], None
            try:
                for chunk in self._chunks(rows, micro):
                    self._inject("eval", micro)
                    results.append(run_micro(chunk))
            except BaseException as error:  # noqa: BLE001
                kind = classify(error)
                if kind != "oom":
                    raise
                failure = str(error)
            if failure is None:
                return results
            self._free()
            if micro <= 1 or not self.policy["enabled"] or self.state["recoveries"] >= self.policy["max_recoveries"]:
                raise RecoveryFailed("Ran out of GPU memory evaluating even one example.", self.diagnose(), "static")
            smaller = max(1, micro // 2)
            self.state["evalMicroBatch"] = smaller
            self.state["recoveries"] += 1
            self.emit(self._event("recovery", action="split", phase="eval", message="Ran out of GPU memory while evaluating. Evaluating %d rows at a time now; training is unchanged." % smaller, **{"from": {"microBatch": micro}, "to": {"microBatch": smaller}}, changesNumbers=False, lostSteps=0, effectiveBatch=self.effective_batch))

    # ── recovery ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

    def _event(self, kind, **fields):
        event = {"kind": kind, "step": self.step_index}
        event.update(fields)
        self.history.append(event)
        return event

    def _recover(self, kind, phase, message):
        policy = self.policy
        before = self.settings()
        memory = self.memory()
        oom = {"phase": phase, "microBatch": before["microBatch"], "accumulation": before["accumulation"], "effectiveBatch": self.effective_batch, "requestedBytes": requested_bytes(message), "error": message[:300]}
        oom.update({key: value for key, value in memory.items()})
        self.emit(self._event("oom", **oom))
        self.state["recoveries"] += 1
        self._free()
        if self.state["recoveries"] > policy["max_recoveries"]:
            self._fail("limit", "Recovered %d times and still running out of memory; the run was ended so it does not loop. The last settings tried were %s." % (policy["max_recoveries"], self._describe(before)))
        if kind == "fatal-cuda":
            self._restart("The GPU's CUDA context is no longer usable (%s)." % message[:120])
        if phase == "optimizer":
            # The optimizer may have updated some parameters and not others (F6): nothing to redo in place.
            self._reload_or_fail("The optimizer ran out of memory.", before, restart_ok=True)
            return
        # 0. fragmentation: the allocator holds much more than the tensors need.
        if not self.state["retried"] and memory["reservedBytes"] is not None and memory["deviceTotalBytes"]:
            if memory["reservedBytes"] - (memory["allocatedBytes"] or 0) > 0.25 * memory["deviceTotalBytes"]:
                self.state["retried"] = True
                self._recovered("retry", before, "Ran out of GPU memory at step %d with much of it held but unused. Freed it and tried the same step again." % self.step_index, 0)
                return
        # 1. smaller micro-batches, the same effective batch.
        if policy["split"] and before["microBatch"] > 1:
            target = max(1, before["microBatch"] // 2)
            if self.row_bytes and self.static_bytes is not None and memory["deviceTotalBytes"]:
                other = max(0, (memory["deviceTotalBytes"] - memory["deviceFreeBytes"]) - (memory["reservedBytes"] or 0))
                fits = int((memory["deviceTotalBytes"] * 0.92 - other - self.static_bytes) / max(1.0, self.row_bytes))
                target = max(1, min(target, fits))
            new = largest_divisor_at_most(self.effective_batch, target)
            if new < before["microBatch"]:
                self.state["microBatch"] = new
                self._recovered("split", before, None, 0)
                return
        # 2. activation checkpointing.
        if policy["checkpointing"] and not self.state["checkpointing"] and self.hooks.get("checkpointing"):
            self.hooks["checkpointing"]()
            self.state["checkpointing"] = True
            self._recovered("checkpointing", before, None, 0)
            return
        # 3. mixed precision, which changes the numbers.
        if policy["precision"] == "allowed" and self.state["precision"] == "fp32" and self.hooks.get("precision"):
            chosen = self.hooks["precision"]("auto")
            if chosen:  # a host that cannot do it here (no bf16 on this device) answers nothing, and the ladder goes on
                self.state["precision"] = chosen
                self._recovered("precision", before, None, 0, changes_numbers=True)
                return
        # R. nothing smaller to try: the last checkpoint may free what a long run fragmented.
        self._reload_or_fail("One example at a time still does not fit.", before)

    def _describe(self, settings):
        text = "%d rows at a time, %d times per step" % (settings["microBatch"], settings["accumulation"])
        if settings["checkpointing"]:
            text += ", with activation checkpointing"
        if settings["precision"] != "fp32":
            text += ", in %s" % settings["precision"]
        return text

    def _recovered(self, action, before, message, lost, changes_numbers=False):
        after = self.settings()
        if message is None:
            if action == "split":
                message = "Ran out of GPU memory at step %d. Continuing with %s: still %d rows per step." % (self.step_index, self._describe(after), self.effective_batch)
            elif action == "checkpointing":
                message = "Ran out of GPU memory at step %d with one row at a time. Turned on activation checkpointing: the same numbers, more time." % self.step_index
            elif action == "precision":
                message = "Ran out of GPU memory at step %d. Switched to %s, as allowed: the numbers change." % (self.step_index, after["precision"])
        self.state["history"] = (self.state["history"] + [{"step": self.step_index, "action": action, "to": after}])[-50:]
        self.emit(self._event("recovery", action=action, message=message, effectiveBatch=self.effective_batch, lostSteps=lost, changesNumbers=changes_numbers, **{"from": before, "to": after}))

    def _reload_or_fail(self, why, before, restart_ok=False):
        """Reload the last checkpoint in this process if the host can. Failing that, an error in the optimizer (which may have half-updated the weights) asks the launcher
        for a restart from the checkpoint; the same split that failed would only fail again, so any other failure ends the run."""
        policy = self.policy
        if policy["reload"] and self.hooks.get("reload") and self.state["reloads"] < policy["max_reloads"]:
            self.state["reloads"] += 1
            if self.hooks["reload"]():
                self._recovered("reload", before, "%s Went back to the last checkpoint and continued with %s." % (why, self._describe(self.settings())), None)
                return
        if restart_ok and policy["restart"] and self.state["restarts"] < policy["max_restarts"] and self.hooks.get("can_restart", lambda: True)():
            self._restart(why)
        self._fail("static", why)

    def _restart(self, why):
        can = self.hooks.get("can_restart")
        if not self.policy["restart"] or self.state["restarts"] >= self.policy["max_restarts"] or (can is not None and not can()):
            self._fail("fatal", why)
        before = self.settings()
        self.state["restarts"] += 1
        self.save_state()
        self.emit(self._event("recovery", action="restart", message="%s Restarting from the last checkpoint with %s." % (why, self._describe(before)), effectiveBatch=self.effective_batch, lostSteps=None, changesNumbers=False, **{"from": before, "to": before}))
        sys.stdout.flush()
        raise SystemExit(EXIT_RESTART)

    def handle_uncaught(self, error):
        """For a script's last `except`: a memory error that got past the guard (the Trainer's optimizer step) asks for a restart from the last checkpoint."""
        kind = classify(error)
        if kind == "other" or not self.policy["enabled"]:
            return False
        self.emit(self._event("oom", phase="optimizer", microBatch=self.micro_batch, accumulation=self.settings()["accumulation"], effectiveBatch=self.effective_batch, requestedBytes=requested_bytes(str(error)), error=str(error)[:300], **self.memory()))
        self.state["recoveries"] += 1
        self._free()
        if self.state["restarts"] >= self.policy["max_restarts"] or not self.policy["restart"]:
            return False
        # The step that failed was the optimizer's or one the guard could not wrap: come back with a smaller split as well.
        if self.state["microBatch"] > 1 and self.policy["split"]:
            self.state["microBatch"] = largest_divisor_at_most(self.effective_batch, max(1, self.state["microBatch"] // 2))
        self._restart("A step ran out of memory outside the guarded part.")
        return True

    def _fail(self, reason, message):
        diagnosis = self.diagnose()
        text = diagnosis.get("message") or message
        if reason == "limit":
            text = message
        self.emit(self._event("recovery-failed", reason=reason, message=text, diagnosis=diagnosis, suggestions=diagnosis.get("suggestions", [])))
        raise RecoveryFailed(text, diagnosis, reason)

    # ── the diagnosis when nothing fits ─────────────────────────────────────────────────────────────────────────────────────────

    def diagnose(self):
        """What the GPU held, measured: weights and optimizer state (static), what each row adds, and what other programs hold."""
        memory = self.memory()
        total, free, reserved = memory["deviceTotalBytes"], memory["deviceFreeBytes"], memory["reservedBytes"]
        other = max(0, (total - free) - (reserved or 0)) if total is not None and free is not None else None
        static = self.static_bytes
        per_row = int(self.row_bytes) if self.row_bytes else None
        diagnosis = {"staticBytes": static, "perRowBytes": per_row, "otherProcessesBytes": other, "deviceTotalBytes": total, "device": memory["device"], "suggestions": []}
        if total is None:
            diagnosis["message"] = "Ran out of memory and nothing smaller was left to try."
            diagnosis["suggestions"] = ["Use a smaller model or a shorter input, or run on a computer with more memory."]
            return diagnosis
        if other is not None and other > 0.3 * total:
            diagnosis["message"] = "Another program is using %s of this GPU. Close it and run again; DLWAY changed nothing." % _format_bytes(other)
            diagnosis["suggestions"] = ["Close the other program (a browser tab training on WebGPU counts)."]
        elif static is not None and static > total - (other or 0):
            diagnosis["message"] = "The model needs %s before any data (its weights, their gradients and the optimizer's state), and this GPU has %s%s. No batch size fits." % (
                _format_bytes(static),
                _format_bytes(total),
                (", %s of it used by another program" % _format_bytes(other)) if other else "",
            )
            diagnosis["suggestions"] = ["Use a smaller model, or a lower LoRA rank.", "Close other programs that use the GPU.", "Use a GPU with more memory (Kaggle's T4 has 16 GB)."]
        elif per_row:
            room = max(0, total - (other or 0) - (static or 0))
            diagnosis["message"] = "One example needs about %s on top of the %s the model takes, and %s is free. Shorter inputs would fit." % (_format_bytes(per_row), _format_bytes(static), _format_bytes(room))
            diagnosis["suggestions"] = ["Shorten the inputs (a smaller Max length).", "Use a smaller model."]
        else:
            diagnosis["message"] = "Ran out of GPU memory and nothing smaller was left to try."
            diagnosis["suggestions"] = ["Use a smaller model or shorter inputs."]
        return diagnosis


# ── Hugging Face Trainer ─────────────────────────────────────────────────────────────────────────────────────────────────────────


def _batch_rows(inputs):
    for key in ("input_ids", "labels", "pixel_values", "input_values", "attention_mask"):
        value = inputs.get(key) if hasattr(inputs, "get") else None
        if value is not None and hasattr(value, "shape") and len(value.shape) > 0:
            return int(value.shape[0])
    for value in inputs.values():
        if hasattr(value, "shape") and len(value.shape) > 0:
            return int(value.shape[0])
    return 0


def _take(inputs, rows, chunk):
    """The slice of every batch-shaped tensor in `inputs` for these rows."""
    return {key: (value[chunk.start : chunk.stop] if hasattr(value, "shape") and len(value.shape) > 0 and int(value.shape[0]) == rows else value) for key, value in inputs.items()}


def make_trainer_class(Trainer):
    """A Trainer whose training and prediction steps are guarded. Gradient accumulation must be 1: a Trainer step is then one optimizer step, and a split
    redoes it whole."""

    class DlwayTrainer(Trainer):
        dlway_guard = None
        dlway_loss_scale = 1.0

        def compute_loss(self, model, inputs, return_outputs=False, num_items_in_batch=None):
            result = super().compute_loss(model, inputs, return_outputs=return_outputs, num_items_in_batch=num_items_in_batch)
            scale = self.dlway_loss_scale
            if scale == 1.0:
                return result
            if return_outputs:
                loss, outputs = result
                return loss * scale, outputs
            return result * scale

        def _dlway_uses_items(self, model, inputs, rows, num_items):
            """Whether this model divides its loss by the item count the Trainer hands it (a token-level loss does), or averages over the rows it is given (a classifier's
            may, even where it accepts the keyword). Found by asking: the loss of the first rows, in evaluation mode, with the count 1 and with 2; a loss that halves
            divides by the count. Asked once, and only when the answer is clear."""
            if num_items is None or not getattr(self, "model_accepts_loss_kwargs", False):
                return False
            cached = getattr(self, "_dlway_items_cache", None)
            if cached is not None:
                return cached
            torch = _torch()
            was_training = model.training
            try:
                model.eval()
                with torch.no_grad():
                    probe = self._prepare_inputs(_take(inputs, rows, range(0, min(rows, 2))))
                    first = self.compute_loss(model, dict(probe), num_items_in_batch=torch.tensor(1))
                    second = self.compute_loss(model, dict(probe), num_items_in_batch=torch.tensor(2))
                one, two = float(first), float(second)
                if not (one == one) or abs(one) < 1e-12:
                    return False  # a loss of nothing says nothing; ask again at the next step
                self._dlway_items_cache = abs(one - 2 * two) <= 1e-4 * abs(one)
                return self._dlway_items_cache
            except BaseException as error:  # noqa: BLE001
                if classify(error) == "other" and not isinstance(error, (TypeError, ValueError)):
                    raise
                return False
            finally:
                if was_training:
                    model.train()

        def training_step(self, model, inputs, *args, **kwargs):
            guard = self.dlway_guard
            rows = _batch_rows(inputs)
            if guard is None or rows == 0:
                return super().training_step(model, inputs, *args, **kwargs)
            num_items = kwargs.get("num_items_in_batch", args[0] if args else None)
            # A model that takes the whole step's item count scales its own loss (weight 1 per chunk); any other averages over the rows it is given.
            by_items = self._dlway_uses_items(model, inputs, rows, num_items)
            parent = super().training_step

            def micro(chunk, weight):
                self.dlway_loss_scale = 1.0 if by_items else weight
                try:
                    return parent(model, _take(inputs, rows, chunk), *args, **kwargs)
                finally:
                    self.dlway_loss_scale = 1.0

            return guard.step(range(rows), micro, zero_grad=lambda: model.zero_grad(set_to_none=True), optimizer_step=lambda: None)

        def prediction_step(self, model, inputs, prediction_loss_only, ignore_keys=None):
            guard = self.dlway_guard
            rows = _batch_rows(inputs)
            if guard is None or rows == 0:
                return super().prediction_step(model, inputs, prediction_loss_only, ignore_keys=ignore_keys)
            parent = super().prediction_step
            results = guard.eval_step(range(rows), lambda chunk: (len(chunk), parent(model, _take(inputs, rows, chunk), prediction_loss_only, ignore_keys=ignore_keys)))
            return _join_predictions(results)

    return DlwayTrainer


def _join_predictions(results):
    """Puts the chunks of a prediction step back together: the loss as the weighted mean, logits and labels end to end."""
    torch = _torch()
    total = sum(count for count, _ in results)
    losses = [(count, parts[0]) for count, parts in results if parts[0] is not None]
    loss = None
    if losses:
        loss = sum(value * (count / total) for count, value in losses)

    def join(index):
        values = [parts[index] for _, parts in results if parts[index] is not None]
        if not values:
            return None
        if isinstance(values[0], (tuple, list)):
            return tuple(torch.cat([group[i] for group in values]) for i in range(len(values[0])))
        return torch.cat(values)

    return loss, join(1), join(2)
