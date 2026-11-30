// What a stage shows the model and what it takes back: the source page by page as lines, answers as { blockId, quote }, and the full evidence references rebuilt from the source itself.
// Found by running real papers: a PDF's blocks are its lines, so the old request was several times its own text, and a table's rows were never sent.

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { chunkBatches, documentChunks, retrieveChunks } from "@/lib/research/extraction/chunks";
import { compactEvidenceSchema, completeEvidence, keepToStage, modelSource, validateExtractionEvidence, validateReportedEvidence, verifyEvidence, type SourceChunk } from "@/lib/research/extraction/evidence";
import { extractionSchema, reportedExtractionSchema } from "@/lib/research/schemas";
import type { PaperDocument, PaperPage, ReportedExtraction } from "@/lib/research/types";

const hash = "a".repeat(64);
const line = (blockId: string, text: string, page = 1): SourceChunk => ({ documentId: "paper", documentHash: hash, page, blockId, start: 0, text, method: "text" });
const LINES = [
  line("p1-b0", "We achieve a test error of 8.81%, which surpasses the previous classifica-"),
  line("p1-b1", "tion methods on CIFAR-10."),
  line("p1-b2", "ResNet   20   0.27M   8.75"),
  line("p1-b3", "ResNet 32 0.46M 7.51"),
  line("p1-b4", "runs 8 75 times"),
];
const answer = (...evidence: { blockId: string; quote: string }[]): ReportedExtraction =>
  ({ results: [{ experimentId: "e", metric: "error", split: "test", unit: "percent", averaging: "none", value: 8.75, aggregate: "single", runs: null, spreadKind: "none", spreadValue: 0, variant: "", conditions: "", evidence: evidence as never }], diagnostics: [] });
const completed = (...evidence: { blockId: string; quote: string }[]) => reportedExtractionSchema.parse(completeEvidence(answer(...evidence), LINES));

describe("what the model is shown", () => {
  it("gives each line once, as [blockId, text], page by page", () => {
    const source = modelSource([...LINES, line("p2-b0", "Second page.", 2)]);
    expect(source.map((p) => [p.page, p.method, p.lines.length])).toEqual([[1, "text", 5], [2, "text", 1]]);
    expect(source[0].lines[2]).toEqual(["p1-b2", "ResNet   20   0.27M   8.75"]);
    const sent = JSON.stringify(source);
    expect(sent).not.toContain(hash);
    expect(sent.length).toBeLessThan(LINES.reduce((n, c) => n + c.text.length, 0) * 3);
  });

  it("asks for a blockId and a quote wherever the stored shape has a whole reference", () => {
    for (const schema of [extractionSchema, reportedExtractionSchema]) {
      const wanted = JSON.stringify(compactEvidenceSchema(z.toJSONSchema(schema)));
      expect(wanted).not.toContain("documentHash");
      expect(wanted).not.toContain("$ref");
      expect(wanted).toContain('"required":["blockId","quote"]');
    }
  });

  it("sends whole pages, so a table's rows travel with the words around them", () => {
    const pages: PaperPage[] = [
      { page: 1, width: 1, height: 1, rotation: 0, needsOcr: false, warnings: [], blocks: [{ id: "p1-b0", text: "Introduction to the work.", bbox: [0, 0, 1, 1] }] },
      { page: 2, width: 1, height: 1, rotation: 0, needsOcr: false, warnings: [], blocks: [{ id: "p2-b0", text: "ResNet 20 0.27M 8.75", bbox: [0, 0, 1, 1] }, { id: "p2-b1", text: "Table 6. Classification error.", bbox: [0, 1, 1, 1] }] },
    ];
    const chunks = documentChunks({ id: "paper", hash, source: "pdf" } as PaperDocument, pages);
    expect(retrieveChunks(chunks, "results").map((c) => c.blockId)).toEqual(["p2-b0", "p2-b1"]);
  });
});

