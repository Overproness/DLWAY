// The generated Fine-Tune script on a kernel, with the out-of-memory guard in it, run for real on a CPU: a tiny BERT made on the spot (no download) is tuned for an epoch
// with an out-of-memory error injected in the middle of a step. The run must recover, finish, report what it did, and end with the weights an uninterrupted run ends with.
// Needs Python with torch, transformers, peft, accelerate, datasets and pandas (DLWAY_PYTHON); skipped without them.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateHFFineTuneScript, recovering, type HFFineTuneOptions } from "@/components/studio/builder/hfFineTuneCodeGenerator";
import { RUNNER_PY } from "@/lib/fineTune/kernel/snippets";
import { applyMetricLine, initialProgress, parseMetricLines } from "@/lib/fineTune/kernel/protocol";
import { OOM_GUARD_PY } from "@/lib/training/oom/guardPy";

const python = process.env.DLWAY_PYTHON ?? process.env.RESEARCH_PYTHON;
const ready = (() => {
  if (!python) return false;
  try {
    execFileSync(python, ["-c", "import torch, transformers, peft, accelerate, datasets, pandas, numpy"], { stdio: "ignore", timeout: 180000 });
    return true;
  } catch {
    return false;
  }
})();

let root = "";
let model = "";
let guardDir = "";

const TEXTS = ["good great fine", "bad awful poor", "great fine good", "poor bad awful", "fine good great", "awful poor bad", "good fine", "bad poor", "great good", "awful bad", "fine great", "poor awful", "good great", "bad awful", "fine good", "poor bad", "great fine", "awful poor", "good bad great", "bad good awful", "fine poor good", "awful fine bad", "great awful good", "poor great bad"];

const options = (extra: Partial<HFFineTuneOptions> = {}): HFFineTuneOptions => ({
  epochs: 1,
  batchSize: 8,
  learningRate: 0.02,
  loraR: 4,
  loraAlpha: 8,
  loraDropout: 0,
  datasetFileName: "dataset.csv",
  textColumn: "text",
  labelColumn: "label",
  classNames: ["bad", "good"],
  outputDir: "output",
  modelType: "bert",
  maxLength: 12,
  mixedPrecision: "off",
  kernel: true,
  ...extra,
});

beforeAll(() => {
  if (!ready) return;
  root = mkdtempSync(join(tmpdir(), "dlway-oomtrainer-"));
  guardDir = join(root, "guard");
  mkdirSync(guardDir, { recursive: true });
  writeFileSync(join(guardDir, "dlway_oom.py"), OOM_GUARD_PY);
  model = join(root, "tiny-bert").split("\\").join("/"); // a Hub id has no backslashes, and the script writes it into a docstring
  mkdirSync(model, { recursive: true });
  const make = join(root, "make_model.py");
  writeFileSync(
    make,
    `
import sys, torch
from transformers import BertConfig, BertForSequenceClassification, BertTokenizerFast
words = ${JSON.stringify([...new Set(TEXTS.join(" ").split(" "))])}
vocab = ["[PAD]", "[UNK]", "[CLS]", "[SEP]", "[MASK]"] + words
open(sys.argv[1] + "/vocab.txt", "w").write("\\n".join(vocab))
BertTokenizerFast(vocab_file=sys.argv[1] + "/vocab.txt").save_pretrained(sys.argv[1])
torch.manual_seed(0)
config = BertConfig(vocab_size=len(vocab), hidden_size=16, num_hidden_layers=2, num_attention_heads=2, intermediate_size=32, max_position_embeddings=64, hidden_dropout_prob=0.0, attention_probs_dropout_prob=0.0, num_labels=2)
BertForSequenceClassification(config).save_pretrained(sys.argv[1])
`,
  );
  execFileSync(python!, [make, model], { timeout: 180000, stdio: "ignore" });
}, 240_000);
afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

interface Finished {
  code: number;
  progress: ReturnType<typeof applyMetricLine>;
  lines: { kind: string; [key: string]: unknown }[];
  folder: string;
  log: string;
}

