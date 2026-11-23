// Changing the text of single pages of a stored source: reading chosen pages again, correcting a page by hand,
// taking the PDF's own text back. The engine and the renderer are fakes that report what they were asked to do.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { boxFromTurned } from "@/lib/dataHub/parse/ocr/rotation";
import type { OcrEngine, PageRenderer, RenderedPage, RenderOptions } from "@/lib/dataHub/parse/ocr/types";
import type { PaperDocument, PaperPage } from "@/lib/research/types";

vi.mock("@/lib/tabLock", () => ({ acquireProjectLock: () => ({ getState: () => "leader", subscribe: () => () => {}, requestTakeover: () => {}, release: () => {} }) }));
vi.mock("@/lib/idb/diskHandles", () => ({ getDiskHandle: async () => null, deleteDiskHandle: async () => {} }));

let projects: typeof import("@/lib/project-store");
let repository: typeof import("@/lib/research/repository");
let storage: typeof import("@/lib/research/storage");
let ocr: typeof import("@/lib/research/ingestion/ocr");
let edits: typeof import("@/lib/research/ingestion/pageEdits");
let opfs: typeof import("@/lib/dataHub/storage/opfs");
let hash: typeof import("@/lib/research/hash");
let lock: typeof import("@/lib/research/documentLock");

const PDF_BYTES = new TextEncoder().encode("%PDF-1.4 fake document for the page tests");

beforeEach(async () => {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  installLocalStorageShim();
  installOpfsShim();
  projects = await import("@/lib/project-store");
  repository = await import("@/lib/research/repository");
  storage = await import("@/lib/research/storage");
  ocr = await import("@/lib/research/ingestion/ocr");
  edits = await import("@/lib/research/ingestion/pageEdits");
  opfs = await import("@/lib/dataHub/storage/opfs");
  hash = await import("@/lib/research/hash");
  lock = await import("@/lib/research/documentLock");
  await projects.initProjectStore();
  projects.ensureProject("project", "Page tests");
  projects.setActiveProjectId("project");
  await projects.flushPendingProjectWrites();
});

afterEach(async () => {
  await projects.flushPendingProjectWrites();
  projects.setActiveProjectId(null);
  uninstallOpfsShim();
  uninstallLocalStorageShim();
});

const textPage = (n: number): PaperPage => ({
  page: n, width: 612, height: 792, rotation: 0,
  blocks: [{ id: `p${n}-b0`, text: `Text layer of page ${n}, which is real text`, bbox: [0, 0, 100, 10] }], needsOcr: false,
  warnings: ["Reading order is heuristic; inspect evidence against the page."], scan: { chars: 40, imageCoverage: 0.1, textQuality: 0.98, reason: null },
});
const scanPage = (n: number, reason: "no-text" | "scan" | "garbled" = "no-text"): PaperPage => ({
  page: n, width: 612, height: 792, rotation: 0, blocks: [], needsOcr: true, warnings: ["No usable text layer"], scan: { chars: 0, imageCoverage: 1, textQuality: 1, dpi: 200, reason },
});

async function storeSource(pages: PaperPage[]) {
  const pdf = new File([PDF_BYTES], "scan.pdf", { type: "application/pdf" });
  const stored = (await opfs.putBlob("project", pdf)).hash;
  const parsedHash = await storage.storePages("project", "paper-1", pages);
  const { ocrDiagnostics, documentOcrState } = await import("@/lib/research/ingestion/ocrPages");
  const document: PaperDocument = {
    schemaVersion: 1, id: "paper-1", projectId: "project", hash: await hash.sha256(PDF_BYTES), blobHash: stored, parsedHash,
    filename: "scan.pdf", source: "pdf", sourceInput: "scan.pdf", arxivId: null, title: "A scanned paper", authors: [], size: PDF_BYTES.length, pageCount: pages.length,
    parserVersion: "1", status: pages.every((p) => p.needsOcr) ? "needs_ocr" : "ready", diagnostics: ocrDiagnostics(pages), ocr: documentOcrState(pages), createdAt: 1,
  };
  await repository.saveDocument(document);
  let session = await repository.createSession("project", "Session");
  session = await repository.updateSession(session, { assignments: [{ documentId: document.id, role: "primary", included: true, parentId: null }] });
  session = await repository.updateSession(session, { latestSpecId: "spec-old", state: "spec_ready" });
  return { document, session, parsedHash };
}

