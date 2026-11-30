// OCR in Data Hub: a PDF's scanned pages become a new version of the dataset, pictures become a new text dataset. The engine and the renderer are stand-ins; what is checked is what is read,
// what is kept as it was, and what is written.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import type { DatasetAsset } from "@/lib/dataHub/model/types";
import type { OcrEngine, PageRenderer } from "@/lib/dataHub/parse/ocr/types";

vi.mock("@/lib/tabLock", () => ({ acquireProjectLock: () => ({ getState: () => "leader", subscribe: () => () => {}, requestTakeover: () => {}, release: () => {} }) }));
vi.mock("@/lib/idb/diskHandles", () => ({ getDiskHandle: async () => null, deleteDiskHandle: async () => {} }));

let ocr: typeof import("@/lib/dataHub/documentOcr");
let tableOcr: typeof import("@/lib/dataHub/parse/ocr/tableOcr");
let store: typeof import("@/lib/dataHub/store/datasetStore").useDatasetStore;
let opfs: typeof import("@/lib/dataHub/storage/opfs");

beforeEach(async () => {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  installLocalStorageShim();
  installOpfsShim();
  const projects = await import("@/lib/project-store");
  await projects.initProjectStore();
  projects.ensureProject("p", "OCR");
  projects.setActiveProjectId("p");
  await projects.flushPendingProjectWrites();
  store = (await import("@/lib/dataHub/store/datasetStore")).useDatasetStore;
  await store.getState().load("p");
  ocr = await import("@/lib/dataHub/documentOcr");
  tableOcr = await import("@/lib/dataHub/parse/ocr/tableOcr");
  opfs = await import("@/lib/dataHub/storage/opfs");
});
afterEach(() => {
  uninstallOpfsShim();
  uninstallLocalStorageShim();
});

/** An engine that "reads" the text a stand-in image carries. */
const engine = (workers = 1): OcrEngine => ({
  id: "fake",
  languages: ["eng"],
  workers,
  async recognize(image) {
    const words = (await image.text()).split(" ");
    if (words[0] === "BROKEN") throw new Error("unreadable");
    const bbox = { x0: 0, y0: 0, x1: 100, y1: 10 };
    return { confidence: 90, version: "1", blocks: [{ bbox, paragraphs: [{ bbox, lines: [{ bbox, words: words.map((text) => ({ text, confidence: 90, bbox })) }] }] }] as never };
  },
  async dispose() {},
});
const renderer = (pages: string[]): PageRenderer => ({
  pageCount: pages.length,
  async renderPage(page) {
    return { image: new Blob([pages[page - 1]]), pixelsPerUnit: 1, width: 1, height: 1 };
  },
  async destroy() {},
});

const HEADERS = ["doc_id", "source_file", "location", "text", "char_count", "token_estimate", "needs_ocr"];
const row = (page: number, text: string, needs: boolean) => ["paper.pdf", "paper.pdf", `page ${page}`, text, text.length, Math.ceil(text.length / 4), String(needs)];

async function pdfDataset(rows: (string | number)[][]) {
  const pdf = await opfs.putBlob("p", new Blob(["%PDF-1.4 scan"], { type: "application/pdf" }));
  const parsed = await opfs.putBlob("p", new Blob([JSON.stringify({ headers: HEADERS, rows })], { type: "application/json" }));
  const asset: DatasetAsset = { treeId: "", path: "paper.pdf", parentPath: "", name: "paper.pdf", nameLower: "paper.pdf", kind: "file", role: "primary", formatId: "pdf", blob: { hash: pdf.hash, size: pdf.size }, parsedTable: { hash: parsed.hash, size: parsed.size }, headers: HEADERS, rowCount: rows.length, addedAt: 1 };
  return store.getState().addDataset({ name: "paper.pdf", kind: "tabular", origin: "data_hub", initialVersion: { createdBy: "import", assets: [asset], primaryAssetPath: "paper.pdf", stats: { fileCount: 1, totalBytes: pdf.size, rowCount: rows.length, columnCount: HEADERS.length } } });
}
const currentTable = async (datasetId: string) => {
  const version = store.getState().versions[store.getState().datasets[datasetId].currentVersionId];
  const [asset] = await store.getState().listAllAssets(version.treeId);
  return { version, asset, table: JSON.parse(await (await opfs.getBlobByHash("p", asset.parsedTable!.hash))!.text()) as { headers: string[]; rows: (string | number)[][] } };
};

describe("pagesToRead", () => {
  it("is the pages marked as needing OCR, by their location", () => {
    expect(tableOcr.pagesToRead({ headers: HEADERS, rows: [row(1, "text", false), row(2, "", true), row(3, "banner", true)] })).toEqual([2, 3]);
    expect(tableOcr.pagesToRead({ headers: ["text"], rows: [["x"]] })).toEqual([]);
  });
});

