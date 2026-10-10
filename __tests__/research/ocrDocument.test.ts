// Reading a stored source's scanned pages: storage, checkpoints, cancelling, failures, cleanup.
// The engine and the renderer are fakes that report what they were asked to do.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import type { OcrEngine, PageRenderer, RenderedPage } from "@/lib/dataHub/parse/ocr/types";
import type { PaperDocument, PaperPage } from "@/lib/research/types";

vi.mock("@/lib/tabLock", () => ({ acquireProjectLock: () => ({ getState: () => "leader", subscribe: () => () => {}, requestTakeover: () => {}, release: () => {} }) }));
vi.mock("@/lib/idb/diskHandles", () => ({ getDiskHandle: async () => null, deleteDiskHandle: async () => {} }));

let projects: typeof import("@/lib/project-store");
let repository: typeof import("@/lib/research/repository");
let storage: typeof import("@/lib/research/storage");
let ocr: typeof import("@/lib/research/ingestion/ocr");
let opfs: typeof import("@/lib/dataHub/storage/opfs");
let hash: typeof import("@/lib/research/hash");

const PDF_BYTES = new TextEncoder().encode("%PDF-1.4 fake document for the OCR tests");

beforeEach(async () => {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  installLocalStorageShim();
  installOpfsShim();
  projects = await import("@/lib/project-store");
  repository = await import("@/lib/research/repository");
  storage = await import("@/lib/research/storage");
  ocr = await import("@/lib/research/ingestion/ocr");
  opfs = await import("@/lib/dataHub/storage/opfs");
  hash = await import("@/lib/research/hash");
  await projects.initProjectStore();
  projects.ensureProject("project", "OCR tests");
  projects.setActiveProjectId("project");
  await projects.flushPendingProjectWrites();
});

afterEach(async () => {
  await projects.flushPendingProjectWrites();
  projects.setActiveProjectId(null);
  uninstallOpfsShim();
  uninstallLocalStorageShim();
});

const textPage = (n: number): PaperPage => ({ page: n, width: 612, height: 792, rotation: 0, blocks: [{ id: `p${n}-b0`, text: `Text layer of page ${n}, which is real text`, bbox: [0, 0, 100, 10] }], needsOcr: false, warnings: [] });
const scanPage = (n: number, reason: "no-text" | "scan" = "no-text", dpi = 200): PaperPage => ({ page: n, width: 612, height: 792, rotation: 0, blocks: [], needsOcr: true, warnings: ["No usable text layer"], scan: { chars: 0, imageCoverage: 1, textQuality: 1, dpi, reason } });

/** A stored source: its PDF bytes in storage, its pages parsed, and a session that has analysed it. */
async function storeSource(pages: PaperPage[], over: { storePdf?: boolean; pdfHash?: string } = {}) {
  const pdf = new File([PDF_BYTES], "scan.pdf", { type: "application/pdf" });
  const stored = over.storePdf === false ? null : (await opfs.putBlob("project", pdf)).hash;
  const parsedHash = await storage.storePages("project", "paper-1", pages);
  const { ocrDiagnostics, documentOcrState } = await import("@/lib/research/ingestion/ocrPages");
  const document: PaperDocument = {
    schemaVersion: 1, id: "paper-1", projectId: "project", hash: over.pdfHash ?? (await hash.sha256(PDF_BYTES)), blobHash: stored, parsedHash,
    filename: "scan.pdf", source: "pdf", sourceInput: "scan.pdf", arxivId: null, title: "A scanned paper", authors: [], size: PDF_BYTES.length, pageCount: pages.length,
    parserVersion: "1", status: pages.every((p) => p.needsOcr) ? "needs_ocr" : "ready", diagnostics: ocrDiagnostics(pages), ocr: documentOcrState(pages), createdAt: 1,
  };
  await repository.saveDocument(document);
  let session = await repository.createSession("project", "OCR session");
  session = await repository.updateSession(session, { assignments: [{ documentId: document.id, role: "primary", included: true, parentId: null }] });
  session = await repository.updateSession(session, { latestSpecId: "spec-old", state: "spec_ready" });
  return { document, session, parsedHash };
}

