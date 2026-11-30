# M7 — Automatic CUDA out-of-memory recovery

**Status:** Phases 0 to 3 built and tested on a CPU with injected errors (24 November 2026); Phases 4 and 5 (real hardware, browser spike) not done. See [§15](#15-implementation-status-24-november-2026). The rest of this document is the plan as written.

**Written:** 31 October 2026, from the code on branch `claude/jolly-goldberg-qz7b6w`. Every "today" claim in §2 was read from this repository. The Desktop IDE (`DLWAY-IDE`) could not be opened from this session; claims about it are marked **(Desktop, unverified)**.

**Source:** module M7 of *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026). "Catches `torch.cuda.OutOfMemoryError` and frees the cache. It then retries from the last checkpoint with a halved batch plus gradient accumulation (same effective batch), escalating to AMP and then gradient checkpointing. Every step is logged on the run timeline." Platform: Desktop only ("a browser OOM is a tab crash"). Priority P1, effort M, differentiation High, risk Medium. It is step 2 of the report's one-minute demo (§7.2).

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [How an OOM behaves](#3-how-a-cuda-oom-behaves) · [Options](#4-options-considered) · [Design](#5-design) · [Phases](#6-phases) · [Testing](#7-testing) · [Risks](#8-risks) · [Decisions](#9-decisions-needed) · [Out of scope](#10-out-of-scope) · [Effort](#11-effort) · [Demo and claims](#12-demo-and-claims) · [Relation to other modules](#13-relation-to-other-modules) · [Files](#14-file-map)

---

## 1. Summary

**Where CUDA training actually happens today.** The report places M7 on the Desktop, but this repository already drives real PyTorch training on a GPU in two places. Both run on an attached Jupyter kernel (a local GPU box, or Kaggle's T4):

1. **Fine-Tune → Hugging Face Hub → Run it on a kernel.** A LoRA fine-tune using `transformers.Trainer`, as a detached background process with a JSON-lines progress file, a `STOP` file and reconnect after a reload ([lib/fineTune/kernel/](../../lib/fineTune/kernel/), [hfFineTuneCodeGenerator.ts](../../components/studio/builder/hfFineTuneCodeGenerator.ts)). Its default batch size is **32** ([lib/fineTune/defaults.ts](../../lib/fineTune/defaults.ts)). On a 6 GB laptop GPU that runs out of memory for most models above roughly 100 M parameters at typical text lengths. Today an OOM ends the run with the raw error text.
2. **Research → Generate & run, native target.** A hand-written PyTorch loop with per-epoch checkpoints, RNG state and resume, run in segments on the kernel ([templates/native.ts](../../lib/research/generation/templates/native.ts), [execution/native.ts](../../lib/research/execution/native.ts)). Its gradient accumulation already weights each micro-batch by its rows (`(value * len(chosen) / group_rows).backward()`), so splitting a batch is exact there.

Neither catches an OOM. Two more hosts are coming: the portable runner of [M3](M3-dual-runtime-handoff.md), which already reserves exit code 3 for M7, and the Desktop's own training studio **(Desktop, unverified)**.

**The plan.** One small, dependency-free Python module, `dlway_oom.py`, written once and shipped into every generated training project (like Research's `PYTHON_CANONICAL`). It does four things:
- **Classify:** decide whether an exception is a recoverable out-of-memory error, an unrecoverable CUDA failure, or something else.
- **Recover in the step, without going back:** free memory properly (outside the `except` block, see §3), then redo **the same optimizer step** with the batch split into smaller micro-batches. The effective batch and the maths of the update stay the same, so no checkpoint is reloaded and no progress is lost. The new split is kept for the rest of the run.
- **Escalate** when splitting reaches one example: turn on activation (gradient) checkpointing, then mixed precision where allowed. Only if the failure is in the optimizer step, or the CUDA context is broken, reload the last checkpoint, in-process or by restarting the process through the launcher.
- **Explain:** every OOM and every recovery is a line in the run's event file. That line holds the step, the phase, what was asked for, what was in use, the device, what was changed and that the effective batch is unchanged. When nothing fits, the run ends with a diagnosis computed from measured memory, not a stack trace. For example: "the model needs 5.1 GB before any data; this GPU has 6.0 GB, 0.9 GB of it used by another program".

The **Web Studio shows it** on the runs it already watches:
- the Fine-Tune run screen and Research's Results stage get markers on the loss chart, a recovery list, and the settings the run finished with;
- the next Fine-Tune run on the same GPU offers "use 8 × 4, which worked last time".

The Desktop and M3's runner read the same events.

**Two adapters, not one:**
- **Hugging Face `Trainer`** (Fine-Tune): a `Trainer` subclass that overrides `training_step` and `prediction_step` to split an inputs batch. These are the documented extension points, and Trainer's own step counting, scheduler and checkpoints are untouched.
- **Hand-written loops** (Research, M3): a `guard.step(group, run_micro)` call around one optimizer step.

---

## 2. Where we are

| Area | Today | Evidence |
|---|---|---|
| Fine-Tune kernel run | `RUNNER_PY` installs missing packages (`transformers>=4.44`, `peft>=0.12`, `accelerate>=0.33`, `torch>=2.2`) and runs `finetune.py` **in its own process via `runpy`**, writing `exit.json`. The script appends `metrics.jsonl` lines (`stage`, `rows`, `baseline`, `step`, `epoch`, `result`, `saved`, `error`, `done`); DLWAY polls every 3 s. | [snippets.ts](../../lib/fineTune/kernel/snippets.ts) lines 212-245; [protocol.ts](../../lib/fineTune/kernel/protocol.ts) lines 17-26; [job.ts](../../lib/fineTune/kernel/job.ts) |
| Fine-Tune training | `TrainingArguments(per_device_train_batch_size=B, per_device_eval_batch_size=B, eval_strategy="epoch", save_strategy="epoch", load_best_model_at_end=True, save_total_limit=2, fp16=torch.cuda.is_available())`. No gradient accumulation, no gradient checkpointing. | `hfFineTuneCodeGenerator.ts:384-401` |
| Fine-Tune failure | `except BaseException` → `dlway_note("error", message=str(error)[:600], detail=traceback)` and re-raise. An OOM shows as "CUDA out of memory. Tried to allocate …". | `hfFineTuneCodeGenerator.ts:217-219` |
| Fine-Tune pre-flight | Reports the kernel's GPU name and memory (`gpuMemoryGB` from `nvidia-smi`); warns about no GPU, a CPU-only torch, no internet, low disk. Says nothing about whether the run will fit. | [preflight.ts](../../lib/fineTune/kernel/preflight.ts); `snippets.ts:24-35` |
| Fine-Tune run record | `KernelRunRecordInput` keeps hyperparameters, kernel label/provider/folder, progress and outcome. | [records.ts](../../lib/fineTune/kernel/records.ts) |
| Research native loop | Custom loop: shuffled indices, `batchSize` micro-batches grouped by `accumulationSteps`, row-weighted losses, finite-gradient check, clipping, `optimizer.step()`, per-epoch atomic checkpoint (`model`, `optimizer`, `scheduler`, RNG, sampler RNG), `--resume`, `--segment-epochs`. Features and targets are tensors on the device. No AMP option. | `templates/native.ts:144-227` |
| Research execution | The snapshot is written to `~/.dlway-research/<project>/<run>` on the kernel and run with `subprocess.Popen`; events are `DLWAY_RESEARCH_EVENT {json}` lines on stdout, read by `RunEventReader`. | `execution/native.ts:15-40`; [events.ts](../../lib/research/execution/events.ts) |
| Research run record | `runSchema` is a **strict** zod object (schemaVersion 1) with `checks`, `diagnostic`, `environment`; no field for mid-run changes. Device defaults to CPU ("the tested portable default"). | [schemas.ts](../../lib/research/schemas.ts) lines 123-135; `config/definitions.ts:57-75` |
| Builder "Jupyter · Python" | TensorFlow/Keras or scikit-learn on the kernel; TensorFlow has no native GPU on Windows since 2.10. | [pythonCodeGenerator.ts](../../components/studio/builder/pythonCodeGenerator.ts); [explorer_gpu_training_plan.md](../../explorer_gpu_training_plan.md) §3 |
| Browser training | TF.js in a worker; an error becomes a `run-error` message with its text. The Resources pane warns above 85 % page memory / 90 % GPU memory. No recovery. | `public/tfjs-worker.js:665`; [ResourcesPane.tsx](../../components/studio/explorer/ResourcesPane.tsx) lines 116-122 |
| Desktop | "Native PyTorch training studio: run/cancel/list, live metrics, HPO, LR-finder, gradient checking, benchmarking" in `src-tauri/src/*/ml_studio.rs`, `scripts/ml/*.py` **(Desktop, unverified)**. | [docs/backlog.md](../backlog.md) E4 |

**Nothing in the repository mentions `OutOfMemoryError`.** The only OOM handling is wording for a deployed page (`lib/deploy/hub/runtime/app.ts:80`) and for DuckDB (`lib/pipelines/runtime/stepErrors.ts`).

---

## 3. How a CUDA OOM behaves

These are the facts the design rests on. The Phase 0 tests and the Phase 4 hardware check confirm each one on our versions.

| # | Fact | Consequence for the design |
|---|---|---|
| F1 | `torch.cuda.OutOfMemoryError` (a `RuntimeError` subclass since torch 1.13) is raised by the caching allocator when an allocation fails. The CUDA context stays usable. | In-process recovery is possible for this class. |
| F2 | Other memory failures surface as plain `RuntimeError` text: `CUDA error: out of memory` (often from cuBLAS/cuDNN handle creation), `CUBLAS_STATUS_ALLOC_FAILED`, `cuDNN error: CUDNN_STATUS_NOT_ENOUGH_WORKSPACE`, and on Apple `MPS backend out of memory`. ROCm raises the same `OutOfMemoryError` class. | Classification by type **and** by message, with a fixed, tested list. |
| F3 | Errors such as `CUDA error: an illegal memory access` or `device-side assert` leave the context unusable for the rest of the process. | Not an OOM. Recovery for these is a **process restart** from the last checkpoint, at most twice, or a clean failure. |
| F4 | The exception's traceback keeps the failed step's frames alive, and with them its activation tensors. Freeing memory inside the `except` block frees little. | The guard records the failure in `except`, leaves the block, *then* deletes references, runs `gc.collect()` and `torch.cuda.empty_cache()`. This is the pattern Accelerate's `find_executable_batch_size` uses. |
| F5 | During `backward()`, gradients are accumulated into `.grad` leaf by leaf, so an OOM part-way leaves some parameters with a partial gradient for this micro-batch. | After an OOM in forward or backward, **zero the gradients and redo the whole optimizer step** (every micro-batch of the group), never just the failed micro-batch. |
| F6 | An OOM inside `optimizer.step()` (Adam allocates its state lazily on the first step; foreach kernels update parameters in groups) can leave some parameters updated and others not. | An OOM in the optimizer phase is never retried in place: reload the last checkpoint. |
| F7 | Fragmentation can make an allocation fail with enough total free memory. `PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True` reduces it. | Set it at start-up when not set (it must be set before CUDA initialises), and record it in the run. The first recovery step is "free and retry once" only when reserved-but-unallocated memory is large. |
| F8 | Memory used by **other processes** on the same GPU, a browser using WebGPU included, counts against the device. `torch.cuda.mem_get_info()` gives free/total for the device. | The diagnosis separates "this run's memory" from "other programs". |
| F9 | Batch-norm running statistics are updated in each forward pass, and dropout draws random numbers in each forward pass. | Redoing a step applies those again for the redone rows. A recovered run is therefore close to, not bit-identical with, an uninterrupted one, and the run says so. Without BatchNorm or dropout the update is identical up to floating-point summation order (tested). |

---

## 4. Options considered

| Option | What it is | Verdict |
|---|---|---|
| **A. Split the step in place, escalate, reload only when needed** | Redo the failed optimizer step with smaller micro-batches; keep the split; checkpointing/AMP next; checkpoint reload only for optimizer-phase OOMs or a broken context | **Recommended.** Loses no progress in the common case and keeps the effective batch exact. |
| B. The report's literal version: always reload the last checkpoint with half the batch and twice the accumulation | Simple | Loses up to an epoch every time. The Fine-Tune and Research checkpoints are per epoch. A also needs this path, but only for optimizer-phase OOMs and broken contexts. |
| C. `TrainingArguments(auto_find_batch_size=True)` (Accelerate's `find_executable_batch_size`) | Built into transformers | No. It halves the per-device batch **without** raising gradient accumulation, so the effective batch and the learning dynamics change. It restarts the inner training loop. It is silent about what it did. |
| D. Find the largest batch before training (Lightning's `scale_batch_size`) | A trial at start-up | Complementary: that is M2's calibration, skipped by request. It does not cover a long sequence late in an epoch, or memory taken by another program mid-run, which are the cases M7 is for. |
| E. Browser (TF.js) recovery | Catch a WebGL/WebGPU allocation failure, restart from a checkpoint with a smaller batch | Not in the main plan. Whether TF.js surfaces a catchable error or loses the device is browser-dependent. `model.fit` has no gradient accumulation, so the effective batch would change. A spike is Phase 5 (optional). |

---

## 5. Design

### 5.1 `dlway_oom.py`: one module, every host

Written once in TypeScript as a template string (`lib/training/oom/guardPy.ts`, exporting `OOM_GUARD_PY` and its version) and written into each training project as `dlway_oom.py`: Fine-Tune's kernel folder, Research's `src/`, M3's runner folder. It has no dependency beyond `torch`, and it imports nothing from DLWAY.

```python
class OomGuard:
    def __init__(self, events, *, effective_batch, micro_batch=None, policy=Policy(), device=None): ...
    # Hand-written loops (Research, M3): runs one optimizer step as micro-batches; returns the summed loss.
    def step(self, group_rows, run_micro, *, zero_grad, optimizer_step): ...
    # Trainer adapter: split one inputs dict along the batch axis into the current number of chunks.
    def split_inputs(self, inputs): ...
    def classify(self, error) -> "oom" | "fatal-cuda" | "other": ...
    def memory(self) -> dict: ...          # allocated, reserved, peak, device free/total, other-process estimate
    def diagnose(self) -> dict: ...        # static vs per-row memory, what would fit, suggestions
    state: dict                            # micro_batch, accumulation, checkpointing, precision, recoveries — saved in checkpoints
```

**Policy** (from the run's configuration; the defaults are in §9):

```python
@dataclass
class Policy:
    enabled: bool = True
    split: bool = True                     # smaller micro-batches, same effective batch
    checkpointing: bool = True             # activation checkpointing when splitting reaches 1 row
    precision: "never" | "allowed" = ...   # mixed precision as a last step; "allowed" changes the numbers
    reload: bool = True                    # reload the last checkpoint for optimizer-phase OOMs
    restart: bool = True                   # exit 3 → launcher restarts from checkpoint (broken context)
    max_recoveries: int = 8
    max_restarts: int = 2
```

### 5.2 The recovery ladder

When an OOM is classified (F1/F2) in phase `forward` / `backward` / `eval`, `optimizer`, or as a fatal CUDA error (F3):

| Step | Condition | Action | Effective batch | Numbers |
|---|---|---|---|---|
| 0 | First OOM of the run **and** reserved − allocated > 25 % of the device (fragmentation, F7) | Free (F4), retry the step once unchanged | same | same |
| 1 | `micro > 1` | Free; zero the gradients; **micro ← the largest divisor of the effective batch ≤ micro / 2**; redo the whole optimizer step | same, exactly | same (up to summation order; F9) |
| 2 | `micro == 1`, checkpointing allowed and off | Free; enable activation checkpointing (§5.4); redo the step | same | same |
| 3 | precision `"allowed"`, currently fp32, device supports it | Free; enable autocast with bf16 if supported, else fp16 with a `GradScaler` created now; redo the step | same | **changed**, and marked |
| R | OOM in phase `optimizer` (F6), **or** any step above fails again at its limit with the reload policy on | Reload the last checkpoint in-process (model, optimizer, scheduler, RNG, guard state) with the current settings; continue | same | as of that checkpoint |
| X | Fatal CUDA error (F3), or memory doesn't come back after freeing (allocated after cleanup > static + 10 %) | Write the guard state, then **exit with code 3**; the launcher restarts the script with `--resume` (at most `max_restarts`) | same | as of the last checkpoint |
| F | Nothing left, or `max_recoveries` reached | End the run with `recovery-failed` and the diagnosis (§5.6) | — | — |

**Why divisors.** With micro-batches that divide the effective batch, every optimizer step sees exactly the same rows as before: 32 → 16 → 8 → 4 → 2 → 1, 10 → 5 → 2 → 1, a prime → 1. The hand-written loop weights each micro-batch by its rows (Research already does), so the update is the same, not "about the same".

**Not jumping straight to a computed size.** After at least one successful step, the guard knows the static memory and the peak per row, and could compute a size that fits. It still halves, but uses the computed size to **skip** halvings it knows would fail. The timeline then reads "32 → 8 (16 would need 6.4 GB)" rather than three OOMs in a row.

**Sticky, and remembered.** The new split is kept for the rest of the run and written into every checkpoint (`guard.state`), so a resume continues with it. At the end, the run records the settings it finished with, and the Web offers them next time (§5.7).

### 5.3 Adapter 1: Hugging Face `Trainer` (Fine-Tune)

```python
class DlwayTrainer(Trainer):
    def training_step(self, model, inputs, *args, **kwargs):
        # inputs: the dict for one micro-step as Trainer prepared it (before _prepare_inputs moves it to the device)
        return self.dlway_guard.trainer_step(lambda chunk, scale: super(DlwayTrainer, self).training_step(model, chunk, *args, **kwargs) * scale, inputs)
    def prediction_step(self, model, inputs, prediction_loss_only, ignore_keys=None):
        return self.dlway_guard.trainer_predict(lambda chunk: super(DlwayTrainer, self).prediction_step(model, chunk, prediction_loss_only, ignore_keys), inputs)
```

- **Inside one Trainer micro-step,** the guard splits `inputs` along the batch axis into k chunks and calls the parent's `training_step` on each, so each does its own forward and backward. The returned losses are summed with weights so the gradient equals the unsplit one:
  - **Per-example mean losses** (sequence classification): each chunk is weighted by `rows_chunk / rows`.
  - **Token-level losses with `num_items_in_batch`** (transformers ≥ 4.46, causal LM): each chunk's loss is already `sum / num_items_in_batch` for the whole step, so the weight is 1.
  - Which case applies is decided once, from the installed transformers version and the model type. Phase 1's gradient-equality test checks it on the lowest and the newest supported versions.
- **An OOM in a chunk:** gradients are zeroed only for **this optimizer step**. That means recording the parameter `.grad` at the start of the step's first micro-step when accumulation > 1, or, more simply, setting `gradient_accumulation_steps` to 1 in the generated script (it is 1 today) so a Trainer micro-step *is* the optimizer step. **Recommended: keep Trainer accumulation at 1; the guard does the splitting.** Trainer's step count, learning-rate schedule, logging and epoch checkpoints are then unchanged by a recovery.
- **Evaluation:** `prediction_step` splits the same way and concatenates logits and labels. An eval OOM never changes training settings.
- **Checkpointing (ladder step 2):** `model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})`. For PEFT models, also `model.enable_input_require_grads()`, without which the LoRA weights get no gradient under checkpointing (a known PEFT pitfall, tested). Both can be called mid-run.
- **Precision (ladder step 3):** the script already turns on fp16 when CUDA is available (`hfFineTuneCodeGenerator.ts:398`), so step 3 rarely applies. Switching Trainer's precision mid-run is not supported cleanly, so for Fine-Tune step 3 is "restart from the last epoch checkpoint with bf16/fp16" via ladder X.
- **Version support:** `training_step`'s signature gained `num_items_in_batch` in transformers 4.46. The override passes `*args, **kwargs` through. `NEEDED` in `RUNNER_PY` becomes `transformers>=4.46`, so only one loss convention needs supporting on the low end (decision D5).
- **Launcher change (ladder X):** `RUNNER_PY` runs the script with `subprocess.run([sys.executable, "finetune.py", *flags])` instead of `runpy`, so a broken CUDA context can be replaced by a new process. On exit code 3 it reads `oom_state.json`, writes a `recovery` line ("restarting from epoch 2 with …"), and runs the script again with `--resume`. The script then calls `trainer.train(resume_from_checkpoint=True)`. `STOP`, kill-by-process-group and `exit.json` behave as today, since the launcher is still the process-group leader.

### 5.4 Adapter 2: hand-written loops (Research native runtime, M3 runner)

The Research loop at `templates/native.ts:187-201` becomes:

```python
for group in groups(indices, c["batchSize"] * c["accumulationSteps"]):         # one optimizer step's rows
    loss_sum = guard.step(
        group,
        run_micro=lambda rows, weight: backward_rows(rows, weight),               # forward + (loss * weight).backward(), returns loss·rows
        zero_grad=lambda: optimizer.zero_grad(set_to_none=True),
        optimizer_step=lambda: (clip(), optimizer.step() if not scaler else scaler_step()),
    )
```

- `guard.step` slices `group` into micro-batches of the current size and calls `run_micro(rows, len(rows) / len(group))` for each. It then calls `optimizer_step` (phase `optimizer`, so an OOM there goes to ladder R).
- **Equivalence:** the "effective batch" is `batchSize × accumulationSteps` from the configuration. At the start `micro = batchSize`, so the loop behaves exactly as today until an OOM. A test asserts that the generated code without an OOM gives identical results.
- **Activation checkpointing (ladder 2):** the generated `model.py`'s `forward` evaluates operations in order (`nativeModel` in `compile.ts`). With `model.dlway_checkpointing = True` it wraps each weighted operation's call in `torch.utils.checkpoint.checkpoint(op, x, use_reentrant=False, preserve_rng_state=True)`, so dropout masks are the same on recomputation. The same flag is added to M3's generated model.
- **Precision (ladder 3):** `torch.autocast(device_type, dtype=bf16|fp16)` around `run_micro`; a `torch.amp.GradScaler` created at the switch (fp16 only), saved in later checkpoints.
- **Reload (ladder R):** the runtime already saves atomic per-epoch checkpoints with RNG state and resumes from them (`templates/native.ts:144-175`). The guard calls the same loader in-process and reapplies its own state.
- **Restart (ladder X):** Research's executor (`execution/native.ts`, `execute()`) treats exit code 3 like a segment boundary. It re-runs `train.py --resume` with the guard state, at most `max_restarts` times. M3's runner contract already reserves exit code 3 for this.
- **Data on the device:** the Research loop keeps the whole feature tensor on the GPU. When the static measurement shows that tensor dominates, the diagnosis says so ("the training data takes 3.2 GB of GPU memory"), and ladder X restarts with `dataOnDevice=false` (rows moved per micro-batch). That costs some speed, does not change the numbers, and is recorded.

### 5.5 Events: one vocabulary for every host

Each host writes these in its own channel: `dlway_note(...)` into Fine-Tune's `metrics.jsonl`, `emit(run, ...)` as `DLWAY_RESEARCH_EVENT` lines, and M3's `events.jsonl`. The payload is the same everywhere:

```jsonc
{ "kind": "memory", "step": 400, "allocatedBytes": …, "reservedBytes": …, "peakBytes": …, "deviceFreeBytes": …, "deviceTotalBytes": … }   // every logged step (cheap)
{ "kind": "oom", "step": 812, "epoch": 3, "phase": "forward" | "backward" | "optimizer" | "eval",
  "microBatch": 32, "accumulation": 1, "effectiveBatch": 32, "requestedBytes": 2147483648,
  "allocatedBytes": …, "reservedBytes": …, "deviceFreeBytes": …, "deviceTotalBytes": …, "device": "NVIDIA GeForce RTX 3050 Laptop GPU",
  "error": "CUDA out of memory. Tried to allocate 2.00 GiB …" }
{ "kind": "recovery", "step": 812, "action": "retry" | "split" | "checkpointing" | "precision" | "reload" | "restart" | "data-off-device",
  "from": { "microBatch": 32, "accumulation": 1, "checkpointing": false, "precision": "fp32" },
  "to":   { "microBatch": 8,  "accumulation": 4, "checkpointing": false, "precision": "fp32" },
  "effectiveBatch": 32, "lostSteps": 0, "changesNumbers": false,
  "message": "Ran out of GPU memory at step 812 (needed 2.0 GB more). Continuing with 8 rows at a time, 4 times per step: still 32 per step." }
{ "kind": "recovery-failed", "reason": "static" | "limit" | "fatal" | "disabled",
  "diagnosis": { "staticBytes": …, "perRowBytes": …, "otherProcessesBytes": …, "deviceTotalBytes": … },
  "message": "…", "suggestions": ["…"] }
```

- `requestedBytes` is parsed from PyTorch's message ("Tried to allocate 2.00 GiB") when present.
- **Fine-Tune** (`protocol.ts`): `MetricLine` gains the four kinds, `KernelProgress` gains `memory` (series), `recoveries[]` and `finalSettings`, and `applyMetricLine` folds them. Unknown kinds are ignored today (`readMetricLine` returns null), so an older screen reading a newer run shows it without the timeline, not broken.
- **Research** (`schemas.ts`): `runSchema` gets an **optional** `recoveries` array and `finalTraining` object, additive to schemaVersion 1. A recovered run also gets a `checks` entry `{ name: "oom_recovery", passed: true, detail }`, so anything that reads only `checks` still sees it.

### 5.6 The diagnosis when nothing fits

Measured, never guessed:
- `staticBytes`: allocated after the first successful optimizer step, between steps (weights, gradients, optimizer state, plus data kept on the device).
- `perRowBytes`: (peak − static) / micro-batch, averaged over the logged steps.
- `otherProcessesBytes`: device used (total − free) − this process's reserved.

The messages, in priority order:

| Situation | Message |
|---|---|
| static > device total − other | "The model needs 5.1 GB before any data (its weights, their gradients and the optimizer's state), and this GPU has 6.0 GB, 0.9 GB of it used by another program. No batch size fits." + suggestions: lower LoRA rank / a smaller model / close the other program (a browser tab training on WebGPU counts) / a GPU with more memory (Kaggle's T4 has 16 GB) |
| a single row doesn't fit even with checkpointing | "One example of 512 tokens needs 1.4 GB more than is free. Shorter texts (Max length 256) would fit." (Fine-Tune; the setting is named, never changed silently) |
| other processes hold most of it | "Another program is using 3.2 GB of this GPU. Close it and run again; DLWAY changed nothing." |
| limit reached | "Recovered 8 times and still running out; the run was ended so it doesn't loop. The last settings tried were …" |

The Fine-Tune screen shows the message in the run's result card (where the raw error shows today), with the suggestions as buttons where a setting can be changed ("Use Max length 256 and run again").

### 5.7 What the Web Studio shows

**Fine-Tune (kernel run):**
- **Loss chart:** a marker at each recovery step (amber), with a tooltip saying what changed. An optional "GPU memory" line from the `memory` lines, against the device total.
- **"What happened" list under the chart,** one line per OOM and recovery. Example: "Step 812 · ran out of memory in the backward pass · continued with 8 × 4 (still 32 per step) · nothing lost."
- **Result card:** "Finished with 8 rows at a time × 4 per step, gradient checkpointing off, half precision", or the diagnosis.
- **Next run:** the setup panel shows "Last run of this model on *RTX 3050 6 GB* finished at 8 × 4. [Start at 8 × 4]". The generated script then starts with that split, with the effective batch still the one the person set. The value is keyed by (base model, kernel GPU name, max length) and stored in the run record (`records.ts`). Kernel pre-flight already reports the GPU name.
- **Settings** (Fine-Tune advanced): "If the GPU runs out of memory: ⦿ Recover automatically (same results per step) ○ Also allow half precision ○ Stop the run".

**Research (Results stage):**
- The same markers and list on the run's training-history chart.
- The reproduction ladder: a run with `changesNumbers: true` recoveries is labelled "precision changed during the run". A run recovered by splitting is labelled "recovered from out-of-memory, same effective batch".
- Configuration gains an `oomRecovery` parameter: `same-numbers` (default) | `allow-precision-change` | `off`, included in the config hash like every other parameter.

**Builder (TF.js):** unchanged in the main plan (§4 E).

### 5.8 Desktop and M3

- **M3's runner** imports `dlway_oom.py` from its runner folder, and writes the §5.5 events into `events.jsonl`. Exit code 3 is already reserved. The Web's run importer (M3 Phase 4) reads `recoveries` into the imported `trainingRun`.
- **Desktop** **(unverified)**: two duties. Restart the runner on exit code 3, up to the count in `oom_state.json`. Show the §5.5 events on its run view. If its own `scripts/ml/*.py` trainers are kept, they can import the same module. The contract is identical to the Web's, so the module is the single source of behaviour.

---

## 6. Phases

Estimates are for one person. The two-person schedule is in §11.

### Phase 0 — The module and its tests (≈ 4 days)

1. `lib/training/oom/guardPy.ts`: `OOM_GUARD_PY` (classification, freeing, ladder, memory, diagnosis, state save/load, event writer injection) and `OOM_GUARD_VERSION`.
2. **Fault injection for tests and demos:** `DLWAY_OOM_INJECT="step=5,micro>8,phase=backward"` makes the guard raise a real `torch.cuda.OutOfMemoryError` at that point. It works on a CPU-only torch, so tests need no GPU. It is ignored unless the variable is set.
3. Python-gated tests (`it.skipIf(!process.env.DLWAY_PYTHON)`, as `__tests__/research/nativeSnapshot.test.ts` does) on a CPU torch:
   - classification of the fixed error list (F2/F3);
   - divisor sequence;
   - **gradient equality:** one step on a small MLP with an injected OOM gives the same parameters as one step without, within 1e-6 (no dropout or BatchNorm);
   - optimizer-phase OOM goes to reload;
   - `max_recoveries` stops;
   - state round-trips through a checkpoint.
4. Pure TS tests: event parsing and folding for both hosts.

*Done when:* all of the above pass in a CPU environment.

### Phase 1 — Fine-Tune on a kernel (≈ 1.5 weeks)

1. Generated script (kernel mode): write `dlway_oom.py` beside it; `DlwayTrainer` (§5.3); `gradient_accumulation_steps=1` kept explicit; `memory` lines on each logged step; `--resume` flag; `expandable_segments` set before importing torch; policy from the screen's setting.
2. `RUNNER_PY`: run the script as a subprocess; exit-code-3 restart loop with `oom_state.json`; `transformers>=4.46`.
3. `job.ts` sends `dlway_oom.py` with the script, through the same chunked sender.
4. `protocol.ts` / `records.ts`: new line kinds, `recoveries`, `memory`, `finalSettings`; remembered settings per (model, GPU, max length).
5. UI (`RunPanels.tsx`, `runView.ts`, `SetupPanels.tsx`): markers, list, result card, diagnosis with action buttons, "Start at 8 × 4", the setting.
6. Tests:
   - **Python-gated, offline:** a tiny model built from a config (`BertConfig(...)` → `AutoModelForSequenceClassification.from_config`, and a tiny GPT-2 config for the causal case, with no download) runs one epoch with an injected OOM at step 3. Training completes; gradients at the recovered step equal an unsplit run's within 1e-5 (both loss conventions); the epoch's checkpoint resumes.
   - The PEFT + checkpointing path gives non-zero LoRA gradients.
   - Restart: exit 3 → resumed run completes.
   - Protocol fold tests for every new line.
   - The existing `scripts/kernel-lora-smoke.mjs` gains an injected-OOM variant.

*Done when:* with injection on a local CPU Jupyter, a run recovers, finishes, shows its markers and list, and offers the remembered split on the next run.

### Phase 2 — Research native runtime (≈ 1 week)

1. `templates/native.ts`: the group loop of §5.4, AMP option, `dlway_checkpointing` in the generated model, guard state in checkpoints, `dataOnDevice`.
2. `config/definitions.ts`: `oomRecovery` parameter (in the config hash).
3. `execution/native.ts`: exit-code-3 handling as a continuation.
4. `schemas.ts`: optional `recoveries` and `finalTraining`; `checks` entry.
5. `ResultsStage.tsx` and the reproduction ladder (§5.7).
6. Tests:
   - Generated-code snapshot unchanged except the guard lines.
   - With no OOM, results identical to today's runtime on the fixture spec.
   - With an injected OOM, parameters equal within 1e-6 (fixture without dropout); with dropout, the run completes and is labelled.
   - Optimizer-phase injection → reload → completes.
   - Fatal injection → exit 3 → continuation completes.

*Done when:* `__tests__/research/full.test.ts` passes with and without injection under `RESEARCH_PYTHON`.

### Phase 3 — M3 runner and Desktop contract (≈ 2 days; after M3 Phase 2)

1. The M3 runner template imports the module; `events.jsonl` carries the §5.5 events; `run.json` gets `recoveries`.
2. A short contract section in `docs/project-format.md` (M3) for the Desktop: exit code 3, `oom_state.json`, event kinds.

### Phase 4 — Real hardware (≈ 2–3 days)

On the reference laptop (RTX 3050 6 GB Laptop GPU, as in `explorer_gpu_training_plan.md`), with a local Jupyter kernel:
- Fine-Tune LoRA on a 0.5–1.1 B model (for example Qwen2.5-0.5B, whose architecture the generator already knows) at batch 32, max length 512: record where it OOMs, what the guard chose, the time overhead of the split and of checkpointing, and that the recovered run's final loss is within normal run-to-run variation of a run started at the recovered split.
- A Kaggle T4 run of the same, to see the kernel restart path survive the provider's process handling.
- A deliberate "another program holds memory" case: a second process allocating 2 GB. Check the diagnosis names it.

Findings go into a short "Measured" section of this plan and into the Docs page.

### Phase 5 (optional) — Browser spike (≈ 2 days)

Can TF.js 4.22 report an allocation failure on WebGPU and WebGL as a catchable error without losing the device? If it can, a follow-up plan restarts a Builder run from its last checkpoint with half the batch, labelled "batch changed from 64 to 32 (the browser trainer has no gradient accumulation)". If it can't, document that and stop.

---

## 7. Testing

| Level | What | Where |
|---|---|---|
| Python unit (CPU, injection) | classification list, divisors, gradient equality, optimizer-phase reload, limits, state round-trip | `__tests__/training/oom/*.test.ts` (Python-gated) |
| Trainer adapter (CPU, offline tiny models) | both loss conventions, eval splitting, PEFT + checkpointing gradients, resume after restart | `__tests__/fineTune/oomTrainer.test.ts` (Python-gated) |
| Research runtime | unchanged results without OOM; equal parameters with OOM; reload; restart | `__tests__/research/full.test.ts`, `nativeSnapshot.test.ts` with `DLWAY_OOM_INJECT` |
| Protocol / UI state | new metric lines fold correctly; old screens ignore them; remembered settings keyed correctly | `__tests__/fineTune/*`, `__tests__/research/*` |
| Smoke | kernel LoRA smoke with injection | `scripts/kernel-lora-smoke.mjs` |
| Hardware | §6 Phase 4 | manual, recorded |

The injection hook is what makes this testable without a GPU in the test environment. It raises the same exception class PyTorch does, at a chosen phase. The tests therefore exercise the real freeing, splitting and reload code paths. Only the allocator's own behaviour (F7) needs Phase 4.

---

## 8. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Trainer internals change (`training_step` signature, loss scaling with `num_items_in_batch`) | Medium | High: wrong gradient scale | Pass-through signature; minimum `transformers>=4.46`; gradient-equality tests on the lowest and newest versions; the guard refuses to split (and says so) on a version it doesn't recognise. |
| Freeing doesn't release memory (references held by user code, cuDNN workspaces) | Medium | Medium | Ladder X restarts the process from the checkpoint. The `memory` check after cleanup decides. |
| Recovery loops (OOM, split, OOM …) | Low | Medium | Divisors strictly decrease; `max_recoveries`; the computed skip (§5.2). |
| Silent change of results | Low | High | Precision changes are off by default for Research, and always flagged (`changesNumbers`). The split keeps the effective batch exact; F9 differences are labelled. |
| Gradient checkpointing breaks LoRA gradients | Medium | High | `enable_input_require_grads()`; a test asserts non-zero adapter gradients. |
| Kaggle/Colab kill or restart behaviour differs | Medium | Medium | The restart path is per process and local to the run folder; checked in Phase 4. |
| Overhead of `memory` lines | Low | Low | Only on already-logged steps; `torch.cuda.memory_*` calls are cheap. |

---

## 9. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | Default recovery policy | **Fine-Tune:** recover by splitting and checkpointing; half precision is already on with CUDA. **Research:** `same-numbers` (no precision change) because results are reproduction claims. **M3:** `same-numbers`. **Decided 31 Oct 2026: as recommended.** |
| D2 | Remember "what fitted" per (model, GPU, length) and offer it next time | **Yes.** It turns one OOM into zero next time, without M2's calibration. **Decided 31 Oct 2026: as recommended.** |
| D3 | Process restart on a broken CUDA context | **Yes, at most 2 restarts per run.** **Decided 1 Nov 2026: as recommended.** |
| D4 | Data-off-device as a recovery step for Research | **Yes.** It doesn't change numbers, only speed. **Decided 1 Nov 2026: as recommended.** |
| D5 | Raise the kernel's minimum to `transformers>=4.46` | **Yes.** One loss convention less to support. Kaggle's image is newer already. **Decided 31 Oct 2026: as recommended.** |
| D6 | Browser spike (Phase 5) | **Do it only if time allows after Phase 4.** The report scopes M7 to native, and the Builder has no accumulation to keep the batch exact. **Decided 31 Oct 2026: as recommended.** |
| D7 | Access to `DLWAY-IDE` | Needed for the Desktop half of Phase 3 (as for M3). **Decided 1 Nov 2026: access is needed; the team grants it (not yet available to this session).** |

---

## 10. Out of scope

- Predicting the fit before training (M2, skipped).
- Reducing memory by changing the *model* (LoRA rank, sequence length, a smaller base) without the person's click. These are suggestions with buttons, never automatic.
- 8-bit optimisers, CPU offload, ZeRO and DeepSpeed: new dependencies, and different results.
- Multi-GPU and distributed training.
- TensorFlow/Keras OOM on the Builder's Python target (TensorFlow is maintenance-only; the report cuts it).
- TF.js recovery in the browser beyond the Phase 5 spike.

---

## 11. Effort

| Phase | One person |
|---|---|
| 0 Module + tests | 4 days |
| 1 Fine-Tune | 1.5 weeks |
| 2 Research | 1 week |
| 3 M3 / Desktop contract | 2 days (after M3 Phase 2) |
| 4 Hardware check | 2–3 days |
| 5 Browser spike (optional) | 2 days |
| **Total** | **≈ 4–4.5 weeks; about 2–2.5 weeks with two people** (Phases 1 and 2 are independent after Phase 0) |

This is in line with the report's "M". Most of the risk is in the Trainer adapter's loss scaling, which Phase 1's gradient-equality tests are there to settle early.

---

## 12. Demo and claims

**The demo (report §7.2 step 2, the part M7 owns):**
1. On the RTX 3050 6 GB laptop, Fine-Tune a 0.5 B model with LoRA on a text dataset at batch 32, max length 512, on the local kernel.
2. The loss chart starts. At step 1 (or later, on the first long batch) an amber marker appears: "Ran out of GPU memory in the backward pass (needed 1.6 GB more). Continuing with 8 rows at a time, 4 times per step: still 32 per step. Nothing lost."
3. The run finishes. The result card says it finished at 8 × 4. Starting a second run offers "Start at 8 × 4".
4. A second terminal allocates 3 GB on the GPU before a run: the run ends with "Another program is using 3.0 GB of this GPU …", not a stack trace.

**Safe claims:**
- "A training run that runs out of GPU memory continues by itself, with the same number of examples per update. Its timeline shows what changed, when, and that no progress was lost."
- "When nothing can fit, DLWAY says why from measured memory (the model, the data, or another program) instead of showing a CUDA error."

**Not to claim:**
- "First to recover from OOM": Accelerate's `find_executable_batch_size` and Lightning's batch-size finder exist (report §2.7). What is ours is mid-run, same-effective-batch, visible on the timeline.
- "Never OOM again".
- "Identical results" when BatchNorm or dropout are present (F9).

---

## 13. Relation to other modules

- **M3:** shares the runner, the event file and exit code 3. M7's module is one of the runner's files.
- **M2 (skipped):** M7's `memory` lines and remembered settings are the measured data M2's calibration would have used. If M2 is revived, it starts from them.
- **M4 (capsule):** `finalTraining` and `recoveries` are part of what a capsule must record to make a re-run comparable. A Verify of a recovered run starts at the recovered split.
- **M5 (tracker):** runs that recovered can be filtered and compared, since a split run's curves can differ slightly (F9).
- **M10 (Training X-ray):** shares the `memory` series; a per-layer memory view would sit on the same data.

---

## 14. File map

New:

```
lib/training/oom/guardPy.ts            OOM_GUARD_PY (dlway_oom.py), OOM_GUARD_VERSION
lib/training/oom/events.ts             TS types + parse/fold for memory / oom / recovery / recovery-failed
lib/training/oom/remembered.ts         "what fitted" per (model, GPU, length), from run records
__tests__/training/oom/*.test.ts       Python-gated guard tests, TS event tests
__tests__/fineTune/oomTrainer.test.ts  Python-gated Trainer adapter tests
```

Changed:

```
components/studio/builder/hfFineTuneCodeGenerator.ts   kernel mode: DlwayTrainer, memory lines, --resume, policy, expandable_segments
lib/fineTune/kernel/snippets.ts                        RUNNER_PY: subprocess + exit-3 restart; transformers>=4.46
lib/fineTune/kernel/job.ts                             send dlway_oom.py
lib/fineTune/kernel/protocol.ts, records.ts            new lines, recoveries, finalSettings, remembered settings
components/studio/finetune/RunPanels.tsx, runView.ts, SetupPanels.tsx   timeline, result card, "Start at …", setting
lib/research/generation/templates/native.ts            group loop via guard, AMP, checkpointing flag, dataOnDevice
lib/research/generation/compile.ts                     dlway_checkpointing in nativeModel; write src/dlway_oom.py
lib/research/config/definitions.ts                     oomRecovery parameter
lib/research/execution/native.ts                       exit 3 as continuation
lib/research/schemas.ts                                optional recoveries, finalTraining
components/studio/research/ResultsStage.tsx            markers, list, ladder label
scripts/kernel-lora-smoke.mjs                          injected-OOM variant
```

---

## 15. Implementation status (24 November 2026)

**Phases 0 to 3 are built and tested on a CPU with injected errors. Phase 4 is measured on the RTX 3050 (not the LoRA run and not a Kaggle T4) and Phase 5 is answered: see [Measured on the reference laptop](#measured-on-the-reference-laptop-26-november-2026).** Nothing is committed.

- **Phase 0:** `lib/training/oom/python/dlway_oom.py` is the one source (classification, the ladder, memory readings, diagnosis, state file, fault injection `DLWAY_OOM_INJECT`, `make_trainer_class` for Hugging Face). `lib/training/oom/guardPy.ts` is generated from it by `scripts/build-oom-guard.mjs` (`npm run build:oom-guard`; `check:oom-guard` is in `prebuild`). Tests: `__tests__/training/oom/guard.test.ts` (classification, divisors, gradient equality of a split step against the whole step, optimizer-phase reload, the recovery limit, state round trip).
- **Phase 1, Fine-Tune on a kernel:** the generated script, its runner with the exit-code-3 restart loop, `job.ts`, `protocol.ts`, `records.ts`, the run view (markers, list, result card) and the setting **If the GPU runs out of memory**. Tests: `__tests__/fineTune/oomTrainer.test.ts` (a tiny BERT and a tiny GPT-2 from config, no download; recovery, same adapter gradients, restart) and `__tests__/lib/fineTune/oomProtocol.test.ts`.
- **Phase 2, Research native runtime:** the generated training loop uses the guard, `oomRecovery` is a run setting, exit code 3 is a continuation (at most two restarts), the results stage lists recoveries. Test: `__tests__/research/oomRecovery.test.ts`.
- **Phase 3, the M3 runner:** `dlway_oom.py` is bundled beside `train.py` (six runner files), `events.jsonl` carries the events, `run.json` gets `recoveries` and `finalTraining`, `--no-oom-recovery`, the contract in `docs/project-format.md`. Test: `__tests__/portable/runnerOom.test.ts`.
- **Docs:** the page "When the GPU Runs Out of Memory".

**Findings while building it** (worth knowing for Phase 4):
- Which loss scale a Hugging Face model needs is not one convention: BERT's loss ignores `num_items_in_batch` and GPT-2's uses it. The trainer adapter decides by a probe, not by a model list.
- LoRA's A matrices have exactly zero gradient at the start, and Adam turns float noise on them into a visible weight difference. Compare gradients, not final weights, when testing equality.
- Exit code 3 has two meanings, told apart by `run.json` (see `docs/project-format.md`). A guard that exhausted its ladder must not ask for a restart: the same split would only fail again.

## Measured on the reference laptop (26 November 2026)

RTX 3050 6 GB Laptop GPU with Intel UHD, driver 592.82, Windows 11, PyTorch 2.14.1+cu126, Chromium 153, TensorFlow.js 4.22. Raw output: `docs/measurements/m7-*.json`; the scripts are `scripts/oom-hardware-check.py` and `scripts/webgpu-oom-spike.mjs`. Each figure is one run.

**Phase 4, real hardware.**

| Fact | Measured |
|---|---|
| F1, F2: a real error is classified | `torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 512.00 MiB…` is `oom` and the request is read (536,870,912 bytes). On Windows the message's per-process lines are garbage ("Process 10416 has 17179869184.00 GiB memory in use"), so the diagnosis never uses them. |
| The update is the same | A step of 65,536 rows settled on micro-batches of 32,768 after two recoveries (a retry, then a split); its weights equal the same rows accumulated by hand at that size, difference 0.0. |
| What splitting costs | 7.0 s for the recovered step against 3.5 s for the same pieces without the failed tries: the tries, paid once. The split is kept for later steps. |
| What checkpointing costs | step 1.57 s to 2.08 s (×1.33), peak memory 3.64 GB to 2.84 GB (−22%). |
| F7, expandable segments | Not supported on Windows (`PYTORCH_CUDA_ALLOC_CONF=expandable_segments` has no effect there), so it is set only elsewhere. |
| F8, another program | A second process holding 3 GB made the recovered step take **225 s** (it settled on 16,384 rows after three recoveries) against about 7 s alone. The diagnosis measured only 0.99 GB of "other programs": the driver had moved part of the hold aside, so `deviceFreeBytes` over-states what is free. |

**A finding that changes the design: Windows lends the card's work to system memory.** With NVIDIA's *CUDA sysmem fallback* (on by default) an allocation beyond the card's own memory succeeds. 10 GB were allocated on the 6 GB card and a pass over them ran at 1/10 to 1/28 of the speed of a pass inside the card; the first calibration put a step of 131,072 rows at 200 s, and no error was ever raised until system memory ran out (9 GB "allocated by PyTorch" on a 6 GB card). The guard as built would have done nothing on this laptop. **Fix, built:** `dlway_oom.cap_device_memory()` holds a Windows process to 95% of what is free on the card (`torch.cuda.set_per_process_memory_fraction`), so a shortfall is a real `OutOfMemoryError` and the ladder runs (a `warning` event says so once; `memory` events carry `capBytes`; `DLWAY_OOM_NO_CAP=1` and the `cap_device_memory` policy switch it off). With the cap the same model failed at a batch of 65,536 instead of crawling at 131,072. Tests: `__tests__/training/oom/guard.test.ts` (three cases against a stand-in `torch.cuda`).

**Not measured:** a LoRA fine-tune of Qwen2.5-0.5B on the kernel, and a Kaggle T4. The model used is a plain MLP made large enough to overflow the card; the Hugging Face trainer paths are tested on a CPU only.

**Phase 5, the browser spike: answered, and the answer is no.** TensorFlow.js was filled in 256 MB tensors until something gave:

| Backend, adapter | What reached the page |
|---|---|
| WebGPU, RTX 3050 (Ampere) | after 5,888 MB: an `uncapturederror` (`ID3D12Device::CreateCommittedResource … CheckOutOfMemoryHRESULT`), then `device.lost` (reason `unknown`, "A valid external Instance reference no longer exists") and an `AbortError` from `mapAsync` |
| WebGPU, Intel UHD (Gen 12) | after 6,144 MB: the same `AbortError` and device loss |
| WebGL, RTX 3050 | the page stopped answering for 150 s |
| WebGL, Intel UHD | the tab crashed ("Target crashed") |

So an allocation failure is **not** a catchable error with a device left to use: on WebGPU it arrives as an uncaptured device error followed by device loss, on WebGL the tab goes. D6 says to document that and stop, and the page "When the GPU Runs Out of Memory" now says so. What protects a browser run is the Memory check before it and the browser checkpoints. The follow-up (watch `device.lost`, offer to start again with half the batch) is built, see §16.

**Docs.** The page "When the GPU Runs Out of Memory" has the Windows finding, the browser result and these numbers.

## 16. The browser follow-up, built (29 November 2026)

The Studio's TensorFlow.js worker watches for a lost device (WebGPU `device.lost`, WebGL `webglcontextlost`). The runs in it end saying so, a new worker starts with a fresh backend, and the canvas offers **Resume from epoch N with batch H** (the last checkpoint) or **Train again with batch H** (half). `lib/training/gpuLoss.ts`, `hooks/use-tfjs.tsx`, `BrowserCheckpoints.tsx`. Not tried on a real out-of-memory in a browser.
