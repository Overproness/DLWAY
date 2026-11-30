// The cut-off chosen in error analysis's threshold explorer reaches Deployment's signature (module plan M13: "Use this threshold" records it on the model).
import "@tensorflow/tfjs";
import { describe, expect, it } from "vitest";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import { shownResult } from "@/lib/deploy/runtime/results";
import { readDecisionThreshold, thresholdForLabels, type DecisionThreshold } from "@/lib/ml/errors/decisionThreshold";
import { trainedArtifact } from "./helpers";

const choice = (patch: Partial<DecisionThreshold> = {}): DecisionThreshold => ({ value: 0.3, positiveClass: "yes", criterion: "f1", evaluationName: "my-model: test", chosenAt: Date.UTC(2026, 10, 29), ...patch });

describe("reading what was recorded", () => {
  it("takes a well-formed choice and nothing else", () => {
    expect(readDecisionThreshold({ decisionThreshold: choice() })?.value).toBe(0.3);
    for (const bad of [null, undefined, {}, { value: 1.5, positiveClass: "yes" }, { value: 0.3 }, { value: "0.3", positiveClass: "yes" }]) expect(readDecisionThreshold({ decisionThreshold: bad })).toBeNull();
    expect(readDecisionThreshold(undefined)).toBeNull();
  });

  it("turns a cut-off for the first class round onto the second", () => {
    expect(thresholdForLabels(choice(), ["no", "yes"])).toBe(0.3);
    expect(thresholdForLabels(choice({ positiveClass: "no" }), ["no", "yes"])).toBe(0.7);
    expect(thresholdForLabels(choice({ positiveClass: "maybe" }), ["no", "yes"])).toBeNull();
  });
});

describe("the signature of a deployed model", () => {
  it("uses the chosen cut-off for a model with one probability, and says so", async () => {
    const artifact = await trainedArtifact("binary");
    const { signature, findings } = resolveSignature({ artifact, metadata: { decisionThreshold: choice() } });
    expect(signature.outputs[0]).toMatchObject({ kind: "binary", labels: ["no", "yes"], threshold: 0.3 });
    expect(findings.find((f) => f.id === "decision-threshold")?.message).toMatch(/0\.30 for “yes” \(the best F1, from my-model: test/);
    // On the page: 0.35 is "yes" with the chosen cut-off, and would have been "no" at 0.50. A page setting still wins.
    const answer = { kind: "binary" as const, name: "prediction", label: "no", confidence: 0.65, probability: 0.35, top: [], scores: { no: 0.65, yes: 0.35 } };
    expect(shownResult(answer, signature.outputs[0], undefined)).toMatchObject({ label: "yes" });
    expect(shownResult(answer, signature.outputs[0], { threshold: 0.5 })).toMatchObject({ label: "no" });
  });

  it("keeps 0.50 and says why when the choice is about another class, or when nothing was chosen", async () => {
    const artifact = await trainedArtifact("binary");
    const other = resolveSignature({ artifact, metadata: { decisionThreshold: choice({ positiveClass: "maybe" }) } });
    expect(other.signature.outputs[0]).toMatchObject({ threshold: 0.5 });
    expect(other.findings.some((f) => f.id === "decision-threshold-class" && f.severity === "warning")).toBe(true);
    const none = resolveSignature({ artifact, metadata: { decisionThreshold: null } });
    expect(none.signature.outputs[0]).toMatchObject({ threshold: 0.5 });
    expect(none.findings.some((f) => f.id.startsWith("decision-threshold"))).toBe(false);
  });

  it("leaves a model with several classes alone", async () => {
    const artifact = await trainedArtifact("softmax");
    const { signature, findings } = resolveSignature({ artifact, metadata: { decisionThreshold: choice() } });
    expect(signature.outputs[0].kind).toBe("classes");
    expect(findings.some((f) => f.id.startsWith("decision-threshold"))).toBe(false);
  });
});