function fakes(opts: { text?: (page: number) => string; onRecognize?: (page: number) => Promise<void> | void } = {}) {
  const log = { rendered: [] as { page: number; dpi: number; options?: RenderOptions }[], recognized: [] as number[] };
  const renderer: PageRenderer = {
    pageCount: 99,
    async renderPage(page, dpi, _signal, options): Promise<RenderedPage> {
      log.rendered.push({ page, dpi, options });
      return { image: new Blob([String(page)]), pixelsPerUnit: dpi / 72, width: 100, height: 100 };
    },
    async destroy() {},
  };
  const engine: OcrEngine = {
    id: "fake", languages: ["eng"], workers: 1,
    async recognize(image) {
      const page = Number(await image.text());
      await opts.onRecognize?.(page);
      log.recognized.push(page);
      const text = opts.text?.(page) ?? `Learning rate of page ${page} is 0.001`;
      const words = text.split(" ").map((t, i) => ({ text: t, confidence: 90, bbox: { x0: i * 50, y0: 100, x1: i * 50 + 40, y1: 120 } }));
      return { blocks: [{ paragraphs: [{ bbox: { x0: 0, y0: 100, x1: 600, y1: 120 }, lines: [{ words, bbox: { x0: 0, y0: 100, x1: 600, y1: 120 } }] }] }], confidence: 90, version: "5.1.0" };
    },
    async dispose() {},
  };
  return { log, options: { createEngine: async () => engine, openRenderer: async () => renderer } };
}

const run = (f: ReturnType<typeof fakes>, extra: Partial<Parameters<typeof ocr.ocrDocument>[2]> = {}) =>
  ocr.ocrDocument("project", "paper-1", { signal: new AbortController().signal, languages: ["eng"], ...f.options, ...extra });
const documentNow = async () => (await repository.listDocuments("project")).find((d) => d.id === "paper-1")!;
const pagesNow = async () => storage.loadPages(await documentNow());