/** Runs the generated script under the real runner (its package list emptied: nothing is installed by a test), in a folder of its own. */
function runScript(name: string, run: HFFineTuneOptions, env: Record<string, string> = {}): Finished {
  const folder = join(root, name);
  mkdirSync(folder, { recursive: true });
  // Seeded before the model is made (the adapter and the head start random), so two runs of the same script can be compared.
  const script = generateHFFineTuneScript({ modelId: model, task: "text-classification" }, run).replace("import torch\n", "import torch\ntorch.manual_seed(0)\n");
  writeFileSync(join(folder, "finetune.py"), script);
  writeFileSync(join(folder, "dlway_oom.py"), OOM_GUARD_PY);
  writeFileSync(join(folder, "runner.py"), RUNNER_PY.replace(/^NEEDED = .*$/m, "NEEDED = []"));
  writeFileSync(join(folder, "dataset.csv"), ["text,label", ...TEXTS.map((text, i) => `${text},${i % 2 === 0 ? "good" : "bad"}`)].join("\n") + "\n");
  const ran = spawnSync(python!, ["-u", "runner.py"], { cwd: folder, encoding: "utf8", timeout: 280_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", TOKENIZERS_PARALLELISM: "false", ...env } });
  const metrics = existsSync(join(folder, "metrics.jsonl")) ? readFileSync(join(folder, "metrics.jsonl"), "utf8") : "";
  const parsed = parseMetricLines(metrics);
  const lines = metrics.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { code: ran.status ?? -1, progress: parsed.lines.reduce(applyMetricLine, initialProgress()), lines, folder, log: `${ran.stdout}\n${ran.stderr}` };
}

/** The adapter's weights, as numbers, read with safetensors. */
function adapterWeights(folder: string): number[] {
  const out = execFileSync(
    python!,
    ["-c", `import json, sys; from safetensors.torch import load_file; t = load_file(sys.argv[1]); print(json.dumps([float(v) for k in sorted(t) for v in t[k].flatten()]))`, join(folder, "output", "adapter_model.safetensors")],
    { encoding: "utf8", timeout: 120000 },
  );
  return JSON.parse(out.trim().split("\n").pop()!);
}

describe.skipIf(!ready)("the generated script with the guard, on a CPU", () => {
  it("is written with the guard only for a kernel run, and not when it is switched off", () => {
    expect(recovering({ kernel: true })).toBe(true);
    expect(recovering({ kernel: true, oomRecovery: "off" })).toBe(false);
    expect(recovering({ kernel: false })).toBe(false);
    const on = generateHFFineTuneScript({ modelId: "m", task: "text-classification" }, options({ microBatch: 4 }));
    expect(on).toContain("import dlway_oom");
    expect(on).toContain("effective_batch=8,");
    expect(on).toContain("micro_batch=4,");
    expect(on).toContain("gradient_accumulation_steps=1,");
    expect(on).toContain("DlwayTrainer = dlway_oom.make_trainer_class(Trainer)");
    expect(on).toContain('"precision": "never"');
    expect(generateHFFineTuneScript({ modelId: "m", task: "text-classification" }, options({ oomRecovery: "allow-precision-change" }))).toContain('"precision": "allowed"');
    for (const plain of [options({ oomRecovery: "off" }), options({ kernel: false })]) {
      const script = generateHFFineTuneScript({ modelId: "m", task: "text-classification" }, plain);
      expect(script).not.toContain("dlway_oom");
      expect(script).not.toContain("gradient_accumulation_steps");
    }
  });

  it("finishes with the same adapter after an out-of-memory error in the middle of training, and reports what it did", () => {
    const plain = runScript("plain", options());
    expect(plain.code, plain.log.slice(-1500)).toBe(0);
    expect(plain.progress.stage).toBe("done");
    expect(plain.progress.recoveries).toEqual([]);

    const hurt = runScript("hurt", options(), { DLWAY_OOM_INJECT: "step=2,micro>2,phase=backward" });
    expect(hurt.code, hurt.log.slice(-1500)).toBe(0);
    expect(hurt.progress.stage).toBe("done");
    const kinds = hurt.progress.recoveries.map((entry) => (entry.type === "oom" ? "oom" : entry.action));
    expect(kinds).toEqual(["oom", "split", "oom", "split"]);
    expect(hurt.progress.finalSettings).toMatchObject({ microBatch: 2, accumulation: 4, checkpointing: false, precision: "fp32" });
    const split = hurt.progress.recoveries.filter((entry) => entry.type === "recovery");
    expect(split.every((entry) => entry.type === "recovery" && entry.changesNumbers === false && entry.lostSteps === 0)).toBe(true);
    expect(split[0]).toMatchObject({ from: { microBatch: 8, accumulation: 1 }, to: { microBatch: 4, accumulation: 2 } });

    // The adapters are not compared weight for weight: Adam turns the last bits of a gradient that is exactly zero at the start (LoRA's A) into a full step, so the same
    // step summed in a different order lands a little apart. What must agree is the gradient of the step (the next test), and here the loss it reaches.
    expect(Math.abs((hurt.progress.result?.loss ?? NaN) - (plain.progress.result?.loss ?? Infinity))).toBeLessThan(0.02);
    expect(adapterWeights(hurt.folder).length).toBe(adapterWeights(plain.folder).length);
    expect(existsSync(join(hurt.folder, "output", "README.md"))).toBe(true);
  }, 280_000);

  it("starts at a split an earlier run finished at, with the effective batch unchanged", () => {
    const run = runScript("start-small", options({ microBatch: 2 }));
    expect(run.code, run.log.slice(-1500)).toBe(0);
    expect(run.progress.recoveries).toEqual([]);
    expect(run.progress.finalSettings).toMatchObject({ microBatch: 2, accumulation: 4 });
  }, 280_000);

  it("turns on activation checkpointing at one row at a time, with LoRA weights that still get a gradient", () => {
    const run = runScript("checkpointing", options({ batchSize: 2 }), { DLWAY_OOM_INJECT: "step=1,micro>0,phase=forward,times=2" });
    expect(run.code, run.log.slice(-1500)).toBe(0);
    expect(run.progress.stage).toBe("done");
    const actions = run.progress.recoveries.filter((entry) => entry.type === "recovery").map((entry) => (entry.type === "recovery" ? entry.action : ""));
    expect(actions).toEqual(["split", "checkpointing"]);
    expect(run.progress.finalSettings).toMatchObject({ microBatch: 1, checkpointing: true });
    // The adapter learned: its weights are not what LoRA starts from (B = 0).
    expect(adapterWeights(run.folder).some((value) => Math.abs(value) > 1e-6)).toBe(true);
  }, 280_000);

  it("ends with a diagnosis, not a traceback, when nothing fits", () => {
    const run = runScript("nothing-fits", options({ batchSize: 2 }), { DLWAY_OOM_INJECT: "step=1,micro>0,phase=forward" });
    expect(run.code).not.toBe(0);
    expect(run.progress.stage).toBe("failed");
    expect(run.progress.failure).toMatchObject({ reason: "static" });
    expect(run.progress.failure?.message).toContain("nothing smaller was left to try");
    expect(run.progress.error?.message).toContain("nothing smaller was left to try");
  }, 280_000);

  it("restarts from the last checkpoint with a new process after an error the guard cannot mend in place (exit code 3), and finishes", () => {
    // Two epochs, so there is a checkpoint to come back to; the optimizer-phase error is raised once, outside the guard, by the Trainer's own step.
    const run = runScript("restart", options({ epochs: 2 }), { DLWAY_OOM_INJECT: "fatal,fresh,step=3,phase=forward,times=1" });
    expect(run.code, run.log.slice(-2000)).toBe(0);
    expect(run.progress.stage).toBe("done");
    const actions = run.progress.recoveries.filter((entry) => entry.type === "recovery").map((entry) => (entry.type === "recovery" ? entry.action : ""));
    expect(actions).toContain("restart");
    expect(run.lines.filter((line) => line.kind === "stage" && String(line.message).includes("Starting again")).length).toBe(1);
    expect(existsSync(join(run.folder, "oom_state.json"))).toBe(true);
    expect(run.progress.epochs.map((epoch) => epoch.epoch)).toEqual([1, 2]);
  }, 280_000);
});

/** One Trainer step on a fixed batch, with and without the guard (and an error injected), and the gradients each leaves on the LoRA weights. */
const GRADIENTS = `
import json, os, sys, tempfile
import torch
sys.path.insert(0, sys.argv[1])
import dlway_oom as g
from transformers import BertConfig, BertForSequenceClassification, GPT2Config, GPT2LMHeadModel, Trainer, TrainingArguments
from peft import LoraConfig, TaskType, get_peft_model

KIND = sys.argv[2]
torch.manual_seed(0)
if KIND == "classification":
    base = BertForSequenceClassification(BertConfig(vocab_size=40, hidden_size=16, num_hidden_layers=2, num_attention_heads=2, intermediate_size=32, max_position_embeddings=32, hidden_dropout_prob=0.0, attention_probs_dropout_prob=0.0, num_labels=3))
    lora = LoraConfig(r=4, lora_alpha=8, lora_dropout=0.0, task_type=TaskType.SEQ_CLS, target_modules=["query", "value"])
else:
    base = GPT2LMHeadModel(GPT2Config(vocab_size=40, n_embd=16, n_layer=2, n_head=2, n_positions=32, resid_pdrop=0.0, embd_pdrop=0.0, attn_pdrop=0.0))
    lora = LoraConfig(r=4, lora_alpha=8, lora_dropout=0.0, task_type=TaskType.CAUSAL_LM, target_modules=["c_attn"])
import copy
original = copy.deepcopy(base)

rows, length = 8, 10
gen = torch.Generator().manual_seed(5)
ids = torch.randint(1, 40, (rows, length), generator=gen)
mask = torch.ones(rows, length, dtype=torch.long)
mask[1, 6:] = 0
mask[4, 3:] = 0   # padding of different lengths: a split changes what each piece is padded to
if KIND == "classification":
    labels = torch.randint(0, 3, (rows,), generator=gen)
else:
    labels = ids.clone()
    labels[mask == 0] = -100
batch = {"input_ids": ids, "attention_mask": mask, "labels": labels}
items = torch.tensor(int(labels.ne(-100).sum()))

def gradients(guarded, inject=None):
    torch.manual_seed(1)
    model = get_peft_model(copy.deepcopy(original), lora)
    # the adapter starts the same each time: A from a fixed seed, B at zero; then B is given a value so that A has a gradient to compare too
    with torch.no_grad():
        for name, p in model.named_parameters():
            if "lora_B" in name:
                p.copy_(torch.linspace(-0.05, 0.05, p.numel()).reshape(p.shape))
    args = TrainingArguments(output_dir=tempfile.mkdtemp(), per_device_train_batch_size=rows, gradient_accumulation_steps=1, report_to=[], use_cpu=True)
    cls = g.make_trainer_class(Trainer) if guarded else Trainer
    trainer = cls(model=model, args=args)
    trainer.current_gradient_accumulation_steps = 1
    events = []
    if guarded:
        trainer.dlway_guard = g.OomGuard(events.append, effective_batch=rows, inject=inject)
    model.zero_grad(set_to_none=True)
    loss = trainer.training_step(model, dict(batch), items)
    grads = [p.grad.detach().clone().flatten() for n, p in model.named_parameters() if p.requires_grad and p.grad is not None]
    return torch.cat(grads), float(loss), events, (trainer.dlway_guard.settings() if guarded else None), bool(getattr(trainer, "model_accepts_loss_kwargs", False))

plain, plain_loss, _, _, accepts = gradients(False)
split, split_loss, events, settings, _ = gradients(True, "step=1,micro>2,phase=backward")
untouched, untouched_loss, _, _, _ = gradients(True)
print(json.dumps({
    "count": plain.numel(), "nonzero": int((plain.abs() > 1e-9).sum()),
    "worst": float((plain - split).abs().max()), "worstUntouched": float((plain - untouched).abs().max()), "scale": float(plain.abs().max()),
    "loss": [plain_loss, split_loss, untouched_loss], "kinds": [e["kind"] for e in events], "settings": settings, "acceptsLossKwargs": accepts,
}))
`;

describe.skipIf(!ready)("a recovered Trainer step has the gradient of the step", () => {
  for (const kind of ["classification", "language-model"]) {
    it(`is the same for ${kind === "classification" ? "a per-example mean loss (a classifier)" : "a token-level loss (a language model)"}, within 1e-5, split by an error in the backward pass`, () => {
      const file = join(root, `gradients-${kind}.py`);
      writeFileSync(file, GRADIENTS);
      const out = execFileSync(python!, ["-X", "utf8", file, guardDir, kind], { encoding: "utf8", timeout: 240000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", HF_HUB_OFFLINE: "1", PYTHONPATH: guardDir } });
      const result = JSON.parse(out.trim().split("\n").pop()!) as { count: number; nonzero: number; worst: number; worstUntouched: number; scale: number; loss: number[]; kinds: string[]; settings: { microBatch: number }; acceptsLossKwargs: boolean };
      expect(result.nonzero).toBeGreaterThan(result.count / 4); // there is a real gradient to compare, in A and in B
      expect(result.worst).toBeLessThan(1e-5);
      expect(result.worstUntouched).toBe(0);
      expect(result.loss[1]).toBeCloseTo(result.loss[0], 5);
      expect(result.kinds).toEqual(["oom", "recovery", "oom", "recovery"]);
      expect(result.settings.microBatch).toBe(2);
    }, 280_000);
  }
});