describe("a PDF dataset", () => {
  it("offers its scanned pages, reads them into a new version, and keeps the other pages and the PDF as they were", async () => {
    const dataset = await pdfDataset([row(1, "A text page.", false), row(2, "", true), row(3, "stamp", true)]);
    const version = store.getState().versions[dataset.currentVersionId];
    expect(await ocr.ocrOffer("p", version)).toEqual({ kind: "pdf", pages: 2 });
    const before = (await store.getState().listAllAssets(version.treeId))[0];
    const result = await ocr.readPdfPagesIntoVersion("p", dataset.id, { deps: { createEngine: async (n) => engine(Math.min(2, n)), openRenderer: async () => renderer(["unused", "The learning rate is 1e-3", "BROKEN"]) } });
    expect(result).toMatchObject({ read: 1, failed: ["page 3"] });
    const after = await currentTable(dataset.id);
    expect(after.version.versionNumber).toBe(2);
    expect(after.version.label).toBe("Read 1 scanned page with OCR");
    expect(after.asset.blob!.hash).toBe(before.blob!.hash);
    expect(after.table.headers).toEqual([...HEADERS, "ocr_confidence"]);
    expect(after.table.rows).toEqual([
      ["paper.pdf", "paper.pdf", "page 1", "A text page.", 12, 3, "false", ""],
      ["paper.pdf", "paper.pdf", "page 2", "The learning rate is 1e-3", 25, 7, "false", 90],
      // not read, so still marked and still its stamp
      ["paper.pdf", "paper.pdf", "page 3", "stamp", 5, 2, "true", ""],
    ]);
    expect(await ocr.ocrOffer("p", after.version)).toEqual({ kind: "pdf", pages: 1 });
  });

  it("writes nothing when no page could be read, and offers nothing once every page has text", async () => {
    const dataset = await pdfDataset([row(1, "", true)]);
    await expect(ocr.readPdfPagesIntoVersion("p", dataset.id, { deps: { createEngine: async () => engine(), openRenderer: async () => renderer(["BROKEN"]) } })).rejects.toThrow("could not read page 1");
    expect(store.getState().datasets[dataset.id].versionCount).toBe(1);
    const done = await pdfDataset([row(1, "text", false)]);
    expect(await ocr.ocrOffer("p", store.getState().versions[done.currentVersionId])).toBeNull();
  });
});

describe("as a background job", () => {
  it("reads in the background, once per dataset, and says what it wrote", async () => {
    const dataset = await pdfDataset([row(1, "", true)]);
    const { useJobStore } = await import("@/lib/jobs/jobStore");
    const first = ocr.enqueueDatasetOcr("p", dataset.id, "pdf", "paper.pdf");
    expect(ocr.enqueueDatasetOcr("p", dataset.id, "pdf", "paper.pdf").id).toBe(first.id);
    const reports: unknown[] = [];
    const result = await ocr.datasetOcrJob(
      { job: useJobStore.getState().jobs[first.id], signal: new AbortController().signal, report: (p) => reports.push(p), log: () => {} },
      { createEngine: async () => engine(), openRenderer: async () => renderer(["The words"]) },
    );
    expect(result).toMatchObject({ module: "datahub", kind: "pdf", read: 1, failed: [] });
    expect(reports.at(-1)).toMatchObject({ done: 1, total: 1 });
    expect(store.getState().datasets[dataset.id].versionCount).toBe(2);
  });

  it("is what the Research OCR job runner hands a Data Hub job to", async () => {
    const workflow = await import("@/lib/research/workflow");
    await expect(workflow.researchOcrJob({ job: { projectId: "p", input: { module: "datahub", datasetId: "missing", kind: "pdf" } }, signal: new AbortController().signal, report: () => {}, log: () => {} } as never)).rejects.toThrow("no longer here");
  });
});

describe("a TIFF of several pages", () => {
  it("is read a page a row", async () => {
    const blob = await opfs.putBlob("p", new Blob(["unused"], { type: "image/tiff" }));
    const asset: DatasetAsset = { treeId: "", path: "scan.tif", parentPath: "", name: "scan.tif", nameLower: "scan.tif", kind: "file", role: "primary", formatId: "tiff", blob: { hash: blob.hash, size: blob.size }, addedAt: 1 };
    const dataset = await store.getState().addDataset({ name: "scan.tif", kind: "tabular", origin: "data_hub", initialVersion: { createdBy: "import", assets: [asset], primaryAssetPath: "scan.tif", stats: { fileCount: 1, totalBytes: 6, rowCount: 1, columnCount: 1 } } });
    const result = await ocr.readPicturesIntoDataset("p", dataset.id, { deps: { createEngine: async () => engine() }, countPages: () => 2, asImage: async (_blob, _name, page) => new Blob([`page ${page + 1} words`]) });
    expect(result.table.rows.map((r) => [r[0], r[2], r[3]])).toEqual([["scan.tif", "picture page 1", "page 1 words"], ["scan.tif", "picture page 2", "page 2 words"]]);
  });
});

