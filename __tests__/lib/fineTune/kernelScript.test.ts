// The script a LoRA run on a kernel runs: the ordinary fine-tune script with a few additions, which DLWAY depends on. What it writes, when it stops,
// where it keeps its checkpoints and its adapter. Compiled by a real Python, and for the ordinary script, shown not to have changed.

import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { generateHFFineTuneScript, type HFFineTuneOptions } from "../../../components/studio/builder/hfFineTuneCodeGenerator";
import { hubGraphFromSettings, hubScriptFromGraph, type HubData } from "../../../components/studio/builder/hubGraph";
import { preflightWarnings } from "../../../lib/fineTune/kernel/preflight";
import type { KernelPreflight } from "../../../lib/fineTune/kernel/api";

const base: HFFineTuneOptions = { epochs: 3, batchSize: 8, learningRate: 0.0002, loraR: 8, loraAlpha: 16, loraDropout: 0.05, datasetFileName: "dataset.csv", textColumn: "review", labelColumn: "sentiment", classNames: ["bad", "good"], outputDir: "output", modelType: "bert", maxLength: 64 };
const classify = { modelId: "google/bert_uncased_L-2_H-128_A-2", task: "text-classification" } as never;
const generate = { modelId: "sshleifer/tiny-gpt2", task: "text-generation" } as never;

function compiles(script: string): { ok: boolean; error: string } {
  const result = spawnSync(process.env.DLWAY_PYTHON ?? "python", ["-c", "import ast, sys; ast.parse(sys.stdin.read())"], { input: script, encoding: "utf8" });
  return { ok: result.status === 0, error: `${result.stderr ?? ""}${result.error?.message ?? ""}` };
}

