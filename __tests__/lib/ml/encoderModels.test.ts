// A model that is a head on a pretrained encoder, everywhere it can turn up: Deployment reads its input through the encoder; the
// places that cannot run one say so and why; the page it exports runs the encoder first.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { tf } from "../../helpers/tfNodeWorker";
import { clearEncoderCaches, poolTokens, setEncoderRuntimeFactory, type EncoderRuntime, type RuntimeFactory } from "../../../lib/ml/encoders";
import { encodeForHead, runInference, type DeployedModelKind } from "../../../lib/ml/inferencePipeline";
import { validateDeployment } from "../../../lib/ml/deploymentValidation";
import { resolveModelHead } from "../../../lib/ml/modelHeads";
import { serializeModelArtifact, type ModelArtifactFile, type ModelEncoderRef } from "../../../lib/ml/modelArtifact";
import { buildTrainedStandaloneHtml } from "../../../lib/ml/standaloneExport";
import { planFineTune } from "../../../lib/fineTune/plan";
import type { ModelRegistryEntry } from "../../../lib/ml/modelRegistry";

const ENCODER: ModelEncoderRef = { kind: "text", modelId: "test/fake-encoder", dtype: "q8", pooling: "mean", normalize: true, dimension: 3 };

/** A head that says "good" for a vector that leans to the first number and "bad" for one that leans to the second. */
async function headArtifact(encoder: ModelEncoderRef = ENCODER): Promise<{ artifact: ModelArtifactFile; model: tf.LayersModel }> {
  const model = tf.sequential();
  model.add(tf.layers.dense({ units: 2, activation: "softmax", inputShape: [encoder.dimension] }));
  model.setWeights([tf.tensor2d([[4, -4], [-4, 4], [0, 0]]), tf.tensor1d([0, 0])]);
  const artifact = await serializeModelArtifact(model, { modelName: "review-head", kind: "model", modality: { input: encoder.kind, output: "classification" }, classNames: ["good", "bad"], encoder });
  return { artifact, model };
}

/** Embeds a text as [1, 0, 0] when it says "love" and [0, 1, 0] when it says "hate", and keeps what it was asked. */
function fakeRuntime(log: unknown[][] = [], dimension = 3): RuntimeFactory {
  return async () => {
    const runtime: EncoderRuntime = {
      async run(inputs) {
        log.push(inputs);
        const data = inputs.flatMap((input) => {
          const text = String(input);
          const v = [/love/.test(text) ? 1 : 0, /hate/.test(text) ? 1 : 0, 0];
          return Array.from({ length: dimension }, (_, i) => v[i] ?? 0);
        });
        return { data, dims: [inputs.length, dimension] };
      },
      probe: async () => "probe",
    };
    return runtime;
  };
}

afterEach(() => setEncoderRuntimeFactory(null));

describe("Deployment, a head on an encoder", () => {
  it("reads the input through the encoder, one input at a time, and answers with the head's classes", async () => {
    const calls: unknown[][] = [];
    setEncoderRuntimeFactory(fakeRuntime(calls));
    const { artifact, model } = await headArtifact();
    const deployed: DeployedModelKind = { kind: "dlway-tfjs", artifact, model };

    const result = await runInference(deployed, { type: "text", text: "I love this" });
    expect(calls.slice(1)).toEqual([["I love this"]]); // call 0 is the probe
    expect(result.display).toMatchObject({ kind: "classification" });
    const labelOf = (answer: Awaited<ReturnType<typeof runInference>>) => (answer.display as { classification: { label: string }[] }).classification[0].label;
    expect(labelOf(result)).toBe("good");
    expect(labelOf(await runInference(deployed, { type: "text", text: "I hate this" }))).toBe("bad");
  });

  it("says what the model reads when it is given the wrong kind of input", async () => {
    setEncoderRuntimeFactory(fakeRuntime());
    const { artifact, model } = await headArtifact();
    await expect(runInference({ kind: "dlway-tfjs", artifact, model }, { type: "image", file: new File(["x"], "a.png") })).rejects.toThrow("reads text through test/fake-encoder; it was given image input");
    const imageRef: ModelEncoderRef = { ...ENCODER, kind: "image", pooling: "cls" };
    await expect(encodeForHead(imageRef, { type: "text", text: "hi" })).rejects.toThrow("reads a picture through");
  });

  it("refuses an encoder whose vectors have changed size since the model was trained", async () => {
    setEncoderRuntimeFactory(fakeRuntime([], 5));
    await expect(encodeForHead(ENCODER, { type: "text", text: "hi" })).rejects.toThrow("now answers with 5 numbers, and this model was trained on 3");
  });

  it("is validated as a pair: the encoder is run, and a failure to load it fails the check", async () => {
    const calls: unknown[][] = [];
    setEncoderRuntimeFactory(fakeRuntime(calls));
    const { artifact, model } = await headArtifact();
    const ok = await validateDeployment({ kind: "dlway-tfjs", artifact, model });
    expect(ok.ok).toBe(true);
    expect(calls.slice(1)).toEqual([["test"]]);

    clearEncoderCaches();
    setEncoderRuntimeFactory(async () => {
      throw new Error("Failed to fetch");
    });
    const failed = await validateDeployment({ kind: "dlway-tfjs", artifact, model });
    expect(failed).toMatchObject({ ok: false });
    expect(failed.message).toContain("Failed to fetch");
  });
});