describe("pictures", () => {
  it("are read into a new text dataset, one row per picture, in the shared document columns", async () => {
    const assets: DatasetAsset[] = [];
    for (const [name, words] of [["a.png", "Invoice total 42"], ["b.jpg", "Second page"], ["notes.txt", "not a picture"]]) {
      const blob = await opfs.putBlob("p", new Blob([words], { type: name.endsWith(".png") ? "image/png" : "image/jpeg" }));
      assets.push({ treeId: "", path: name, parentPath: "", name, nameLower: name, kind: "file", role: "primary", formatId: name.endsWith(".txt") ? "txt" : "image", blob: { hash: blob.hash, size: blob.size, contentType: name.endsWith(".png") ? "image/png" : "image/jpeg" }, addedAt: 1 });
    }
    const folder = await store.getState().addDataset({ name: "scans", kind: "manifest", origin: "data_hub", initialVersion: { createdBy: "import", assets, primaryAssetPath: null, stats: { fileCount: 3, totalBytes: 10, rowCount: null, columnCount: null } } });
    expect(await ocr.ocrOffer("p", store.getState().versions[folder.currentVersionId])).toEqual({ kind: "pictures", count: 2 });
    const result = await ocr.readPicturesIntoDataset("p", folder.id, { deps: { createEngine: async () => engine() }, asImage: async (blob) => blob });
    expect(result.dataset.name).toBe("scans (text).csv");
    const version = store.getState().versions[result.dataset.currentVersionId];
    const [asset] = await store.getState().listAllAssets(version.treeId);
    expect(asset.formatId).toBe("csv");
    expect(await (await opfs.getBlobByHash("p", asset.blob!.hash))!.text()).toBe("doc_id,source_file,location,text,char_count,token_estimate,ocr_confidence\na.png,a.png,picture,Invoice total 42,16,4,90\nb.jpg,b.jpg,picture,Second page,11,3,90\n");
  });
});

describe("a picture of a page the wrong way round", () => {
  // Data Hub OCR turned scanned PDF pages, but read a picture of an upside-down page as it was (gibberish at 34% in a browser): pictures are now tried turned too.
  it("is tried turned, and read the way that reads well", async () => {
    const blob = await opfs.putBlob("p", new Blob(["UPSIDE The learning rate is 0.1 for 90 epochs"], { type: "image/png" }));
    const asset: DatasetAsset = { treeId: "", path: "page.png", parentPath: "", name: "page.png", nameLower: "page.png", kind: "file", role: "primary", formatId: "image", blob: { hash: blob.hash, size: blob.size, contentType: "image/png" }, addedAt: 1 };
    const dataset = await store.getState().addDataset({ name: "page.png", kind: "tabular", origin: "data_hub", initialVersion: { createdBy: "import", assets: [asset], primaryAssetPath: "page.png", stats: { fileCount: 1, totalBytes: 10, rowCount: 1, columnCount: 1 } } });
    const turns: [number, number | undefined][] = [];
    const turned: OcrEngine = {
      id: "fake",
      languages: ["eng"],
      workers: 1,
      async recognize(image) {
        const [first, ...rest] = (await image.text()).split(" ");
        const right = first === "TURNED180";
        const words = right ? rest.slice(1) : ["s1o)ow", "uorfrur", "'¢", "AJuo"];
        const confidence = right ? 92 : first.startsWith("TURNED") ? 20 : 34;
        const bbox = { x0: 0, y0: 0, x1: 100, y1: 10 };
        return { confidence, version: "1", blocks: [{ bbox, paragraphs: [{ bbox, lines: [{ bbox, words: words.map((text) => ({ text, confidence, bbox })) }] }] }] as never };
      },
      async dispose() {},
    };
    const turnPicture = async (image: Blob, turn: 0 | 90 | 180 | 270, maxSide?: number) => {
      turns.push([turn, maxSide]);
      return new Blob([`TURNED${turn} ${await image.text()}`]);
    };
    const result = await ocr.readPicturesIntoDataset("p", dataset.id, { deps: { createEngine: async () => turned, turnPicture }, asImage: async (b) => b });
    expect(result.table.rows.map((r) => r[3])).toEqual(["The learning rate is 0.1 for 90 epochs"]);
    expect(turns).toEqual([[180, 1650], [180, undefined]]);
  });

  it("is left alone when it reads well as it is", async () => {
    const result = await tableOcr.readPictures([{ name: "ok.png", load: async () => new Blob(["Batch size 128"]) }], { createEngine: async () => engine(), openRenderer: async () => renderer([]), turnPicture: async () => { throw new Error("not tried"); } });
    expect(result.table.rows.map((r) => r[3])).toEqual(["Batch size 128"]);
  });
});