describe("reading chosen pages", () => {
  it("reads exactly the pages asked for, including one that was not flagged, and replaces what was on it", async () => {
    await storeSource([textPage(1), textPage(2), scanPage(3)]);
    const f = fakes();
    const summary = await run(f, { pages: [2] });
    expect(summary.read).toBe(1);
    expect(f.log.recognized).toEqual([2]);

    const pages = await pagesNow();
    expect(pages[0]).toEqual(textPage(1));
    expect(pages[1].blocks.map((b) => [b.origin, b.text])).toEqual([["ocr", "Learning rate of page 2 is 0.001"]]); // the text layer is gone: the page is what was read
    expect(pages[1].ocr).toMatchObject({ engine: "tesseract.js", dpi: 300 });
    expect(pages[2].needsOcr).toBe(true); // the scan nobody asked about is still waiting
  });

  it("keeps the stamped text of a scan when it is read again, and drops the earlier reading", async () => {
    const banner = "Authorized licensed use limited to: Test University. Downloaded from IEEE Xplore.";
    await storeSource([{ ...scanPage(1, "scan"), blocks: [{ id: "p1-b0", text: banner, bbox: [0, 0, 300, 10] }] }]);
    await run(fakes({ text: () => "First reading of the page" }));
    expect((await pagesNow())[0].blocks.map((b) => b.text)).toEqual([banner, "First reading of the page"]);

    await run(fakes({ text: () => "Second reading of the page" }), { pages: [1] });
    expect((await pagesNow())[0].blocks.map((b) => b.text)).toEqual([banner, "Second reading of the page"]);
  });

  it("replaces a corrected page's corrections when it is read again, and forgets they were there", async () => {
    await storeSource([scanPage(1)]);
    await run(fakes());
    await edits.editPageText("project", "paper-1", 1, [{ id: "p1-o0", text: "Corrected by a person" }], 7);
    expect((await pagesNow())[0].editedAt).toBe(7);
    expect((await documentNow()).diagnostics.join(" ")).toMatch(/corrected by hand/);

    await run(fakes({ text: () => "Fresh reading" }), { pages: [1] });
    const [page] = await pagesNow();
    expect(page.blocks.map((b) => b.text)).toEqual(["Fresh reading"]);
    expect(page.editedAt).toBeUndefined();
    expect((await documentNow()).diagnostics.join(" ")).not.toMatch(/corrected by hand/);
  });

  it("reads at the resolution it is given, within what an engine can use", async () => {
    await storeSource([scanPage(1), scanPage(2)]);
    const f = fakes();
    await run(f, { pages: [1], dpi: 150 });
    await run(f, { pages: [2], dpi: 9000 });
    expect(Object.fromEntries(f.log.rendered.map((r) => [r.page, r.dpi]))).toEqual({ 1: 150, 2: 300 });
  });

  it("turns the page image, and puts what was found back in the page's own frame", async () => {
    await storeSource([scanPage(1)]);
    const f = fakes();
    await run(f, { pages: [1], dpi: 150, turn: 90 });
    expect(f.log.rendered[0].options).toEqual({ turn: 90 });
    const [page] = await pagesNow();
    // The fake engine finds a paragraph at pixels (0,100)-(600,120) of the turned image, drawn at 150/72 pixels per unit.
    const scale = 150 / 72;
    const inTurnedFrame = [0, 100 / scale, 600 / scale, 20 / scale];
    // Where that is on the page as stored: the page turned a quarter clockwise, undone.
    const own = boxFromTurned(inTurnedFrame as [number, number, number, number], 90, { width: 612, height: 792 });
    page.blocks[0].bbox.forEach((value, index) => expect(value).toBeCloseTo(own[index], 6));
    expect(own[2]).toBeCloseTo(20 / scale, 6); // a wide line of the turned image is a tall one on the page
    expect(page.blocks[0].lines![0].bbox).toEqual(page.blocks[0].bbox);
  });

  it("does not reuse pages saved under other settings", async () => {
    await storeSource([scanPage(1)]);
    const abort = new AbortController();
    const first = fakes({ onRecognize: () => abort.abort() });
    await expect(run(first, { pages: [1], signal: abort.signal })).rejects.toBeTruthy();
    const second = fakes();
    await run(second, { pages: [1], turn: 180 });
    expect(second.log.recognized).toEqual([1]);
  });

  it("refuses pages the source does not have", async () => {
    await storeSource([textPage(1)]);
    await expect(run(fakes(), { pages: [9] })).rejects.toThrow(/none of the pages/);
  });
});

