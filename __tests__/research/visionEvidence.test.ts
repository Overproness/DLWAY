// A model's reading and a person's correction as evidence: the first waits to be checked against the page, the second does not.
import { describe, expect, it } from "vitest";
import { readFromImages, markImageReadings } from "@/lib/research/reconciliation/ocrReview";
import { chunkMethod, documentChunks } from "@/lib/research/extraction/chunks";
import { readingNote } from "@/lib/research/extraction/prompts/stages";
import { verifyEvidence } from "@/lib/research/extraction/evidence";
import type { EvidenceRef, Experiment, PaperDocument, PaperPage } from "@/lib/research/types";

const ref = (method: EvidenceRef["method"]): EvidenceRef => ({ documentId: "d", documentHash: "a".repeat(64), page: 1, blockId: "b", start: 0, end: 4, quote: "1e-3", method });
const document = { id: "d", hash: "a".repeat(64), source: "pdf" } as PaperDocument;

describe("which values wait to be checked", () => {
  it("waits for a value read only from images, by OCR or by a model", () => {
    expect(readFromImages([ref("ocr")])).toBe(true);
    expect(readFromImages([ref("vision")])).toBe(true);
    expect(readFromImages([ref("ocr"), ref("vision")])).toBe(true);
  });

  it("does not wait for text a person typed, the PDF's own text, or a value any of those also supports", () => {
    expect(readFromImages([ref("manual")])).toBe(false);
    expect(readFromImages([ref("text")])).toBe(false);
    expect(readFromImages([ref("vision"), ref("text")])).toBe(false);
    expect(readFromImages([])).toBe(false);
  });

  it("marks a reported value supported only by a model's reading as needing review", () => {
    const value = (method: EvidenceRef["method"]) => ({ effectiveValue: 0.001, origin: "reported" as const, status: "accepted" as const, reportedCandidates: [], evidence: [ref(method)], defaultRule: null, derivation: null, overrides: [] });
    const experiment = { id: "e", parameters: { learningRate: value("vision"), batchSize: value("manual") } } as unknown as Experiment;
    const marked = markImageReadings(experiment);
    expect(marked.parameters.learningRate.status).toBe("needs-review");
    expect(marked.parameters.batchSize.status).toBe("accepted");
  });
});

describe("chunks and quotes", () => {
  const page: PaperPage = {
    page: 1, width: 600, height: 800, rotation: 0, needsOcr: false, warnings: [],
    blocks: [
      { id: "b0", text: "The text layer", bbox: [0, 0, 1, 1] },
      { id: "v0", text: "Learning rate 1e-3", bbox: [0, 0, 1, 1], origin: "vision" },
      { id: "m0", text: "Typed: batch 64", bbox: [0, 0, 1, 1], origin: "manual" },
      { id: "o0", text: "OCR: le-3", bbox: [0, 0, 1, 1], origin: "ocr" },
    ],
  };

  it("takes each chunk's method from its block, so a quote must name the right one", () => {
    expect(page.blocks.map((block) => chunkMethod(document, block))).toEqual(["text", "vision", "manual", "ocr"]);
    const chunks = documentChunks(document, [page]);
    expect(chunks.map((c) => c.method)).toEqual(["text", "vision", "manual", "ocr"]);
    const vision = chunks[1];
    const quote = { documentId: "d", documentHash: document.hash, page: 1, blockId: "v0", start: 14, end: 18, quote: "1e-3" };
    expect(() => verifyEvidence({ ...quote, method: "vision" }, chunks)).not.toThrow();
    expect(() => verifyEvidence({ ...quote, method: "ocr" }, chunks)).toThrow(/invalid source quote/);
    expect(() => verifyEvidence({ ...quote, method: "text" }, chunks)).toThrow();
    expect(vision.text.slice(14, 18)).toBe("1e-3");
  });

  it("tells the extraction model about recognition errors only when a batch holds text read from pictures", () => {
    expect(readingNote([{ method: "text" }, { method: "manual" }])).toBe("");
    expect(readingNote([{ method: "vision" }])).toMatch(/recognition errors/);
    expect(readingNote([{ method: "ocr" }])).toMatch(/recognition errors/);
  });
});
