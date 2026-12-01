// Explaining a head on a picture encoder, by region (lib/ml/explain/regions.ts and pictureHead.ts). The pure part is checked with a scorer written for the test; the
// whole path is checked with a real saved head, a real TF.js model in the stand-in worker, and a stand-in encoder and stand-in covering whose answers can be worked
// out by hand. What covers a cell of a real picture is a canvas, which needs a browser: scripts/explain-regions-ui-smoke.mjs drives that part.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { denseNetwork, tfNodeWorkerFactory } from "../../helpers/tfNodeWorker";
import { serializeModelArtifact, type ModelEncoderRef } from "../../../lib/ml/modelArtifact";
import type { RuntimeFactory } from "../../../lib/ml/encoders";
import { DEFAULT_GRID, explainRegions, GRID_SIZES, gridCells, PATCH, patchBox, patches, readingCount, regionName, strongestRegions, type Reading } from "../../../lib/ml/explain/regions";

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

describe("the grid and the patch", () => {
  it("lists every cell row by row", () => {
    expect(gridCells(2)).toEqual([{ row: 0, col: 0 }, { row: 0, col: 1 }, { row: 1, col: 0 }, { row: 1, col: 1 }]);
    expect(gridCells(6)).toHaveLength(36);
  });

  it("slides a patch of two cells over the grid one cell at a time, and reads the picture once more as it is", () => {
    expect(PATCH).toBe(2);
    expect(patches(2)).toEqual([{ row: 0, col: 0 }]);
    expect(patches(4)).toHaveLength(9);
    expect(patches(6)).toHaveLength(25);
    expect(patches(8)).toHaveLength(49);
    expect(patches(4)[1]).toEqual({ row: 0, col: 1 });
    expect(patches(4)[3]).toEqual({ row: 1, col: 0 });
    expect(GRID_SIZES.map(readingCount)).toEqual([10, 26, 50]);
  });

  it("puts every patch inside the picture: the last one ends exactly at its edge", () => {
    for (const grid of GRID_SIZES) {
      const last = patchBox(patches(grid).at(-1)!, grid);
      expect(last.left + last.width).toBeCloseTo(1, 12);
      expect(last.top + last.height).toBeCloseTo(1, 12);
      expect(patchBox({ row: 0, col: 0 }, grid)).toEqual({ left: 0, top: 0, width: 2 / grid, height: 2 / grid });
    }
  });

  it("names a cell where a person can find it", () => {
    expect(regionName({ row: 0, col: 0 }, 6)).toBe("top left");
    expect(regionName({ row: 0, col: 5 }, 6)).toBe("top right");
    expect(regionName({ row: 5, col: 2 }, 6)).toBe("bottom"); // the middle of the bottom edge
    expect(regionName({ row: 2, col: 2 }, 6)).toBe("centre");
    expect(regionName({ row: 3, col: 0 }, 6)).toBe("left"); // the middle of the left edge
    expect(regionName({ row: 1, col: 3 }, 4)).toBe("right");
    expect(regionName({ row: 1, col: 1 }, 4)).toBe("centre");
  });
});