describe("what comes back", () => {
  it("puts the whole address on a quote from the line it names, and it verifies", () => {
    const ref = completed({ blockId: "p1-b3", quote: "0.46M 7.51" }).results[0].evidence[0];
    expect(ref).toEqual({ documentId: "paper", documentHash: hash, page: 1, blockId: "p1-b3", method: "text", start: 10, end: 20, quote: "0.46M 7.51" });
    expect(() => verifyEvidence(ref, LINES)).not.toThrow();
  });

  it("splits a sentence that runs over two lines into the exact words of each, hyphen and all", () => {
    const data = completed({ blockId: "p1-b0", quote: "previous classification methods on CIFAR-10." });
    expect(data.results[0].evidence.map((r) => [r.blockId, r.quote])).toEqual([["p1-b0", "previous classifica"], ["p1-b1", "tion methods on CIFAR-10."]]);
    expect(() => validateReportedEvidence(data, LINES)).not.toThrow();
  });

  it("reads other spacing as the same words and stores the source's own", () => {
    const data = completed({ blockId: "p1-b2", quote: "ResNet 20 0.27M 8.75" });
    expect(data.results[0].evidence[0].quote).toBe("ResNet   20   0.27M   8.75");
    expect(() => validateReportedEvidence(data, LINES)).not.toThrow();
  });

  it("moves a quote to its line when the wrong one was named and there is only one", () => {
    expect(completed({ blockId: "p1-b0", quote: "0.46M 7.51" }).results[0].evidence[0].blockId).toBe("p1-b3");
  });

  it("refuses words that are not there, including numbers run together", () => {
    for (const quote of ["a test error of 1.23%", "875", "ResNet 20 0.27M 8.57"]) {
      const data = completed({ blockId: "p1-b4", quote });
      expect(() => validateReportedEvidence(data, LINES), quote).toThrow("invalid source quote");
    }
  });

  it("leaves a reference that already has an address as it was, right or wrong", () => {
    const wrong = { documentId: "paper", documentHash: "b".repeat(64), page: 1, blockId: "p1-b3", method: "text", start: 0, end: 6, quote: "ResNet" };
    const data = completeEvidence({ facts: [{ evidence: [wrong] }] }, LINES) as { facts: { evidence: unknown[] }[] };
    expect(data.facts[0].evidence[0]).toEqual(wrong);
  });

  it("completes an operation's and a fact's evidence in the extraction shape", () => {
    const raw = { title: "", authors: [], figures: [], diagnostics: [], experiments: [], facts: [{ experimentId: "e", path: "learningRate", valueJson: "0.1", unit: "", evidence: [{ blockId: "p1-b1", quote: "CIFAR-10" }] }] };
    const data = extractionSchema.parse(completeEvidence(raw, LINES));
    expect(() => validateExtractionEvidence(data, LINES)).not.toThrow();
  });
});

describe("what a request holds and what is kept of the answer", () => {
  it("never puts more blocks in a request than the server takes", () => {
    const many = Array.from({ length: 1203 }, (_, i) => line(`p1-b${i}`, "0.5"));
    expect(chunkBatches(many).map((batch) => batch.length)).toEqual([500, 500, 203]);
  });

  it("keeps only what the stage was asked for", () => {
    const raw = { experiments: [{ id: "e", operations: [{ id: "op" }] }], facts: [{ path: "x" }], figures: [{ id: "f" }], diagnostics: [] };
    const kept = (stage: string) => keepToStage(stage, raw) as typeof raw;
    expect([kept("inventory").experiments[0].operations, kept("inventory").facts, kept("inventory").figures]).toEqual([[], [], []]);
    expect([kept("architecture").experiments[0].operations.length, kept("architecture").facts]).toEqual([1, []]);
    expect([kept("training").experiments, kept("training").facts.length, kept("training").figures]).toEqual([[], 1, []]);
    expect([kept("data").experiments[0].operations, kept("data").facts.length]).toEqual([[], 1]);
    expect([kept("figures").experiments, kept("figures").facts, kept("figures").figures.length]).toEqual([[], [], 1]);
    expect(raw.experiments[0].operations).toHaveLength(1);
    expect(keepToStage("results", raw)).toBe(raw);
  });
});
