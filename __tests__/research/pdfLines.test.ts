// Reading a PDF's lines (lib/dataHub/parse/pdfDocument.ts), and keeping an experiment whose network was not read completely (reconciliation and the compiler). Both found on real papers.

import { describe, expect, it } from "vitest";
import { orderTextItems, type PositionedText } from "@/lib/dataHub/parse/pdfDocument";
import { compileProject } from "@/lib/research/generation/compile";
import { reconcile } from "@/lib/research/reconciliation/merge";
import { bestNetworks } from "@/lib/research/extraction/chunks";
import type { ExtractionRecord, PaperDocument, ResearchSession } from "@/lib/research/types";

const item = (str: string, x: number, y: number, width: number): PositionedText => ({ str, transform: [1, 0, 0, 1, x, y], width, height: 10 });
const order = (items: PositionedText[]) => orderTextItems(items, 612).map((i) => i.str);

describe("the order a page is read in", () => {
  it("reads a one-column page row by row, even with a table in its middle", () => {
    // Ten full lines of text, then a table of methods and numbers on either side of the centre.
    const text = Array.from({ length: 10 }, (_, i) => item(`line ${i}`, 108, 700 - i * 12, 396));
    const table = Array.from({ length: 10 }, (_, i) => [item(`method ${i}`, 160, 500 - i * 12, 90), item(`${i}.5%`, 400, 500 - i * 12, 30)]).flat();
    expect(order([...text, ...table]).slice(10, 14)).toEqual(["method 0", "0.5%", "method 1", "1.5%"]);
  });

  it("still reads two columns one after the other", () => {
    const left = Array.from({ length: 12 }, (_, i) => item(`L${i}`, 50, 700 - i * 12, 230));
    const right = Array.from({ length: 12 }, (_, i) => item(`R${i}`, 320, 700 - i * 12, 230));
    expect(order(left.flatMap((l, i) => [l, right[i]])).slice(0, 3)).toEqual(["L0", "L1", "L2"]);
  });
});

const record = (stage: string, experiments: ExtractionRecord["data"]["experiments"], facts: ExtractionRecord["data"]["facts"] = []): ExtractionRecord => ({ id: `${stage}-${experiments.map((e) => e.id).join("")}-${experiments[0]?.operations.length ?? 0}`, projectId: "project", sessionId: "session", documentId: "paper", stage, fingerprint: "0".repeat(64), provider: "test", model: "test", createdAt: 1, data: { title: "", authors: [], experiments, facts, figures: [], diagnostics: [] } });
const experiment = (id: string, inputShape: number[], kinds: string[]): ExtractionRecord["data"]["experiments"][number] => {
  const evidence = [{ documentId: "paper", documentHash: "1".repeat(64), page: 1, blockId: "b", start: 0, end: 1, quote: "x", method: "text" as const }];
  const operations = kinds.map((kind, i) => ({ id: `op${i + 1}`, kind, inputs: [i ? `op${i}` : "input"], params: kind === "dense" ? [{ name: "units", valueJson: "3" }] : [], evidence }));
  return { id, title: id, task: "tabular_classification", inputShape, layout: "NC", outputId: operations.at(-1)?.id ?? "", output: "logits", operations, datasetName: "", datasetVersion: "", protocol: "", preprocessing: "" };
};
const session = { id: "session", projectId: "project", title: "Paper", mode: "reproduce", assignments: [{ documentId: "paper", role: "primary", included: true, parentId: null }] } as ResearchSession;
const documents = [{ id: "paper", hash: "1".repeat(64), title: "Paper", arxivId: null }] as PaperDocument[];

describe("a network that was not read completely", () => {
  it("keeps the experiment, after the complete ones, with its settings, and refuses to build it", async () => {
    const rate = { experimentId: "partial", path: "learningRate", valueJson: "0.01", unit: "", evidence: experiment("x", [1], ["dense"]).operations[0].evidence };
    const spec = { ...reconcile(session, documents, [record("inventory", [experiment("partial", [], []), experiment("whole", [], [])], [rate]), record("architecture", [experiment("partial", [], ["dense"]), experiment("whole", [4], ["dense"])])], "pytorch"), hash: "h" };
    expect(spec.experiments.map((e) => e.id)).toEqual(["whole", "partial"]);
    expect(spec.experiments[1].parameters.learningRate.effectiveValue).toBe(0.01);
    expect(spec.assumptions.join(" ")).toMatch(/partial\/architecture: The network was not read completely \(no input size\)\. Generation is blocked\./);
    await expect(compileProject(spec, "partial", "pytorch")).rejects.toThrow("not read completely");
    await expect(compileProject(spec, "whole", "pytorch")).resolves.toBeDefined();
  });

  it("says in the specification what was left out of the model's answers", () => {
    const note = record("architecture", [experiment("whole", [4], ["dense"])]);
    note.data.diagnostics = ["Left out loss 0.23: no line it points at holds that number.", "Something the model remarked."];
    const spec = reconcile(session, documents, [record("inventory", [experiment("whole", [], [])]), note], "pytorch");
    expect(spec.assumptions.filter((a) => a.startsWith("Left out"))).toEqual(["Left out loss 0.23: no line it points at holds that number."]);
    expect(spec.assumptions.join(" ")).not.toContain("remarked");
  });

  it("keeps a paper whose experiments have no network at all", () => {
    const spec = reconcile(session, documents, [record("inventory", [experiment("benchmark", [], [])])], "pytorch");
    expect(spec.experiments).toHaveLength(1);
    expect(spec.assumptions.join(" ")).toMatch(/no input size, no layers/);
  });

  it("takes a local model's fullest reading of each network, not a mix of readings", () => {
    const records = [record("architecture", [experiment("a", [], ["dense", "relu", "dense"])]), record("architecture", [experiment("a", [4], ["dense"]), experiment("b", [], ["relu"])])];
    expect(bestNetworks(records).map((r) => r.data.experiments.map((e) => `${e.id}:${e.operations.length}`))).toEqual([[], ["a:1", "b:1"]]);
  });
});
