// ml.exportFineTuneScript through the real adapter with a fake DuckDB engine that returns a preset
// table: the exported files are stored by content hash and come back byte for byte.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { ExportFineTuneScriptAdapterConfig } from "../../../lib/pipelines/adapters/exportFineTuneScriptAdapter";
import { toCsvText } from "../../../lib/ml/csvText";

type Cell = string | number | null;

/** Returns `table` for every query, whatever the SQL(?:, |: |\. | - )the adapter only needs its rows. */
function tableEngine(headers: string[], rows: Cell[][]): EngineHandle {
  return {
    query: async (): Promise<EngineQueryResult> => ({ columns: headers.map((n) => ({ name: n, type: "Utf8" })), rowCount: rows.length, rows }),
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async () => {},
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const bundles = await import("../../../lib/ml/exportBundles");
  const { exportFineTuneScriptAdapter } = await import("../../../lib/pipelines/adapters/exportFineTuneScriptAdapter");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, bundles, exportFineTuneScriptAdapter };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addDataset(env: Env): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name: "reviews", kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File(["text,label\nx,y"], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 2, columnCount: 2 },
  });
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

const base: ExportFineTuneScriptAdapterConfig = {
  projectId: "proj-1", hfModelId: "distilbert-base-uncased", task: "text-classification", textColumn: "review", labelColumn: "sentiment",
  epochs: 3, batchSize: 8, learningRate: 0.0002, loraR: 8, loraAlpha: 16, loraDropout: 0.05,
};

function ctxFor(config: ExportFineTuneScriptAdapterConfig, inputs: Record<string, ArtifactReference>, engine: EngineHandle): ExecuteContext<ExportFineTuneScriptAdapterConfig> {
  return { projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config, inputs, runtimeServices: { engine } };
}

const reviews: Cell[][] = [
  ["Great, really great", "positive", 1],
  ['He said "meh"\nand left', "negative", 2],
  ["Loved it", "positive", 3],
  ["Terrible", "negative", 4],
];
const headers = ["review", "sentiment", "id"];

