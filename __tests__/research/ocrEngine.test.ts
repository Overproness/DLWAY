// The real OCR engine, in Node, on pages with known text: what comes back, and where.
import { createRequire } from "node:module";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildOcrBlocks, type RawBlock } from "@/lib/dataHub/parse/ocr/ocrBlocks";
import { FIXTURE_LINES, PAGE_POINTS, renderTextPage } from "../helpers/scanFixtures";

const require = createRequire(import.meta.url);
type TesseractWorker = Awaited<ReturnType<typeof import("tesseract.js").createWorker>>;
let worker: TesseractWorker;

beforeAll(async () => {
  const { createWorker, OEM, PSM } = require("tesseract.js") as typeof import("tesseract.js");
  // The bundled model, from node_modules: no download, as in the app.
  worker = await createWorker("eng", OEM.LSTM_ONLY, {
    langPath: path.resolve("node_modules/@tesseract.js-data/eng/4.0.0_best_int"),
    gzip: true,
    cacheMethod: "none",
  });
  await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: "1" });
}, 60_000);

afterAll(async () => {
  await worker?.terminate();
});

async function read(dpi: number, lines?: string[]) {
  const { canvas, lineTops } = renderTextPage(dpi, lines);
  const { data } = await worker.recognize(canvas.toBuffer("image/png"), {}, { text: true, blocks: true });
  const built = buildOcrBlocks((data.blocks ?? []) as unknown as RawBlock[], { page: 1, scale: canvas.width / PAGE_POINTS.width });
  return { ...built, lineTops, data };
}

describe("reading a rendered page", () => {
  it("returns the text that was drawn, in one block that keeps its line order", async () => {
    const { blocks } = await read(200);
    const text = blocks.map((block) => block.text).join(" ");
    expect(text).toContain("Adam optimizer");
    expect(text).toContain("batch size is 64");
    expect(text).toContain("50 epochs");
    expect(text.indexOf("Adam")).toBeLessThan(text.indexOf("batch size"));
    expect(text.indexOf("batch size")).toBeLessThan(text.indexOf("50 epochs"));
    expect(blocks.every((block) => block.origin === "ocr")).toBe(true);
  }, 60_000);

  it("reads a clean digit-and-exponent setting correctly in a sans font", async () => {
    const { blocks } = await read(200);
    expect(blocks.map((block) => block.text).join(" ")).toMatch(/learning rate is 1e-3/);
  }, 60_000);

  it("is confident about clean text", async () => {
    const { meanConfidence, words } = await read(200);
    expect(words).toBeGreaterThan(15);
    expect(meanConfidence).toBeGreaterThan(85);
  }, 60_000);

  it("puts every box on the page, in the page's own units", async () => {
    const { blocks } = await read(200);
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      const [x, y, w, h] = block.bbox;
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x + w).toBeLessThanOrEqual(PAGE_POINTS.width);
      expect(y + h).toBeLessThanOrEqual(PAGE_POINTS.height);
    }
  }, 60_000);

  it("places each line where it was drawn, so a cited line can be marked on the page", async () => {
    const { blocks, lineTops } = await read(200);
    const lines = blocks.flatMap((block) => (block.lines ?? []).map((line) => ({ text: block.text.slice(line.start, line.end), bbox: line.bbox })));
    FIXTURE_LINES.forEach((expected, index) => {
      const found = lines.find((line) => line.text.includes(expected.split(" ").slice(0, 3).join(" ")));
      expect(found, `line ${index + 1}`).toBeDefined();
      const [x, y, w, h] = found!.bbox;
      // Drawn from x = 72 and down from lineTops[index] points; the box has to contain that corner.
      expect(Math.abs(x - 72)).toBeLessThan(6);
      expect(y).toBeLessThan(lineTops[index] + 14);
      expect(y + h).toBeGreaterThan(lineTops[index] + 4);
      expect(w).toBeGreaterThan(100);
    });
  }, 60_000);

  it("gives the same boxes at another resolution, because they are in page units", async () => {
    const a = await read(150);
    const b = await read(250);
    const first = (r: typeof a) => r.blocks[0].lines![0].bbox;
    for (let i = 0; i < 4; i++) expect(Math.abs(first(a)[i] - first(b)[i])).toBeLessThan(5);
  }, 120_000);

  it("finds nothing on a blank page, without failing", async () => {
    const { canvas } = renderTextPage(150, []);
    const { data } = await worker.recognize(canvas.toBuffer("image/png"), {}, { text: true, blocks: true });
    const built = buildOcrBlocks((data.blocks ?? []) as unknown as RawBlock[], { page: 1, scale: canvas.width / PAGE_POINTS.width });
    expect(built.blocks).toEqual([]);
  }, 60_000);

  it("flags the exponent shapes it is known to misread rather than repairing them", async () => {
    // Drawn as the OCR text of a serif font would read: the text stays as read, the range is marked.
    const { blocks } = await read(200, ["The learning rate is le-3 and weight decay is Se-4."]);
    const block = blocks.find((b) => b.text.includes("rate"))!;
    expect(block.text).not.toContain("1e-3");
    const flagged = (block.uncertain ?? []).map(([s, e]) => block.text.slice(s, e));
    expect(flagged.some((token) => /le-3|Ie-3/.test(token))).toBe(true);
  }, 60_000);
});
