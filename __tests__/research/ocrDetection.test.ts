import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { buildPdf, proseLines, scanJpeg, type FixturePage } from "../helpers/scanFixtures";

const BANNER = "Authorized licensed use limited to: Test University. Downloaded on January 1, 2026 from IEEE Xplore. Restrictions apply.";

// pdfjs-dist touches canvas globals when it loads, even for text extraction.
beforeAll(async () => {
  const canvas = await import("@napi-rs/canvas");
  vi.stubGlobal("DOMMatrix", canvas.DOMMatrix);
  vi.stubGlobal("Path2D", canvas.Path2D);
});

async function parse(pages: FixturePage[]) {
  const { parsePdfDocument } = await import("@/lib/dataHub/parse/pdfDocument");
  return parsePdfDocument(buildPdf(pages));
}

describe("page detection on real PDFs", () => {
  it("flags a scan whose only text is a download banner, which a character count alone would pass", async () => {
    const image = await scanJpeg(150);
    const [page] = await parse([{ image, lines: [BANNER], fontSize: 7 }]);
    expect(page.scan!.chars).toBeGreaterThan(100);
    expect(page.scan!.imageCoverage).toBeGreaterThanOrEqual(0.95);
    expect(page.scan!.reason).toBe("scan");
    expect(page.needsOcr).toBe(true);
    expect(page.warnings[0]).toMatch(/scanned image/);
  });

  it("measures the resolution of the scan, so it is read at that resolution", async () => {
    const [page] = await parse([{ image: await scanJpeg(150), lines: [BANNER], fontSize: 7 }]);
    expect(page.scan!.dpi).toBe(150);
    const { ocrDpi } = await import("@/lib/dataHub/parse/ocr/scanMetrics");
    expect(ocrDpi(page.scan)).toBe(150);
  });

  it("flags a picture-only page as having no text", async () => {
    const [page] = await parse([{ image: await scanJpeg(150) }]);
    expect(page.scan!.chars).toBe(0);
    expect(page.scan!.reason).toBe("no-text");
    expect(page.needsOcr).toBe(true);
  });

  it("flags a scan under an invisible OCR layer, however long, and marks that layer as read from a picture", async () => {
    const [page] = await parse([{ image: await scanJpeg(150), lines: proseLines(40), invisible: true }]);
    expect(page.scan!.chars).toBeGreaterThan(1500);
    expect(page.scan!.reason).toBe("hidden-text");
    expect(page.needsOcr).toBe(true);
    expect(page.blocks.length).toBeGreaterThan(0);
    expect(page.blocks.every((b) => b.origin === "ocr")).toBe(true);
    expect(page.warnings[0]).toMatch(/made elsewhere/);
  });

  it("leaves an invisible layer that is over no picture alone", async () => {
    const [page] = await parse([{ lines: proseLines(40), invisible: true }]);
    expect(page.scan!.reason).toBeNull();
    expect(page.blocks.every((b) => b.origin === undefined)).toBe(true);
  });

  it("leaves an ordinary text page alone", async () => {
    const [page] = await parse([{ lines: proseLines(40) }]);
    expect(page.scan!.chars).toBeGreaterThan(1500);
    expect(page.scan!.reason).toBeNull();
    expect(page.scan!.imageCoverage).toBe(0);
    expect(page.needsOcr).toBe(false);
  });

  it("leaves a page with a figure and a few paragraphs alone", async () => {
    const image = await scanJpeg(100);
    const [page] = await parse([{ image, imageShare: 0.5, lines: proseLines(8) }]);
    expect(page.scan!.imageCoverage).toBeCloseTo(0.25, 1);
    expect(page.scan!.reason).toBeNull();
  });

  it("leaves a full text page over a background picture alone", async () => {
    const [page] = await parse([{ image: await scanJpeg(72), lines: proseLines(40) }]);
    expect(page.scan!.reason).toBeNull();
  });

  it("flags a text layer that is not text, however long", async () => {
    const junk = Array.from({ length: 40 }, () => "xkcd qwrt zzzz bcdfg hjklm nprst vwxzq kkkk rrrr tttt wwww");
    const [page] = await parse([{ lines: junk }]);
    expect(page.scan!.chars).toBeGreaterThan(1500);
    expect(page.scan!.textQuality).toBeLessThan(0.5);
    expect(page.scan!.reason).toBe("garbled");
    expect(page.needsOcr).toBe(true);
  });

  it("judges each page of one document on its own", async () => {
    const image = await scanJpeg(150);
    const pages = await parse([{ lines: proseLines(40) }, { image, lines: [BANNER], fontSize: 7 }, { lines: proseLines(40) }, { image }]);
    expect(pages.map((p) => p.scan!.reason)).toEqual([null, "scan", null, "no-text"]);
    expect(pages.map((p) => p.needsOcr)).toEqual([false, true, false, true]);
  });

  it("keeps the text layer's own blocks on a flagged page, for OCR to add to", async () => {
    const [page] = await parse([{ image: await scanJpeg(150), lines: [BANNER], fontSize: 7 }]);
    expect(page.blocks.map((b) => b.text).join(" ")).toContain("IEEE Xplore");
    expect(page.blocks.every((b) => b.origin === undefined)).toBe(true);
  });
});

describe("the textless sample PDF", () => {
  it("is reported as needing OCR, page by page", async () => {
    const { parsePdfDocument } = await import("@/lib/dataHub/parse/pdfDocument");
    const bytes = await readFile("public/samples/research/acceptance-textless.pdf");
    const pages = await parsePdfDocument(new Uint8Array(bytes).buffer);
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      expect(page.scan).toBeDefined();
      expect(page.needsOcr).toBe(page.scan!.reason !== null);
    }
    expect(pages.some((page) => page.needsOcr)).toBe(true);
  });
});