describe("occlusion", () => {
  // A scorer that is a two-class head on a picture: the chance of "cat" is the base chance, less 0.4 when the patch covers the ear's cell (1, 2), plus 0.1 when it covers the cell
  // with the distracting mark (3, 0). The two are far enough apart that no patch covers both.
  const classNames = ["dog", "cat"];
  const EAR = { row: 1, col: 2 };
  const MARK = { row: 3, col: 0 };
  const covers = (reading: Reading, cell: { row: number; col: number }) => !!reading && cell.row >= reading.row && cell.row < reading.row + PATCH && cell.col >= reading.col && cell.col < reading.col + PATCH;
  const score = async (readings: Reading[]) => readings.map((reading) => [Math.min(0.99, 0.55 + (covers(reading, EAR) ? -0.4 : 0) + (covers(reading, MARK) ? 0.1 : 0))]);
  const at = (result: { cells: { row: number; col: number; effect: number }[] }, row: number, col: number) => result.cells.find((cell) => cell.row === row && cell.col === col)!.effect;

  it("gives each cell the average change in the chance of the class over the patches that covered it", async () => {
    const result = await explainRegions({ classNames, grid: 4, score });
    expect(result.predicted).toBe("cat");
    expect(result.positiveClass).toBe("cat");
    expect(result.prediction).toBeCloseTo(0.55, 10);
    expect(result.cells).toHaveLength(16);
    expect(at(result, EAR.row, EAR.col)).toBeCloseTo(0.4, 10); // every patch over the ear lowered the chance: the ear pushed toward cat
    expect(at(result, MARK.row, MARK.col)).toBeCloseTo(-0.1, 10); // the one patch over the mark raised it: the mark pushed against
    expect(at(result, 3, 3)).toBeCloseTo(0, 10);
    expect(at(result, 0, 0)).toBeCloseTo(0, 10);
    // A cell beside the ear was covered by four patches, two of which also covered the ear: half the ear's effect.
    expect(at(result, 1, 1)).toBeCloseTo(0.2, 10);
    // The ear is among the strongest regions (a cell on the edge shares its ear's patches, so it can tie), and the mark is the one that pushed against.
    expect(strongestRegions(result, 3).map((cell) => [cell.row, cell.col])).toContainEqual([1, 2]);
    expect(Math.min(...result.cells.map((cell) => cell.effect))).toBeCloseTo(-0.1, 10);
  });

  it("reads the picture once: the untouched one first, then each position of the patch", async () => {
    const calls: Reading[][] = [];
    await explainRegions({ classNames, score: async (readings) => (calls.push(readings), score(readings)) });
    expect(calls).toHaveLength(1);
    expect(DEFAULT_GRID).toBe(6);
    expect(calls[0]).toHaveLength(readingCount(6));
    expect(calls[0][0]).toBeNull();
    expect(calls[0][1]).toEqual({ row: 0, col: 0 });
    expect(calls[0].at(-1)).toEqual({ row: 4, col: 4 });
  });

  it("explains the class asked for, and the other class's effects are the opposite", async () => {
    const forCat = await explainRegions({ classNames, grid: 4, score });
    const forDog = await explainRegions({ classNames, grid: 4, score, positiveClass: "dog" });
    expect(forDog.positiveClass).toBe("dog");
    expect(forDog.prediction).toBeCloseTo(1 - forCat.prediction, 10);
    forCat.cells.forEach((cell, index) => expect(forDog.cells[index].effect).toBeCloseTo(-cell.effect, 10));
  });

  it("explains a head with one output per class the same way", async () => {
    const softmax = async (readings: Reading[]) => (await score(readings)).map(([p]) => [1 - p, p]);
    const a = await explainRegions({ classNames, grid: 4, score });
    const b = await explainRegions({ classNames, grid: 4, score: softmax });
    b.cells.forEach((cell, index) => expect(cell.effect).toBeCloseTo(a.cells[index].effect, 10));
  });

  it("refuses what it cannot explain, with the reason", async () => {
    await expect(explainRegions({ classNames, grid: 5, score })).rejects.toThrow("not offered");
    await expect(explainRegions({ classNames, grid: 4, score, positiveClass: "bird" })).rejects.toThrow('no class "bird"');
    await expect(explainRegions({ classNames, grid: 4, score: async () => [[0.5]] })).rejects.toThrow("answered 1 time(s) for 10");
    await expect(explainRegions({ classNames: ["a", "b", "c"], grid: 4, score })).rejects.toThrow("records 3 classes");
    const stopped = new AbortController();
    stopped.abort();
    await expect(explainRegions({ classNames, grid: 4, score, signal: stopped.signal })).rejects.toThrow("Cancelled");
  });
});

// ── The whole path: a saved head, its encoder, the head's own network ───────────────────────────