describe("the kernel script", () => {
  it("is valid Python, for a classifier and for a language model", () => {
    for (const [selection, options] of [[classify, { ...base, kernel: true }], [generate, { ...base, labelColumn: undefined, classNames: undefined, modelType: "gpt2", kernel: true }]] as const) {
      const script = generateHFFineTuneScript(selection, options);
      expect(compiles(script), compiles(script).error).toMatchObject({ ok: true });
    }
  });

  it("reports to a file, stops when asked, and keeps its checkpoints apart from the adapter", () => {
    const script = generateHFFineTuneScript(classify, { ...base, kernel: true });
    expect(script).toContain('METRICS_FILE = "metrics.jsonl"');
    expect(script).toContain('STOP_FILE = "STOP"');
    expect(script).toContain("control.should_training_stop = True");
    expect(script).toContain("output_dir=CHECKPOINT_DIR");
    expect(script).toContain("trainer.save_model(OUTPUT_DIR)");
    expect(script).toContain("shutil.rmtree(CHECKPOINT_DIR");
    // What the app reads: each kind of line it knows.
    for (const kind of ["stage", "rows", "baseline", "step", "epoch", "result", "saved", "error", "done"]) expect(script).toContain(`"${kind}"`);
    // An evaluation made after training must not be taken for another epoch.
    expect(script).toContain("dlway_callback.reporting = False");
    // A short run still reports its loss each epoch: about four logs an epoch.
    expect(script).toContain("logging_steps=max(1, min(10, len(train_ds) // 32))");
    // The pickle of the settings is not part of the adapter.
    expect(script).toContain("training_args.bin");
    expect(script).toContain("os.remove");
  });

  it("measures what always answering the most common class scores, for a classifier, and the model's own loss, for a language model", () => {
    expect(generateHFFineTuneScript(classify, { ...base, kernel: true })).toContain('dlway_note("baseline", accuracy=');
    const lm = generateHFFineTuneScript(generate, { ...base, labelColumn: undefined, classNames: undefined, modelType: "gpt2", kernel: true });
    expect(lm).toContain('dlway_note("baseline", loss=float(before["eval_loss"]))');
    expect(lm).not.toContain("majority");
  });

  it("writes a README that names the base model and the classes, as a Python string a hostile name cannot break", () => {
    const script = generateHFFineTuneScript({ modelId: 'evil/"model\\n', task: "text-classification" } as never, { ...base, kernel: true });
    expect(compiles(script), compiles(script).error).toMatchObject({ ok: true });
    expect(script).toContain('.replace("__CLASSES__", json.dumps(label_names))');
  });

  it("leaves the ordinary script exactly as it was: nothing of the kernel mode is in it", () => {
    const script = generateHFFineTuneScript(classify, base);
    for (const word of ["dlway_note", "DlwayCallback", "METRICS_FILE", "STOP_FILE", "CHECKPOINT_DIR", "callbacks=", "ADAPTER_README"]) expect(script).not.toContain(word);
    expect(script).toContain("output_dir=OUTPUT_DIR");
    expect(script).toContain("logging_steps=10");
    expect(script).toContain('print(f"Saved the fine-tuned adapter to {OUTPUT_DIR}")');
  });

  it("is what the graph writes when a run is for a kernel, with the adapter in `output`", () => {
    const headers = ["review", "sentiment"];
    const records = Array.from({ length: 40 }, (_, i) => ({ review: `text ${i}`, sentiment: i % 2 ? "good" : "bad" }));
    const dataset: HubData = { name: "reviews", headers, records, rows: records.map((record) => headers.map((header) => record[header as keyof typeof record])) } as HubData;
    const graph = hubGraphFromSettings({ modelId: "google/bert_uncased_L-2_H-128_A-2", task: "text-classification", textColumn: "review", labelColumn: "sentiment", learningRate: 0.0002, loraR: 8, loraAlpha: 16, loraDropout: 0.05 });
    const ordinary = hubScriptFromGraph(graph, { epochs: 3, batchSize: 8, outputDir: "my-adapter" }, dataset, { modelType: "bert" });
    const forKernel = hubScriptFromGraph(graph, { epochs: 3, batchSize: 8, outputDir: "my-adapter", kernel: true }, dataset, { modelType: "bert" });
    expect(ordinary.ok && forKernel.ok).toBe(true);
    if (!ordinary.ok || !forKernel.ok) return;
    expect(ordinary.bundle.script).toContain('OUTPUT_DIR = "my-adapter"');
    expect(ordinary.bundle.script).not.toContain("dlway_note");
    expect(forKernel.bundle.script).toContain('OUTPUT_DIR = "output"');
    expect(forKernel.bundle.script).toContain("dlway_note");
    expect(forKernel.bundle.datasetCsv).toBe(ordinary.bundle.datasetCsv);
  });
});

describe("what a look at the kernel warns about", () => {
  const info = (extra: Partial<KernelPreflight> = {}): KernelPreflight => ({ python: "3.11.2", platform: "Linux", cwd: "/kaggle/working", packages: { torch: "2.4.0+cu121", transformers: "4.44.0", peft: null, datasets: "2.20.0", accelerate: "0.33.0" }, gpu: "Tesla P100", gpuMemoryGB: 16, freeDiskGB: 50, internet: true, ...extra });

  it("says nothing about a kernel that is ready", () => {
    expect(preflightWarnings(info())).toEqual([]);
  });

  it("says there is no GPU, no way to the Hub, and little disk", () => {
    const all = preflightWarnings(info({ gpu: null, gpuMemoryGB: null, internet: false, freeDiskGB: 1.2 }));
    expect(all).toHaveLength(3);
    expect(all[0]).toContain("no GPU");
    expect(all.join(" ")).toContain("huggingface.co");
    expect(all.join(" ")).toContain("1.2 GB");
  });

  it("says when a GPU is there and PyTorch cannot use it", () => {
    const [warning] = preflightWarnings(info({ packages: { torch: "2.14.1+cpu", transformers: null, peft: null, datasets: null, accelerate: null } }));
    expect(warning).toContain("CPU-only build");
    expect(warning).toContain("Tesla P100");
    expect(preflightWarnings(info({ gpu: null, packages: { torch: "2.14.1+cpu", transformers: null, peft: null, datasets: null, accelerate: null } }))).toHaveLength(1); // only "no GPU"
  });
});