describe("correcting a page by hand", () => {
  it("writes the page once, releases the file it replaces, and detaches the analysis", async () => {
    const { get } = await import("@/lib/idb/db");
    const { openStudioDb } = await import("@/lib/idb/schema");
    const refCount = async (blob: string) => (await get<{ refCount: number }>(await openStudioDb(), "blobs", ["project", blob]))?.refCount;
    const { session, parsedHash } = await storeSource([textPage(1), textPage(2)]);

    const after = await edits.editPageText("project", "paper-1", 2, [{ id: "p2-b0", text: "The text of page two, corrected" }], 9);
    expect(after.parsedHash).not.toBe(parsedHash);
    expect(await refCount(parsedHash!)).toBe(0);
    expect(await refCount(after.parsedHash!)).toBe(1);
    expect(after.ocr).toEqual({ pending: 0, read: 0, edited: 1 });
    expect(after.diagnostics).toEqual(["1 page has text corrected by hand."]);

    const pages = await pagesNow();
    expect(pages[0]).toEqual(textPage(1));
    expect(pages[1].blocks[0]).toMatchObject({ id: "p2-m0", origin: "manual", text: "The text of page two, corrected", bbox: [0, 0, 100, 10] });
    expect((await repository.getSession(session.id)).latestSpecId).toBeNull();
  });

  it("writes nothing when nothing changed", async () => {
    const { parsedHash, session } = await storeSource([textPage(1)]);
    const after = await edits.editPageText("project", "paper-1", 1, [{ id: "p1-b0", text: textPage(1).blocks[0].text }]);
    expect(after.parsedHash).toBe(parsedHash);
    expect((await repository.getSession(session.id)).latestSpecId).toBe("spec-old");
  });

  it("makes a scanned page ready by typing its text, and links the text to that page", async () => {
    await storeSource([textPage(1), scanPage(2)]);
    expect((await documentNow()).status).toBe("ready");
    const after = await edits.editPageText("project", "paper-1", 2, [{ id: null, text: "Typed from the scan.\n\nSecond paragraph." }]);
    expect(after.ocr).toMatchObject({ pending: 0, edited: 1 });
    const [, page] = await pagesNow();
    expect(page.needsOcr).toBe(false);
    expect(page.blocks.map((b) => [b.id, b.origin])).toEqual([["p2-m0", "manual"]]);
  });

  it("will not change a source that OCR is reading", async () => {
    await storeSource([scanPage(1)]);
    let reachedEdit: Promise<unknown> | undefined;
    const f = fakes({ onRecognize: () => { reachedEdit = edits.editPageText("project", "paper-1", 1, [{ id: null, text: "typed" }]).catch((error: Error) => error); } });
    await run(f);
    expect(await reachedEdit).toMatchObject({ message: lock.DOCUMENT_BUSY });
    // And the lock is given back: the same edit works afterwards.
    await expect(edits.editPageText("project", "paper-1", 1, [{ id: null, text: "typed" }])).resolves.toBeTruthy();
  });

  it("fails for a page the source does not have", async () => {
    await storeSource([textPage(1)]);
    await expect(edits.editPageText("project", "paper-1", 5, [{ id: null, text: "x" }])).rejects.toThrow(/no page 5/);
    // The failed attempt did not keep the source claimed.
    await expect(edits.editPageText("project", "paper-1", 1, [{ id: null, text: "x" }])).resolves.toBeTruthy();
  });
});

describe("taking the PDF's own text back", () => {
  it("replaces the page with what the parser reads from the PDF, and leaves the other pages alone", async () => {
    await storeSource([textPage(1), scanPage(2)]);
    await run(fakes());
    await edits.editPageText("project", "paper-1", 1, [{ id: "p1-b0", text: "Wrongly corrected" }], 3);
    const parsedAgain = [textPage(1), scanPage(2)];
    const seen: ArrayBuffer[] = [];
    const after = await edits.restorePageText("project", "paper-1", 1, { extract: async (bytes) => { seen.push(bytes); return parsedAgain; } });
    expect(seen).toHaveLength(1);
    expect(new Uint8Array(seen[0])).toEqual(PDF_BYTES);
    const pages = await storage.loadPages(after);
    expect(pages[0]).toEqual(textPage(1));
    expect(pages[1].ocr).toBeTruthy(); // page 2 keeps its OCR reading
    expect(after.ocr).toMatchObject({ pending: 0, read: 1 });
    expect(after.ocr?.edited).toBeUndefined();
  });

  it("flags the page again when the PDF's text for it is not usable", async () => {
    await storeSource([scanPage(1)]);
    await run(fakes());
    const after = await edits.restorePageText("project", "paper-1", 1, { extract: async () => [scanPage(1)] });
    expect((await storage.loadPages(after))[0].needsOcr).toBe(true);
    expect(after.status).toBe("needs_ocr");
    expect(after.ocr).toMatchObject({ pending: 1, read: 0 });
  });

  it("refuses when the stored PDF is not the one the source was made from", async () => {
    const { document } = await storeSource([textPage(1)]);
    await repository.saveDocument({ ...document, hash: "0".repeat(64) });
    await expect(edits.restorePageText("project", "paper-1", 1, { extract: async () => [textPage(1)] })).rejects.toThrow(/does not match/);
  });
});