/** Pages are told apart by their number, written into the fake page image. */
function fakes(opts: { workers?: number; fail?: number[]; onRecognize?: (page: number) => Promise<void> | void; text?: (page: number) => string } = {}) {
  const log = { rendered: [] as { page: number; dpi: number }[], recognized: [] as number[], engines: 0, disposed: 0, renderers: 0, destroyed: 0, languages: [] as string[][], active: 0, maxActive: 0 };
  const renderer: PageRenderer = {
    pageCount: 99,
    async renderPage(page, dpi): Promise<RenderedPage> {
      log.rendered.push({ page, dpi });
      return { image: new Blob([String(page)]), pixelsPerUnit: dpi / 72, width: 100, height: 100 };
    },
    async destroy() { log.destroyed++; },
  };
  const engine: OcrEngine = {
    id: "fake", languages: ["eng"], workers: opts.workers ?? 1,
    async recognize(image) {
      const page = Number(await image.text());
      log.active++; log.maxActive = Math.max(log.maxActive, log.active);
      try {
        await opts.onRecognize?.(page);
        if (opts.fail?.includes(page)) throw new Error("engine failed on page " + page);
        log.recognized.push(page);
        const text = opts.text?.(page) ?? `Learning rate of page ${page} is le-3`;
        const words = text.split(" ").map((t, i) => ({ text: t, confidence: 90, bbox: { x0: i * 50, y0: 100, x1: i * 50 + 40, y1: 120 } }));
        return { blocks: [{ paragraphs: [{ bbox: { x0: 0, y0: 100, x1: 600, y1: 120 }, lines: [{ words, bbox: { x0: 0, y0: 100, x1: 600, y1: 120 } }] }] }], confidence: 90, version: "5.1.0" };
      } finally { log.active--; }
    },
    async dispose() { log.disposed++; },
  };
  return {
    log,
    options: {
      createEngine: async (request: { languages: string[] }) => { log.engines++; log.languages.push(request.languages); return engine; },
      openRenderer: async () => { log.renderers++; return renderer; },
    },
  };
}

const run = (f: ReturnType<typeof fakes>, extra: Partial<Parameters<typeof ocr.ocrDocument>[2]> = {}, signal = new AbortController().signal) =>
  ocr.ocrDocument("project", "paper-1", { signal, languages: ["eng"], ...f.options, ...extra });

const documentNow = async () => (await repository.listDocuments("project")).find((d) => d.id === "paper-1")!;