const ENCODER: ModelEncoderRef = { kind: "image", modelId: "test/ear-finder", dtype: "q8", pooling: "cls", normalize: false, dimension: 3 };

/** What stands for a picture's file: a blob saying what is in it, and which patch is covered ("cat" untouched, "cat:0,1" with the patch whose top left cell is row 0, column 1 covered). */
const versionOf = (tag: string, reading: Reading): Blob => new Blob([reading ? `${tag}:${reading.row},${reading.col}` : tag]);

/** An encoder for those: [how much cat shows, how much dog shows, 0]. A cat with its ear (cell 1, 2) under the covered patch shows only a fifth of its catness. */
const earFinder: RuntimeFactory = async () => ({
  async run(inputs) {
    const rows = inputs as string[];
    const data = rows.flatMap((tag) => {
      const [kind, cell] = tag.split(":");
      const [row, col] = (cell ?? "").split(",").map(Number);
      const earCovered = cell !== undefined && row <= 1 && row + 1 >= 1 && col <= 2 && col + 1 >= 2; // a patch two cells wide covers the ear's cell (1, 2)
      const shows = kind === "cat" && earCovered ? 0.2 : 1;
      return kind === "cat" ? [shows, 0, 0] : [0, shows, 0];
    });
    return { data, dims: [rows.length, 3] };
  },
  async probe() {
    return "cat";
  },
  prepare: async (input) => (typeof input === "string" ? input : (input as Blob).text()),
});

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  const browserModels = await import("../../../lib/ml/browserModels");
  const pictureHead = await import("../../../lib/ml/explain/pictureHead");
  const run = await import("../../../lib/ml/explain/run");
  return { projectStore, browserModels, pictureHead, run };
}

type Env = Awaited<ReturnType<typeof freshEnv>>;

