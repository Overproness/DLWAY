import { describe, it, expect } from "vitest";
import {
  coerceParameterValue,
  extractReferences,
  nextParameterName,
  renameParameterReferences,
  resolvePipeline,
} from "../../../lib/dataHub/transform/parameters";
import { compileSteps } from "../../../lib/dataHub/transform/compileSql";
import * as Session from "../../../lib/dataHub/transform/session";
import type { PipelineStep, PreprocessingPipeline, RecipeParameter } from "../../../lib/ml/preprocessing/types";

function step(id: string, transformId: string, params: Record<string, unknown>): PipelineStep {
  return { id, transformId, params, enabled: true };
}

function pipeline(steps: PipelineStep[], parameters?: RecipeParameter[]): PreprocessingPipeline {
  return { id: "p", name: "clean-v2", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0, parameters };
}

const minAge: RecipeParameter = { name: "min_age", type: "number", default: 18 };

describe("resolvePipeline", () => {
  it("returns the same pipeline object when nothing references a parameter", () => {
    const p = pipeline([step("s1", "column-select", { action: "keep", columns: ["a"] })]);
    const result = resolvePipeline(p, {});
    expect(result.pipeline).toBe(p);
    expect(result.issues).toEqual([]);
  });

  it("keeps the type of a whole-value reference and uses the default when no value is given", () => {
    const p = pipeline([step("s1", "x", { threshold: "{{min_age}}" })], [minAge]);
    expect(resolvePipeline(p).pipeline.steps[0].params.threshold).toBe(18);
    expect(resolvePipeline(p, { min_age: "21" }).pipeline.steps[0].params.threshold).toBe(21);
  });

  it("interpolates embedded references as text, inside nested arrays and objects", () => {
    const p = pipeline(
      [step("s1", "filter-rows", { conditions: [{ column: "{{col}}", operator: "gt", value: "{{min_age}}" }], suffix: "{{col}}_over_{{min_age}}" })],
      [minAge, { name: "col", type: "column", default: "age" }],
    );
    const params = resolvePipeline(p).pipeline.steps[0].params as { conditions: { column: string; value: unknown }[]; suffix: string };
    expect(params.conditions[0]).toEqual({ column: "age", operator: "gt", value: 18 });
    expect(params.suffix).toBe("age_over_18");
    // The template itself is untouched.
    expect((p.steps[0].params as { suffix: string }).suffix).toBe("{{col}}_over_{{min_age}}");
  });

  it("reports an undefined parameter and leaves the reference in place", () => {
    const p = pipeline([step("s1", "x", { threshold: "{{nope}}" })], []);
    const result = resolvePipeline(p);
    expect(result.issues).toEqual([{ stepId: "s1", parameter: "nope", message: "Parameter nope isn't defined in this recipe." }]);
    expect(result.pipeline.steps[0].params.threshold).toBe("{{nope}}");
    expect(result.pipeline.steps[0].validationErrors?.[0].severity).toBe("error");
  });

  it("reports a parameter with no value or an invalid one", () => {
    const noDefault = pipeline([step("s1", "x", { threshold: "{{min_age}}" })], [{ name: "min_age", type: "number" }]);
    expect(resolvePipeline(noDefault).issues[0].message).toBe("Parameter min_age has no value.");
    expect(resolvePipeline(noDefault, { min_age: "abc" }).issues[0].message).toBe("Parameter min_age must be a number.");
  });

  it("feeds SQL folding the same literal a typed value would produce, quotes escaped", () => {
    const template = pipeline(
      [step("s1", "filter-rows", { logic: "AND", conditions: [{ column: "name", operator: "eq", value: "{{who}}" }] })],
      [{ name: "who", type: "string", default: "" }],
    );
    const hostile = "x' OR '1'='1";
    const resolved = resolvePipeline(template, { who: hostile }).pipeline;
    const literal = compileSteps([step("s1", "filter-rows", { logic: "AND", conditions: [{ column: "name", operator: "eq", value: hostile }] })], "t");
    expect(compileSteps(resolved.steps, "t").sql).toBe(literal.sql);
    expect(literal.sql).not.toContain("x' OR");
  });
});

describe("coerceParameterValue", () => {
  it("enforces min, max, booleans and enum options", () => {
    expect(coerceParameterValue({ name: "n", type: "number", min: 0, max: 10 }, 11)).toEqual({ ok: false, message: "Parameter n must be at most 10." });
    expect(coerceParameterValue({ name: "b", type: "boolean" }, "true")).toEqual({ ok: true, value: true });
    expect(coerceParameterValue({ name: "e", type: "enum", options: ["a", "b"] }, "c").ok).toBe(false);
  });
});

describe("references", () => {
  it("lists referencing steps once each and renames references", () => {
    const steps = [step("s1", "x", { a: "{{min_age}}", b: "{{min_age}}+1" }), step("s2", "x", { c: "{{other}}" })];
    expect(extractReferences({ steps })).toEqual({ min_age: ["s1"], other: ["s2"] });
    const renamed = renameParameterReferences(steps, "min_age", "cutoff");
    expect(renamed[0].params).toEqual({ a: "{{cutoff}}", b: "{{cutoff}}+1" });
    expect(renamed[1]).toBe(steps[1]);
  });

  it("picks a free parameter name", () => {
    expect(nextParameterName([{ name: "param", type: "number" }, { name: "param_2", type: "number" }])).toBe("param_3");
  });
});

describe("session parameter actions", () => {
  it("renaming a parameter rewrites steps and carries the session value across", () => {
    let s = Session.createSession({ recipeId: "r", datasetId: "d", baseVersionId: "v", pipeline: pipeline([step("s1", "x", { t: "{{min_age}}" })], [minAge]) });
    s = Session.setParameterValue(s, "min_age", 30);
    s = Session.setParameters(s, [{ ...minAge, name: "cutoff" }], { min_age: "cutoff" });
    expect(s.pipeline.steps[0].params.t).toBe("{{cutoff}}");
    expect(s.parameterValues).toEqual({ cutoff: 30 });
  });

  it("loading a template brings its parameters, fresh step ids and default values", () => {
    const template = pipeline([step("s1", "x", { t: "{{min_age}}" })], [minAge]);
    let s = Session.createSession({ recipeId: "r", datasetId: "d", baseVersionId: "v" });
    s = Session.setParameterValue(s, "stale", 1);
    s = Session.loadTemplate(s, template);
    expect(s.pipeline.parameters).toEqual([minAge]);
    expect(s.pipeline.steps[0].id).not.toBe("s1");
    expect(s.parameterValues).toEqual({});
  });
});
