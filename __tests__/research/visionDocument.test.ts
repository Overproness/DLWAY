// Reading chosen pages of a stored source with the user's AI provider: what is sent, what is saved as it
// arrives, how a cancel, a budget stop and a failing page are handled, and that nothing is sent without consent.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import type { PageRenderer, RenderedPage, RenderOptions } from "@/lib/dataHub/parse/ocr/types";
import type { PaperDocument, PaperPage } from "@/lib/research/types";

vi.mock("@/lib/tabLock", () => ({ acquireProjectLock: () => ({ getState: () => "leader", subscribe: () => () => {}, requestTakeover: () => {}, release: () => {} }) }));
vi.mock("@/lib/idb/diskHandles", () => ({ getDiskHandle: async () => null, deleteDiskHandle: async () => {} }));

let projects: typeof import("@/lib/project-store");
let repository: typeof import("@/lib/research/repository");
let storage: typeof import("@/lib/research/storage");
let vision: typeof import("@/lib/research/ingestion/vision");
let opfs: typeof import("@/lib/dataHub/storage/opfs");
let hash: typeof import("@/lib/research/hash");
let AIError: typeof import("@/lib/ai/errors").AIError;

const PDF_BYTES = new TextEncoder().encode("%PDF-1.4 fake document for the vision tests");

beforeEach(async () => {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  installLocalStorageShim();
  installOpfsShim();
  projects = await import("@/lib/project-store");
  repository = await import("@/lib/research/repository");
  storage = await import("@/lib/research/storage");
  vision = await import("@/lib/research/ingestion/vision");
  opfs = await import("@/lib/dataHub/storage/opfs");
  hash = await import("@/lib/research/hash");
  // Imported after the reset, like the code under test: an error is told apart from others by its class.
  AIError = (await import("@/lib/ai/errors")).AIError;
  await projects.initProjectStore();
  projects.ensureProject("project", "Vision tests");
  projects.setActiveProjectId("project");
  await projects.flushPendingProjectWrites();
});

afterEach(async () => {
  await projects.flushPendingProjectWrites();
  projects.setActiveProjectId(null);
  uninstallOpfsShim();
  uninstallLocalStorageShim();
});

const ocrBlock = (n: number, text: string): PaperPage["blocks"][number] => ({ id: `p${n}-o0`, text, bbox: [72, 100, 400, 14], origin: "ocr", confidence: 50 });
const localPage = (n: number): PaperPage => ({
  page: n, width: 612, height: 792, rotation: 0, blocks: [ocrBlock(n, `Learning rate of page ${n} is le-3`)], needsOcr: false, warnings: [],
  scan: { chars: 0, imageCoverage: 1, textQuality: 1, dpi: 200, reason: "no-text" }, ocr: { engine: "tesseract.js", engineVersion: "5", languages: ["eng"], dpi: 200, meanConfidence: 50, at: 1 },
});

async function storeSource(pages: PaperPage[]) {
  const pdf = new File([PDF_BYTES], "scan.pdf", { type: "application/pdf" });
  const stored = (await opfs.putBlob("project", pdf)).hash;
  const parsedHash = await storage.storePages("project", "paper-1", pages);
  const { ocrDiagnostics, documentOcrState } = await import("@/lib/research/ingestion/ocrPages");
  const document: PaperDocument = {
    schemaVersion: 1, id: "paper-1", projectId: "project", hash: await hash.sha256(PDF_BYTES), blobHash: stored, parsedHash,
    filename: "scan.pdf", source: "pdf", sourceInput: "scan.pdf", arxivId: null, title: "A scanned paper", authors: [], size: PDF_BYTES.length, pageCount: pages.length,
    parserVersion: "1", status: "ready", diagnostics: ocrDiagnostics(pages), ocr: documentOcrState(pages), createdAt: 1,
  };
  await repository.saveDocument(document);
  let session = await repository.createSession("project", "Session");
  session = await repository.updateSession(session, { assignments: [{ documentId: document.id, role: "primary", included: true, parentId: null }] });
  session = await repository.updateSession(session, { latestSpecId: "spec-old", state: "spec_ready" });
  return { document, session };
}