describe("a project's head on a picture encoder", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  // Two outputs, "dog" then "cat": the chance of "cat" is a sigmoid of 2 × (cat − dog).
  const build = () => denseNetwork(3, [{ kernel: [[-1, 1], [1, -1], [0, 0]], bias: [0, 0], activation: "softmax" }]);

  async function register(env: Env, encoder: ModelEncoderRef = ENCODER, extra: Record<string, unknown> = {}) {
    const artifact = await serializeModelArtifact(build(), { modelName: "animal-head", kind: "model", modality: { input: encoder.kind, output: "classification" }, classNames: ["dog", "cat"], encoder });
    const registered = await env.browserModels.registerBrowserModel("proj-1", artifact);
    if (Object.keys(extra).length > 0) env.projectStore.upsertAsset({ ...registered!.asset, metadata: { ...registered!.asset.metadata, ...extra } }, "proj-1");
    return registered!.asset;
  }

  const cover = async (picture: Blob, _grid: number, readings: readonly Reading[]) => {
    const tag = await picture.text();
    return readings.map((reading) => versionOf(tag, reading));
  };

  it("covers each region, reads every version through the encoder, and scores it with the head's own network", async () => {
    const e = await freshEnv();
    const asset = await register(e);
    const stages: string[] = [];
    const result = await e.pictureHead.explainPictureOfModel({
      projectId: "proj-1",
      modelAssetId: asset.id,
      picture: new Blob(["cat"]),
      grid: 4,
      workerFactory: tfNodeWorkerFactory(build),
      runtimeFactory: earFinder,
      occlude: cover,
      onStatus: (message) => stages.push(message),
    });
    expect(result.predicted).toBe("cat");
    expect(result.prediction).toBeCloseTo(sigmoid(2), 4);
    expect(result.cells).toHaveLength(16);
    const ear = result.cells.find((cell) => cell.row === 1 && cell.col === 2)!;
    expect(ear.effect).toBeCloseTo(sigmoid(2) - sigmoid(0.4), 4);
    // Every patch over the ear covered the ear, so the ear's cell has the whole effect; a cell beside it shares half its patches with the ear; a cell no such patch reached has none.
    const at = (row: number, col: number) => result.cells.find((cell) => cell.row === row && cell.col === col)!.effect;
    expect(at(1, 1)).toBeCloseTo((sigmoid(2) - sigmoid(0.4)) / 2, 4);
    for (const col of [0, 1, 2, 3]) expect(at(3, col)).toBeCloseTo(0, 4);
    expect(at(0, 0)).toBeCloseTo(0, 4);
    expect(strongestRegions(result, 3).map((cell) => [cell.row, cell.col])).toContainEqual([1, 2]);
    expect(stages).toContain("Covering parts of the picture…");
    expect(stages).toContain("Asking the head…");
    e.projectStore.setActiveProjectId(null);
  });

  it("explains the other class when asked: the ear pushed against dog", async () => {
    const e = await freshEnv();
    const asset = await register(e);
    const result = await e.pictureHead.explainPictureOfModel({ projectId: "proj-1", modelAssetId: asset.id, picture: new Blob(["cat"]), grid: 4, positiveClass: "dog", workerFactory: tfNodeWorkerFactory(build), runtimeFactory: earFinder, occlude: cover });
    expect(result.positiveClass).toBe("dog");
    expect(result.predicted).toBe("cat");
    expect(result.cells.find((cell) => cell.row === 1 && cell.col === 2)!.effect).toBeCloseTo(-(sigmoid(2) - sigmoid(0.4)), 4);
    e.projectStore.setActiveProjectId(null);
  });

  it("is told apart from other models: the model list offers it, and a text head is not one", async () => {
    const e = await freshEnv();
    const asset = await register(e, ENCODER, { targetColumn: "label", inputColumn: "media_ref" });
    expect(e.pictureHead.pictureEncoderOf(asset)).toEqual(ENCODER);
    expect(e.pictureHead.pictureEncoderOf({ metadata: {} })).toBeNull();
    expect(e.pictureHead.pictureEncoderOf({ metadata: { encoder: { ...ENCODER, kind: "text" } } })).toBeNull();
    const listed = e.run.listExplainableModels("proj-1").find((m) => m.id === asset.id);
    expect(listed?.kind).toBe("picture-head");
    expect(e.pictureHead.describePictureHead("proj-1", asset.id)).toMatchObject({ name: "animal-head", classNames: ["dog", "cat"], encoder: ENCODER, inputColumn: "media_ref", targetColumn: "label" });
    e.projectStore.setActiveProjectId(null);
  });

  it("says why it cannot explain a text head, and what the other screen does for one", async () => {
    const e = await freshEnv();
    const asset = await register(e, { ...ENCODER, kind: "text" });
    await expect(e.pictureHead.explainPictureOfModel({ projectId: "proj-1", modelAssetId: asset.id, picture: new Blob(["cat"]), workerFactory: tfNodeWorkerFactory(build), runtimeFactory: earFinder, occlude: cover })).rejects.toThrow("not a head on a picture encoder");
    expect(() => e.pictureHead.describePictureHead("proj-1", asset.id)).toThrow("not a head on a picture encoder");
    expect(e.run.listExplainableModels("proj-1").find((m) => m.id === asset.id)?.kind).toBe("text-head");
    e.projectStore.setActiveProjectId(null);
  });

  it("stops when asked, and says so when the model is gone", async () => {
    const e = await freshEnv();
    const asset = await register(e);
    const stopped = new AbortController();
    stopped.abort();
    await expect(e.pictureHead.explainPictureOfModel({ projectId: "proj-1", modelAssetId: asset.id, picture: new Blob(["cat"]), grid: 4, signal: stopped.signal, workerFactory: tfNodeWorkerFactory(build), runtimeFactory: earFinder, occlude: cover })).rejects.toThrow(/Cancelled/);
    await expect(e.pictureHead.explainPictureOfModel({ projectId: "proj-1", modelAssetId: "nope", picture: new Blob(["cat"]), occlude: cover })).rejects.toThrow("gone from this project");
    e.projectStore.setActiveProjectId(null);
  });
});
