// Writes Hugging Face model bundles to disk for scripts/deploy-hub-bundle-smoke.mjs, which serves them from a plain static file server and opens them on a phone-sized
// screen in a real browser. Only runs when asked (DLWAY_HUB_FIXTURE=<directory>), because it writes files and asks Hugging Face about three models.
//
//   DLWAY_HUB_FIXTURE=.research-validation/hub-fixture npx vitest run __tests__/deploy/hubFixture.test.ts

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildHubBundle } from "@/lib/deploy/hub/bundle";
import { fetchHubFacts } from "@/lib/deploy/hub/facts";
import type { HubSource } from "@/lib/deploy/hub/source";
import { startingSource } from "@/lib/deploy/hub/start";
import type { HubTaskId } from "@/lib/deploy/hub/tasks";
import { buildHubTarget } from "@/lib/deploy/hub/targets";
import { fetchWeights, planWeights } from "@/lib/deploy/hub/weights";
import { hubRuntimeFromDisk } from "./helpers";

const target = process.env.DLWAY_HUB_FIXTURE;

describe.skipIf(!target)("Hugging Face bundle fixtures for the browser smoke", () => {
  it.each<[string, string, HubTaskId, boolean, Partial<HubSource>?]>([
    ["zero-shot", "Xenova/mobilebert-uncased-mnli", "zero-shot-classification", false],
    ["speech", "Xenova/whisper-tiny.en", "automatic-speech-recognition", false],
    ["zero-shot-copied", "Xenova/mobilebert-uncased-mnli", "zero-shot-classification", true],
    // Every other task a page can be made for, with one small model each, for scripts/deploy-hub-tasks-smoke.mjs.
    ["qa", "Xenova/distilbert-base-cased-distilled-squad", "question-answering", false],
    ["entities", "Xenova/bert-base-NER", "token-classification", false],
    ["detect", "Xenova/detr-resnet-50", "object-detection", false],
    ["translate", "Xenova/opus-mt-en-fr", "translation", false],
    ["chat", "HuggingFaceTB/SmolLM2-135M-Instruct", "text-generation", false],
    // The graphics chip, for scripts/deploy-hub-gpu-smoke.mjs: a conversation left to decide (which uses the chip), and 8-bit files asked to run on it, which they mostly cannot.
    ["chat-gpu", "HuggingFaceTB/SmolLM2-135M-Instruct", "text-generation", false, { device: "auto" }],
    ["zero-shot-gpu", "Xenova/mobilebert-uncased-mnli", "zero-shot-classification", false, { device: "webgpu" }],
    ["zero-shot-q8-gpu", "Xenova/mobilebert-uncased-mnli", "zero-shot-classification", false, { device: "webgpu", dtype: { cpu: "q8", gpu: "q8" } }],
  ])("writes %s: %s as %s, with its weights %s copied in", async (dir, modelId, task, copied, patch) => {
    const facts = await fetchHubFacts(modelId);
    expect(facts.runs.ok).toBe(true);
    const start = startingSource(modelId, task, facts);
    // A conversation is kept short so that the smoke does not wait for a long answer.
    const source: HubSource = { ...start, options: task === "text-generation" ? { ...start.options, max_new_tokens: 40 } : start.options, weights: copied ? "bundle" : "hub", device: "wasm", ...patch };
    let weights;
    if (copied) {
      const plan = planWeights(facts, source);
      if (!plan.ok) throw new Error(plan.reason);
      weights = await fetchWeights(plan, { modelId, revision: facts.revision! });
    }
    const bundle = await buildHubBundle({ source, name: dir, runtime: await hubRuntimeFromDisk(), facts, weights });
    const write = async (path: string, data: string | Uint8Array) => {
      const full = join(target!, dir, path);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, data);
    };
    for (const file of bundle.files) await write(`site/${file.path}`, file.bytes);
    await write("single.html", buildHubTarget("singleFile", bundle).files[0].bytes);
    await write("info.json", JSON.stringify({ modelId, task, copied, files: bundle.files.length, bytes: bundle.files.reduce((n, f) => n + f.bytes.length, 0) }, null, 2));
    expect(bundle.files.length).toBeGreaterThan(5);
  }, 300_000);
});