describe("ml.exportFineTuneScript", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("exports the script, requirements, dataset and README as an export bundle", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const result = await env.exportFineTuneScriptAdapter.execute(ctxFor(base, { data }, tableEngine(headers, reviews)));
    expect(result.ok).toBe(true);
    expect(result.outputs.files.kind).toBe("FileSet");

    const asset = env.projectStore.getAsset(result.outputs.files.assetId!, "proj-1")!;
    expect(asset.type).toBe("exportBundle");
    expect(asset.metadata.category).toBe("export");
    expect(asset.metadata.note).toContain("does not run this script");
    expect(asset.inputs).toContain(data.versionId);

    const bundle = env.bundles.describeBundle(asset)!;
    expect(bundle.files.map((f) => f.name)).toEqual(["finetune.py", "requirements.txt", "dataset.csv", "README.md"]);

    const read = async (name: string) => (await (await env.bundles.readBundleFile("proj-1", bundle.files.find((f) => f.name === name)!))!.text());
    const script = await read("finetune.py");
    expect(script).toContain('MODEL_ID = "distilbert-base-uncased"');
    expect(script).toContain("AutoModelForSequenceClassification");
    expect(script).toContain('TEXT_COLUMN = "review"');
    expect(script).toContain('LABEL_COLUMN = "sentiment"');
    expect(script).toContain('CLASS_NAMES = ["negative","positive"]');
    expect(script).toContain("num_train_epochs=3");
    expect(await read("requirements.txt")).toContain("peft");
    expect(await read("README.md")).toContain("pip install -r requirements.txt");
  });

  it("writes a CSV that keeps commas, quotes and line breaks intact, with only the text and label columns", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const result = await env.exportFineTuneScriptAdapter.execute(ctxFor(base, { data }, tableEngine(headers, reviews)));
    const bundle = env.bundles.describeBundle(env.projectStore.getAsset(result.outputs.files.assetId!, "proj-1")!)!;
    const csv = await (await env.bundles.readBundleFile("proj-1", bundle.files.find((f) => f.name === "dataset.csv")!))!.text();
    expect(csv).toBe('review,sentiment\n"Great, really great",positive\n"He said ""meh""\nand left",negative\nLoved it,positive\nTerrible,negative\n');
    expect(csv.split("\n")[0]).toBe("review,sentiment"); // the id column is not exported
  });

  it("leaves out rows with no text or no label and says how many", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const logs: string[] = [];
    const rows: Cell[][] = [...reviews, [null, "positive", 5], ["No label", "", 6]];
    const result = await env.exportFineTuneScriptAdapter.execute({ ...ctxFor(base, { data }, tableEngine(headers, rows)), onLog: (_l, m) => void logs.push(m) });
    expect(result.ok).toBe(true);
    const asset = env.projectStore.getAsset(result.outputs.files.assetId!, "proj-1")!;
    expect(asset.metadata.rows).toBe(4);
    expect(asset.metadata.droppedRows).toBe(2);
    expect(logs.some((m) => m.includes("2 row(s)"))).toBe(true);
  });

  it("exports a text-generation script with only the text column and no label", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const result = await env.exportFineTuneScriptAdapter.execute(ctxFor({ ...base, task: "text-generation", labelColumn: undefined, hfModelId: "org/gpt-small" }, { data }, tableEngine(headers, reviews)));
    expect(result.ok).toBe(true);
    const bundle = env.bundles.describeBundle(env.projectStore.getAsset(result.outputs.files.assetId!, "proj-1")!)!;
    const script = await (await env.bundles.readBundleFile("proj-1", bundle.files[0]))!.text();
    expect(script).toContain("AutoModelForCausalLM");
    const csv = await (await env.bundles.readBundleFile("proj-1", bundle.files[2]))!.text();
    expect(csv.split("\n")[0]).toBe("review");
  });

  it("packs every file into one zip", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const result = await env.exportFineTuneScriptAdapter.execute(ctxFor(base, { data }, tableEngine(headers, reviews)));
    const bundle = env.bundles.describeBundle(env.projectStore.getAsset(result.outputs.files.assetId!, "proj-1")!)!;
    const zip = await env.bundles.buildBundleZip("proj-1", bundle);
    const { unzipSync } = await import("fflate");
    expect(Object.keys(unzipSync(new Uint8Array(await zip!.arrayBuffer()))).sort()).toEqual(["README.md", "dataset.csv", "finetune.py", "requirements.txt"]);
  });

  it("fails clearly on missing columns, a single class, or no usable rows", async () => {
    const env = await freshEnv();
    const data = await addDataset(env);
    const run = (config: ExportFineTuneScriptAdapterConfig, rows: Cell[][] = reviews) => env.exportFineTuneScriptAdapter.execute(ctxFor(config, { data }, tableEngine(headers, rows)));
    expect((await run({ ...base, textColumn: "nope" })).reason).toContain('no "nope" column');
    expect((await run({ ...base, labelColumn: "nope" })).reason).toContain('no "nope" column');
    expect((await run(base, [["a", "positive", 1], ["b", "positive", 2]])).reason).toContain("1 distinct value");
    expect((await run(base, [[null, null, 1]])).reason).toContain("nothing to fine-tune on");
    expect((await run({ ...base, labelColumn: undefined })).reason).toContain("pick the label column");
  });

  it("validates its settings", async () => {
    const env = await freshEnv();
    const v = (patch: Partial<ExportFineTuneScriptAdapterConfig>) => env.exportFineTuneScriptAdapter.validate({ ...base, ...patch });
    expect((await v({})).ok).toBe(true);
    expect((await v({ hfModelId: "bad model id!" })).ok).toBe(false);
    expect((await v({ hfModelId: "org/model.v2" })).ok).toBe(true);
    expect((await v({ textColumn: "" })).ok).toBe(false);
    expect((await v({ labelColumn: undefined })).ok).toBe(false);
    expect((await v({ task: "text-generation", labelColumn: undefined })).ok).toBe(true);
    expect((await v({ loraDropout: 0.95 })).ok).toBe(false);
    expect((await v({ epochs: 0 })).ok).toBe(false);
  });
});

describe("toCsvText", () => {
  it("quotes only what needs it and writes null as empty", () => {
    expect(toCsvText(["a", "b,c"], [[1, null], ['say "hi"', "plain"], ["line\nbreak", undefined]])).toBe('a,"b,c"\n1,\n"say ""hi""",plain\n"line\nbreak",\n');
  });
});