/** A renderer whose "JPEG" is `size` bytes, so the size rules can be tried. */
function renderer(size: (call: number, options?: RenderOptions) => number = () => 1000) {
  const calls: { page: number; dpi: number; options?: RenderOptions }[] = [];
  let destroyed = 0;
  const value: PageRenderer = {
    pageCount: 99,
    async renderPage(page, dpi, _signal, options): Promise<RenderedPage> {
      calls.push({ page, dpi, options });
      return { image: new Blob([new Uint8Array(size(calls.length, options)).fill(0xff)]), pixelsPerUnit: dpi / 72, width: 100, height: 100 };
    },
    async destroy() { destroyed++; },
  };
  return { value, calls, destroyed: () => destroyed };
}

type Reader = NonNullable<Parameters<typeof vision.visionDocument>[2]["read"]>;
const answer = (n: number) => `Learning rate of page ${n} is 1e-3`;
const okReader = (log: { page: number; hint: string; bytes: number }[] = []): Reader => async (page, image, hint) => {
  log.push({ page, hint, bytes: Buffer.from(image.data, "base64").length });
  return { text: answer(page), provider: "anthropic", model: "a-vision-model" };
};

const run = (r: ReturnType<typeof renderer>, read: Reader, extra: Partial<Parameters<typeof vision.visionDocument>[2]> = {}) =>
  vision.visionDocument("project", "paper-1", { signal: new AbortController().signal, sessionId: "session", pages: [1], openRenderer: async () => r.value, read, ...extra });
const documentNow = async () => (await repository.listDocuments("project")).find((d) => d.id === "paper-1")!;
const pagesNow = async () => storage.loadPages(await documentNow());