describe("ocrDocument", () => {
  it("reads every scanned page, merges the text into the source and says what it did", async () => {
    await storeSource([textPage(1), scanPage(2), scanPage(3)]);
    const f = fakes();
    const summary = await run(f);

    expect(summary).toEqual({ read: 2, failed: [], meanConfidence: 90 });
    const document = await documentNow();
    const pages = await storage.loadPages(document);
    expect(pages[0]).toEqual(textPage(1)); // a text page is untouched
    expect(pages[1].needsOcr).toBe(false);
    expect(pages[1].blocks[0]).toMatchObject({ id: "p2-o0", origin: "ocr", text: "Learning rate of page 2 is le-3" });
    expect(pages[1].blocks[0].uncertain!.map(([s, e]) => pages[1].blocks[0].text.slice(s, e))).toContain("le-3");
    expect(pages[1].ocr).toMatchObject({ engine: "tesseract.js", engineVersion: "5.1.0", languages: ["eng"], dpi: 200, meanConfidence: 90 });
    expect(document.status).toBe("ready");
    expect(document.ocr).toMatchObject({ pending: 0, read: 2, engine: "tesseract.js", meanConfidence: 90 });
    expect(document.diagnostics).toEqual(["2 pages were read by OCR (mean confidence 90%). Values read from page images are marked for review."]);
  });

  it("asks the engine for no more workers than there are pages to read", async () => {
    await storeSource([textPage(1), scanPage(2), scanPage(3)]);
    const requests: number[] = [];
    const f = fakes();
    await ocr.ocrDocument("project", "paper-1", { signal: new AbortController().signal, languages: ["eng"], openRenderer: f.options.openRenderer, createEngine: async (request) => { requests.push(request.workers); return f.options.createEngine(request); } });
    expect(requests).toEqual([2]);
  });

  it("takes the title from the first page that was read when the old one was a stamp", async () => {
    const banner = "Authorized licensed use limited to: Test University.";
    // The way the parser makes a title: the first block of text on page one, which on this scan is the stamp.
    await storeSource([{ ...scanPage(1, "scan"), blocks: [{ id: "p1-b0", text: banner, bbox: [0, 0, 100, 10] }] }]);
    await repository.saveDocument({ ...(await documentNow()), title: banner });
    await run(fakes({ text: () => "Deep Residual Learning for Images" }));
    expect((await documentNow()).title).toBe("Deep Residual Learning for Images");

    // A title someone chose is not the parser's, and is kept.
    await repository.saveDocument({ ...(await documentNow()), title: "My own title" });
    await storeSource([{ ...scanPage(1, "scan"), blocks: [{ id: "p1-b0", text: banner, bbox: [0, 0, 100, 10] }] }]);
    await repository.saveDocument({ ...(await documentNow()), title: "My own title" });
    await run(fakes({ text: () => "Another Heading Entirely" }));
    expect((await documentNow()).title).toBe("My own title");
  });

  it("reads each page at the resolution of its own scan, not a fixed one", async () => {
    await storeSource([scanPage(1, "no-text", 150), scanPage(2, "no-text", 600), { ...scanPage(3), scan: undefined }]);
    const f = fakes();
    await run(f);
    expect(Object.fromEntries(f.log.rendered.map((r) => [r.page, r.dpi]))).toEqual({ 1: 150, 2: 300, 3: 300 });
  });

  it("converts boxes using the scale the page was actually drawn at", async () => {
    await storeSource([scanPage(1, "no-text", 180)]); // 2.5 pixels per page unit
    await run(fakes());
    const [page] = await storage.loadPages(await documentNow());
    expect(page.blocks[0].bbox).toEqual([0, 40, 240, 8]); // x 0, y 100/2.5, w 600/2.5, h 20/2.5
    expect(page.ocr!.dpi).toBe(180);
  });

  it("stores the new pages once, releases the old file, and leaves the PDF alone", async () => {
    const { get } = await import("@/lib/idb/db");
    const { openStudioDb } = await import("@/lib/idb/schema");
    const refCount = async (blob: string) => (await get<{ refCount: number }>(await openStudioDb(), "blobs", ["project", blob]))?.refCount;

    const { document, parsedHash } = await storeSource([scanPage(1)]);
    expect(await refCount(parsedHash!)).toBe(1);
    const pdfRefs = await refCount(document.blobHash!);
    await run(fakes());

    const after = await documentNow();
    expect(after.parsedHash).not.toBe(parsedHash);
    expect(await refCount(after.parsedHash!)).toBe(1);
    expect(await refCount(parsedHash!)).toBe(0); // the old pages are released
    expect(after.blobHash).toBe(document.blobHash);
    expect(after.hash).toBe(document.hash);
    expect(await refCount(document.blobHash!)).toBe(pdfRefs);
  });

  it("detaches an analysis made from the old text, as changing a source's role does", async () => {
    const { session } = await storeSource([scanPage(1)]);
    expect((await repository.getSession(session.id)).latestSpecId).toBe("spec-old");
    await run(fakes());
    const after = await repository.getSession(session.id);
    expect(after.latestSpecId).toBeNull();
    expect(after.state).toBe("draft");
  });

  it("does not detach an analysis of sessions that do not use the source", async () => {
    await storeSource([scanPage(1)]);
    const other = await repository.updateSession(await repository.createSession("project", "Other"), { latestSpecId: "spec-other", state: "spec_ready" });
    await run(fakes());
    expect((await repository.getSession(other.id)).latestSpecId).toBe("spec-other");
  });

  it("reads pages in parallel, up to the number of workers the engine has", async () => {
    await storeSource([scanPage(1), scanPage(2), scanPage(3), scanPage(4), scanPage(5)]);
    const gate = new Promise<void>((resolve) => setTimeout(resolve, 20));
    const f = fakes({ workers: 3, onRecognize: () => gate });
    await run(f);
    expect(f.log.maxActive).toBe(3);
    expect([...f.log.recognized].sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("reports progress as pages are read", async () => {
    await storeSource([scanPage(1), scanPage(2), scanPage(3)]);
    const seen: [string, number, number][] = [];
    await run(fakes(), { report: (stage, done, total) => seen.push([stage, done, total]) });
    expect(seen[0][0]).toBe("Preparing the OCR engine");
    expect(seen.filter(([stage]) => stage.startsWith("OCR · page")).map(([stage, done, total]) => [stage, done, total])).toEqual([
      ["OCR · page 1 of 3", 1, 3], ["OCR · page 2 of 3", 2, 3], ["OCR · page 3 of 3", 3, 3],
    ]);
  });

  it("shuts the engine and the renderer down when it is done", async () => {
    await storeSource([scanPage(1)]);
    const f = fakes();
    await run(f);
    expect([f.log.engines, f.log.disposed, f.log.renderers, f.log.destroyed]).toEqual([1, 1, 1, 1]);
  });

  it("uses the languages it is given, or the ones the person chose", async () => {
    await storeSource([scanPage(1)]);
    const f = fakes();
    await run(f, { languages: ["deu", "eng"] });
    expect(f.log.languages).toEqual([["deu", "eng"]]);
    expect((await storage.loadPages(await documentNow()))[0].ocr!.languages).toEqual(["deu", "eng"]);

    await storeSource([scanPage(1)]);
    localStorage.setItem("dlway:research:ocr", JSON.stringify({ auto: true, languages: ["fra"] }));
    const g = fakes();
    await ocr.ocrDocument("project", "paper-1", { signal: new AbortController().signal, ...g.options });
    expect(g.log.languages).toEqual([["fra"]]);
  });
});

describe("a source with nothing to read", () => {
  it("does not start an engine for a source without scanned pages", async () => {
    await storeSource([textPage(1), textPage(2)]);
    const f = fakes();
    expect(await run(f)).toEqual({ read: 0, failed: [], meanConfidence: 0 });
    expect([f.log.engines, f.log.renderers]).toEqual([0, 0]);
  });

  it("does not read pages that were already read", async () => {
    await storeSource([scanPage(1), scanPage(2)]);
    await run(fakes());
    const f = fakes();
    expect((await run(f)).read).toBe(0);
    expect(f.log.engines).toBe(0);
  });
});

describe("cancelling and resuming", () => {
  it("keeps the pages already read when cancelled, changes nothing else, and picks up where it stopped", async () => {
    const { parsedHash } = await storeSource([scanPage(1), scanPage(2), scanPage(3), scanPage(4)]);
    const abort = new AbortController();
    const first = fakes({ onRecognize: (page) => { if (page === 2) abort.abort(); } });
    await expect(run(first, {}, abort.signal)).rejects.toBeTruthy();

    // Nothing was merged, and the engine was shut down.
    expect((await documentNow()).parsedHash).toBe(parsedHash);
    expect((await documentNow()).status).toBe("needs_ocr");
    expect(first.log.disposed).toBe(1);
    expect(first.log.recognized).toContain(1);
    expect(first.log.recognized.length).toBeLessThan(4);

    const second = fakes();
    const summary = await run(second);
    expect(summary.read).toBe(4);
    // Every page was read exactly once across the two runs: what was saved was not read again.
    expect([...first.log.recognized, ...second.log.recognized].sort()).toEqual([1, 2, 3, 4]);
    expect((await storage.loadPages(await documentNow())).map((p) => p.needsOcr)).toEqual([false, false, false, false]);
  });

  it("does not reuse saved pages when the languages changed", async () => {
    await storeSource([scanPage(1), scanPage(2)]);
    const abort = new AbortController();
    await expect(run(fakes({ onRecognize: (page) => { if (page === 2) abort.abort(); } }), {}, abort.signal)).rejects.toBeTruthy();
    const f = fakes();
    await run(f, { languages: ["deu"] });
    expect([...f.log.recognized].sort()).toEqual([1, 2]);
  });

  it("clears its saved pages once the source has been rewritten", async () => {
    await storeSource([scanPage(1), scanPage(2)]);
    await run(fakes());
    const { getAll } = await import("@/lib/idb/db");
    const { openStudioDb } = await import("@/lib/idb/schema");
    const rows = await getAll<{ key: string }>(await openStudioDb(), "kv");
    expect(rows.filter((row) => row.key.startsWith("research:ocr:"))).toEqual([]);
  });

  it("stops at once when it is cancelled before it starts", async () => {
    await storeSource([scanPage(1)]);
    const abort = new AbortController();
    abort.abort();
    const f = fakes();
    await expect(run(f, {}, abort.signal)).rejects.toBeTruthy();
    expect(f.log.engines).toBe(0);
  });
});

describe("failures", () => {
  it("reads the pages it can, reports the one it could not, and leaves that one flagged for a re-run", async () => {
    await storeSource([scanPage(1), scanPage(2), scanPage(3)]);
    const f = fakes({ fail: [2] });
    const summary = await run(f);
    expect(summary.failed).toEqual([2]);
    expect(summary.read).toBe(2);
    const document = await documentNow();
    const pages = await storage.loadPages(document);
    expect(pages.map((p) => p.needsOcr)).toEqual([false, true, false]);
    expect(document.status).toBe("ready");
    expect(document.ocr).toMatchObject({ pending: 1, read: 2 });
    expect(document.diagnostics[0]).toBe("1 of 3 pages are scanned images without usable text and need OCR.");

    const again = fakes();
    expect((await run(again)).read).toBe(1);
    expect(again.log.recognized).toEqual([2]);
    expect((await documentNow()).ocr).toMatchObject({ pending: 0, read: 3 });
  });

  it("fails, and says so, when no page could be read", async () => {
    const { parsedHash } = await storeSource([scanPage(1), scanPage(2)]);
    const f = fakes({ fail: [1, 2] });
    await expect(run(f)).rejects.toThrow("None of the scanned pages could be read.");
    expect((await documentNow()).parsedHash).toBe(parsedHash);
    expect(f.log.disposed).toBe(1);
  });

  it("fails clearly when the engine cannot start, and still lets go of the renderer", async () => {
    await storeSource([scanPage(1)]);
    const f = fakes();
    await expect(ocr.ocrDocument("project", "paper-1", { signal: new AbortController().signal, languages: ["eng"], openRenderer: f.options.openRenderer, createEngine: async () => { throw new Error("The OCR engine files are not installed."); } })).rejects.toThrow("not installed");
    expect(f.log.destroyed).toBe(1);
  });

  it("explains when the original PDF was not kept", async () => {
    await storeSource([scanPage(1)], { storePdf: false });
    await expect(run(fakes())).rejects.toThrow(/not stored in this browser/);
  });

  it("refuses a stored PDF that is not the one the source was made from", async () => {
    await storeSource([scanPage(1)], { pdfHash: "f".repeat(64) });
    await expect(run(fakes())).rejects.toThrow(/does not match/);
  });

  it("fails when the source was removed", async () => {
    await expect(ocr.ocrDocument("project", "missing", { signal: new AbortController().signal, ...fakes().options })).rejects.toThrow(/removed/);
  });
});

describe("reading one source at a time", () => {
  it("does not start a second source's engine while the first is being read", async () => {
    await storeSource([scanPage(1)]);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const slow = fakes({ onRecognize: () => held });
    const a = run(slow);
    await vi.waitFor(() => expect(slow.log.engines).toBe(1));

    const b = fakes();
    const second = run(b);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(b.log.engines).toBe(0);
    release();
    await a;
    await second;
  });
});