describe("the places that cannot run an encoder model say so", () => {
  it("Evaluate, Batch predict and Explain refuse it, naming the encoder and pointing to Deployment", async () => {
    const { artifact } = await headArtifact();
    const resolved = resolveModelHead({ artifact, metadata: {}, modelName: "review-head" });
    expect(resolved.ok).toBe(false);
    expect(resolved.ok === false && resolved.message).toContain("head on the encoder test/fake-encoder");
    expect(resolved.ok === false && resolved.message).toContain("Use it in Deployment");
  });

  it("Fine-Tune does not continue it, and says how to tune a head again", async () => {
    const { artifact } = await headArtifact();
    const entry: ModelRegistryEntry = { name: "review-head", path: "browser:m1", kind: "model", modality: artifact.modality, framework: "tfjs", savedAt: artifact.savedAt, sizeBytes: 1, storage: "browser", assetId: "m1", encoder: ENCODER };
    const plan = planFineTune({ base: { source: "project", entry, artifact }, dataset: null });
    expect(plan.method).toBe("unsupported");
    expect(plan.ready).toBe(false);
    expect(plan.reason).toContain("head on the encoder test/fake-encoder");
    expect(plan.reason).toContain("choose the encoder under Hugging Face Hub");
    // Known from the registry alone, before the file is read.
    expect(planFineTune({ base: { source: "project", entry, artifact: null }, dataset: null }).method).toBe("unsupported");
  });
});

describe("the registry records the encoder", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("lists a browser model with its encoder, from the artifact, whoever registered it", async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const projectStore = await import("../../../lib/project-store");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const browserModels = await import("../../../lib/ml/browserModels");
    const { artifact } = await headArtifact();
    const registered = await browserModels.registerBrowserModel("proj-1", artifact);
    expect(registered!.asset.metadata.encoder).toEqual(ENCODER);
    expect(browserModels.listBrowserModels("proj-1")[0].encoder).toEqual(ENCODER);

    const plain = await browserModels.registerBrowserModel("proj-1", { ...artifact, modelName: "plain", encoder: undefined });
    expect(plain!.asset.metadata.encoder).toBeUndefined();
    expect(browserModels.listBrowserModels("proj-1").find((m) => m.name === "plain")!.encoder).toBeUndefined();
    projectStore.setActiveProjectId(null);
  });
});

describe("the standalone page", () => {
  it("runs the encoder first, and says so, for a model that names one", async () => {
    const { artifact } = await headArtifact();
    const html = buildTrainedStandaloneHtml(artifact);
    expect(html).toContain('import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.2.0")');
    expect(html).toContain("if (ENCODER) return await embedInput();");
    expect(html).toContain("(read by test/fake-encoder, then classified here)");
    expect(html).toContain("The first run also downloads the encoder");
    expect(() => new Function(html.split("<script>")[1].split("</script>")[0].replace(/^const ARTIFACT[^\n]*\n/, ""))).not.toThrow();
  });

  it("leaves a page for a model with no encoder as it was", async () => {
    const { artifact } = await headArtifact();
    const html = buildTrainedStandaloneHtml({ ...artifact, encoder: undefined });
    expect(html).not.toContain("transformers");
    expect(html).not.toContain("embedInput");
  });

  it("pools tokens the way the library does: the page's copy and lib/ml/encoders.ts agree", async () => {
    const { artifact } = await headArtifact();
    const lines = buildTrainedStandaloneHtml(artifact).split("\n");
    const start = lines.findIndex((line) => line.startsWith("function poolTokens("));
    const end = lines.findIndex((line, i) => i > start && line === "}");
    const page = new Function(`${lines.slice(start, end + 1).join("\n")}\nreturn poolTokens;`)() as (data: ArrayLike<number>, dims: number[], pooling: string, normalize: boolean) => Float32Array;

    // Three inputs of four tokens of three numbers, then the same as already-pooled vectors.
    const tokens = Array.from({ length: 3 * 4 * 3 }, (_, i) => Math.sin(i * 1.7) * 5);
    for (const [data, dims] of [[tokens, [3, 4, 3]], [tokens.slice(0, 9), [3, 3]]] as const) {
      for (const pooling of ["cls", "mean"] as const) {
        for (const normalize of [false, true]) {
          const expected = poolTokens(data, dims, pooling, normalize).data;
          const got = page(data, [...dims], pooling, normalize);
          expect(Array.from(got)).toEqual(Array.from(expected));
        }
      }
    }
  });
});

describe("the package step's smoke check", () => {
  it("checks a head with an all-zero vector of the encoder's size, and a text model with no encoder not at all", async () => {
    const { smokeInput } = await import("../../../lib/ml/packageSmokeCheck");
    const { artifact } = await headArtifact();
    expect(smokeInput(artifact)).toEqual([0, 0, 0]);
    expect(smokeInput({ ...artifact, encoder: undefined })).toBeNull();
  });
});