describe("visionDocument", () => {
  it("sends each chosen page as a JPEG with the local reading as the hint, and makes model blocks of the replies", async () => {
    await storeSource([localPage(1), localPage(2), localPage(3)]);
    const r = renderer();
    const sent: { page: number; hint: string; bytes: number }[] = [];
    const summary = await run(r, okReader(sent), { pages: [1, 3] });

    expect(summary).toEqual({ read: 2, failed: [] });
    expect(sent.map((s) => s.page).sort()).toEqual([1, 3]); // page 2 was not chosen, so it was not sent
    expect(sent.find((s) => s.page === 1)!.hint).toBe("Learning rate of page 1 is le-3");
    expect(sent[0].bytes).toBe(1000);
    expect(r.calls.every((call) => call.options?.format === "jpeg")).toBe(true);
    // About 1800 pixels on the long side: 792 points at (1800 / 792) * 72 dpi.
    expect(r.calls[0].dpi).toBeCloseTo((1800 / 792) * 72, 6);

    const pages = await pagesNow();
    expect(pages[1]).toEqual(localPage(2));
    expect(pages[0].blocks.map((b) => [b.id, b.origin, b.text])).toEqual([["p1-v0", "vision", "Learning rate of page 1 is 1e-3"]]);
    expect(pages[0].blocks[0].bbox).toEqual([72, 100, 400, 14]); // borrowed from the local reading
    expect(pages[0].vision).toMatchObject({ provider: "anthropic", model: "a-vision-model", numbers: 2, differing: 1 }); // the page number agrees, 1e-3 is not what the local engine read (le-3)
    expect(r.destroyed()).toBe(1);
  });

  it("describes the source afterwards, and detaches an analysis made from the old text", async () => {
    const { session } = await storeSource([localPage(1), localPage(2)]);
    await run(renderer(), okReader(), { pages: [1] });
    const document = await documentNow();
    expect(document.ocr).toMatchObject({ pending: 0, read: 2, vision: 1 });
    expect(document.diagnostics).toEqual([
      "1 page was read by OCR (mean confidence 50%). Values read from page images are marked for review.",
      "1 page was read from page images by a-vision-model. Values read from page images are marked for review.",
    ]);
    expect((await repository.getSession(session.id)).latestSpecId).toBeNull();
  });

  it("saves every reply the moment it arrives, and a run that is cancelled is picked up without paying twice", async () => {
    await storeSource([localPage(1), localPage(2), localPage(3), localPage(4)]);
    const abort = new AbortController();
    const first: number[] = [];
    const read: Reader = async (page, _image, _hint, signal) => {
      first.push(page);
      if (page === 3) abort.abort();
      signal.throwIfAborted();
      return { text: answer(page), provider: "anthropic", model: "m" };
    };
    // One lane at a time makes the order of pages certain.
    await expect(run(renderer(), read, { pages: [1, 2, 3, 4], signal: abort.signal })).rejects.toBeTruthy();
    expect((await pagesNow()).every((p) => !p.vision)).toBe(true); // the source itself was not touched

    const second: number[] = [];
    const summary = await run(renderer(), async (page) => { second.push(page); return { text: answer(page), provider: "anthropic", model: "m" }; }, { pages: [1, 2, 3, 4] });
    expect(summary.read).toBe(4);
    // Every page that was answered before the cancel was not asked for again.
    const answered = first.filter((page) => page !== 3);
    for (const page of answered) expect(second).not.toContain(page);
    expect((await pagesNow()).every((p) => !!p.vision)).toBe(true);
  });

  it("stops at once, keeping what was read, when the budget is reached", async () => {
    await storeSource([localPage(1), localPage(2), localPage(3), localPage(4)]);
    const asked: number[] = [];
    const read: Reader = async (page) => {
      asked.push(page);
      if (page >= 2) throw new AIError("BUDGET_EXCEEDED", "Research token/request budget reached.");
      return { text: answer(page), provider: "anthropic", model: "m" };
    };
    await expect(run(renderer(), read, { pages: [1, 2, 3, 4] })).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
    expect(asked.length).toBeLessThan(4); // it did not go on to ask for every remaining page
    expect((await pagesNow()).every((p) => !p.vision)).toBe(true);

    const second: number[] = [];
    await run(renderer(), async (page) => { second.push(page); return { text: answer(page), provider: "anthropic", model: "m" }; }, { pages: [1, 2, 3, 4] });
    expect(second).not.toContain(1); // page 1's reply was saved and paid for
  });

  it("reads the pages it can and names the one it could not", async () => {
    await storeSource([localPage(1), localPage(2), localPage(3)]);
    const read: Reader = async (page) => {
      if (page === 2) throw new AIError("SCHEMA_INVALID", "The model returned no text for this page.");
      return { text: answer(page), provider: "anthropic", model: "m" };
    };
    const summary = await run(renderer(), read, { pages: [1, 2, 3] });
    expect(summary).toEqual({ read: 2, failed: [2] });
    expect((await pagesNow()).map((p) => !!p.vision)).toEqual([true, false, true]);
  });

  it("tries a request again that failed in a way that can pass, and not one that cannot", async () => {
    await storeSource([localPage(1)]);
    let attempts = 0;
    const flaky: Reader = async (page) => {
      if (++attempts < 3) throw new AIError("RATE_LIMITED", "Slow down.", true, 429, 1);
      return { text: answer(page), provider: "anthropic", model: "m" };
    };
    expect((await run(renderer(), flaky)).read).toBe(1);
    expect(attempts).toBe(3);

    await storeSource([localPage(1)]);
    let tries = 0;
    const broken: Reader = async () => { tries++; throw new AIError("PROVIDER_FAILED", "Provider request failed (500).", false, 502); };
    await expect(run(renderer(), broken)).rejects.toThrow(/None of the pages/);
    expect(tries).toBe(1);
  });

  it("lowers the quality, then the size, until a page fits the limit, and fails a page that never does", async () => {
    await storeSource([localPage(1)]);
    const big = renderer((call) => (call < 3 ? 3 * 1024 * 1024 : 1000));
    const sent: { page: number; hint: string; bytes: number }[] = [];
    await run(big, okReader(sent));
    expect(big.calls.map((c) => c.options?.quality)).toEqual([0.85, 0.7, 0.55]);
    expect(sent[0].bytes).toBe(1000);

    await storeSource([localPage(1)]);
    const huge = renderer(() => 3 * 1024 * 1024);
    await expect(run(huge, okReader())).rejects.toThrow(/None of the pages/);
    expect(huge.calls.length).toBe(9); // three qualities at each of three sizes
    expect(huge.calls[3].dpi).toBeLessThan(huge.calls[0].dpi);
  });

  it("turns the page image before sending it, when asked", async () => {
    await storeSource([localPage(1)]);
    const r = renderer();
    await run(r, okReader(), { turn: 90 });
    expect(r.calls[0].options).toMatchObject({ turn: 90 });
  });

  it("refuses a source whose PDF is not stored, and pages it does not have", async () => {
    const { document } = await storeSource([localPage(1)]);
    await expect(run(renderer(), okReader(), { pages: [7] })).rejects.toThrow(/none of the pages/);
    await repository.saveDocument({ ...document, blobHash: null });
    await expect(run(renderer(), okReader())).rejects.toThrow(/not stored/);
  });

  it("reports progress", async () => {
    await storeSource([localPage(1), localPage(2)]);
    const seen: [string, number, number][] = [];
    await run(renderer(), okReader(), { pages: [1, 2], report: (stage, done, total) => seen.push([stage, done, total]) });
    expect(seen[0]).toEqual(["Preparing the pages", 0, 2]);
    expect(seen.at(-1)).toEqual(["AI reading · page 2 of 2", 2, 2]);
  });
});

describe("the job", () => {
  const ctxFor = (input: Record<string, unknown>) => {
    const logs: unknown[] = [];
    return { logs, ctx: { job: { projectId: "project", input: { module: "research", sessionId: "session", documentId: "paper-1", ...input } }, signal: new AbortController().signal, report: () => {}, log: (...args: unknown[]) => logs.push(args) } as never };
  };
  const allow = async (shareImages: boolean) => {
    const { writeProviderSettings } = await import("@/lib/ai/settings");
    writeProviderSettings({
      version: 2, activeProfileId: "p", preferences: {},
      profiles: [{ id: "p", name: "P", provider: "anthropic", endpoint: "https://api.anthropic.com", model: "m", credentialRef: "p", rememberKey: false, testedAt: null }],
      research: { inheritCopilot: true, maxRequests: 60, maxTokens: 250000, shareImages },
    });
  };

  it("sends nothing when page images are not allowed, or when the run was not confirmed", async () => {
    await storeSource([localPage(1)]);
    const workflow = await import("@/lib/research/workflow");
    await allow(false);
    await expect(workflow.researchOcrJob(ctxFor({ mode: "vision", pages: [1], confirmed: true }).ctx)).rejects.toThrow(/turned off, or this run was not confirmed/);
    await allow(true);
    await expect(workflow.researchOcrJob(ctxFor({ mode: "vision", pages: [1] }).ctx)).rejects.toThrow(/turned off, or this run was not confirmed/);
    await expect(workflow.researchOcrJob(ctxFor({ mode: "vision", pages: [], confirmed: true }).ctx)).rejects.toThrow(/No pages were chosen/);
  });

  it("needs only the confirmation for a reader that keeps the page on this computer, and a connected server for one", async () => {
    await storeSource([localPage(1)]);
    const workflow = await import("@/lib/research/workflow");
    await allow(false);
    await expect(workflow.researchOcrJob(ctxFor({ mode: "vision", reader: "computer", pages: [1] }).ctx)).rejects.toThrow(/was not confirmed/);
    await expect(workflow.researchOcrJob(ctxFor({ mode: "vision", reader: "computer", pages: [1], confirmed: true }).ctx)).rejects.toThrow(/No model on this computer is connected/);
  });
});
