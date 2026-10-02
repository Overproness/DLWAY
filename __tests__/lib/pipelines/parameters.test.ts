import { describe, expect, it } from "vitest";
import {
  applyParameterBindings,
  coerceParameterValue,
  configLeaves,
  normalizeParameters,
  parameterFitsLeaf,
  resolveParameterValues,
  resolveRunParameters,
  validateParameterDefinitions,
} from "../../../lib/pipelines/parameters";
import type { PipelineNode, PipelineParameter } from "../../../lib/pipelines/types";

const seed: PipelineParameter = { name: "seed", type: "number", default: 42, integer: true, min: 0, max: 1000 };
const mode: PipelineParameter = { name: "mode", type: "enum", default: "random", options: ["random", "stratified"] };
const title: PipelineParameter = { name: "title", type: "string", default: "iris" };
const flag: PipelineParameter = { name: "flag", type: "boolean", default: false };

const node = (id: string, config: Record<string, unknown>, bindings?: Record<string, string>, operationId = "ml.splitDataset"): PipelineNode => ({
  id,
  operationId,
  operationVersion: 1,
  config: { projectId: "p", ...config },
  inputs: [],
  outputs: [],
  ...(bindings ? { parameterBindings: bindings } : {}),
});

describe("parameter definitions", () => {
  it("are sorted by name for hashing, and nothing at all is nothing", () => {
    expect(normalizeParameters([title, seed, mode])!.map((p) => p.name)).toEqual(["mode", "seed", "title"]);
    expect(normalizeParameters([])).toBeUndefined();
    expect(normalizeParameters(undefined)).toBeUndefined();
  });

  it("accept sound ones", () => {
    expect(validateParameterDefinitions([seed, mode, title, flag])).toEqual([]);
    expect(validateParameterDefinitions(undefined)).toEqual([]);
  });

  it("report each thing wrong, by parameter", () => {
    const problems = validateParameterDefinitions([
      { name: "1bad", type: "string", default: "x" },
      { name: "seed", type: "number", default: 5, min: 10 },
      { name: "seed", type: "number", default: 1.5, integer: true },
      { name: "mode", type: "enum", default: "z", options: ["a", "b"] },
      { name: "none", type: "enum", default: "a", options: [] },
      { name: "dup", type: "enum", default: "a", options: ["a", "a"] },
      { name: "range", type: "number", default: 5, min: 9, max: 1 },
      { name: "flag", type: "boolean", default: "yes" as unknown as boolean },
      { name: "long", type: "string", default: "x".repeat(501) },
    ]);
    const text = problems.join("\n");
    expect(text).toContain("must start with a letter");
    expect(text).toContain('Two parameters are named "seed"');
    expect(text).toContain("below the minimum (10)");
    expect(text).toContain("whole number");
    expect(text).toContain("one of the options");
    expect(text).toContain("at least one option");
    expect(text).toContain("different from each other");
    expect(text).toContain("minimum is above the maximum");
    expect(text).toContain("true or false");
    expect(text).toContain("longer than 500");
  });

  it("are limited in number", () => {
    const many = Array.from({ length: 31 }, (_, i) => ({ name: `p${i}`, type: "string" as const, default: "" }));
    expect(validateParameterDefinitions(many).join(" ")).toContain("at most 30");
  });
});

describe("values", () => {
  it("come from an input box as text, and are held to the parameter's own rules", () => {
    expect(coerceParameterValue(seed, "7")).toEqual({ ok: true, value: 7 });
    expect(coerceParameterValue(seed, 7)).toEqual({ ok: true, value: 7 });
    expect(coerceParameterValue(seed, "")).toMatchObject({ ok: false });
    expect(coerceParameterValue(seed, "abc")).toMatchObject({ ok: false });
    expect(coerceParameterValue(seed, "1.5")).toMatchObject({ ok: false, message: expect.stringContaining("whole number") });
    expect(coerceParameterValue(seed, "-1")).toMatchObject({ ok: false, message: expect.stringContaining("below the minimum") });
    expect(coerceParameterValue(seed, "1001")).toMatchObject({ ok: false, message: expect.stringContaining("above the maximum") });
    expect(coerceParameterValue(seed, Infinity)).toMatchObject({ ok: false });

    expect(coerceParameterValue(flag, "true")).toEqual({ ok: true, value: true });
    expect(coerceParameterValue(flag, false)).toEqual({ ok: true, value: false });
    expect(coerceParameterValue(flag, "yes")).toMatchObject({ ok: false });

    expect(coerceParameterValue(mode, "stratified")).toEqual({ ok: true, value: "stratified" });
    expect(coerceParameterValue(mode, "other")).toMatchObject({ ok: false, message: expect.stringContaining("random, stratified") });

    expect(coerceParameterValue(title, "hello")).toEqual({ ok: true, value: "hello" });
    expect(coerceParameterValue(title, 5)).toMatchObject({ ok: false });
    expect(coerceParameterValue(title, "x".repeat(501))).toMatchObject({ ok: false });
  });

  it("default unless a run overrides them, and unknown names are refused", () => {
    expect(resolveParameterValues([seed, mode], undefined)).toEqual({ ok: true, values: { seed: 42, mode: "random" } });
    expect(resolveParameterValues([seed, mode], { seed: "9" })).toEqual({ ok: true, values: { seed: 9, mode: "random" } });

    const unknown = resolveParameterValues([seed], { sead: 1 });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.issues[0]).toContain('Unknown parameter "sead" (this pipeline has: seed)');

    const none = resolveParameterValues([], { anything: 1 });
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.issues[0]).toContain("has no parameters");

    const bad = resolveParameterValues([seed, mode], { seed: 5000, mode: "x" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.issues).toHaveLength(2);
  });
});

describe("binding parameters to a step's settings", () => {
  it("sets the value, including in nested settings and lists, without touching the original", () => {
    const a = node("a", { randomSeed: 1, output: { name: "x", limit: 3 }, conditions: [{ metric: "accuracy", value: 0.9 }] }, { randomSeed: "seed", "output.name": "title", "conditions.0.value": "threshold" });
    const threshold: PipelineParameter = { name: "threshold", type: "number", default: 0.5 };
    const original = structuredClone(a.config);
    const result = applyParameterBindings([a], [seed, title, threshold], { seed: 7, title: "T", threshold: 0.8 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.nodes[0].config).toEqual({ projectId: "p", randomSeed: 7, output: { name: "T", limit: 3 }, conditions: [{ metric: "accuracy", value: 0.8 }] });
    expect(a.config).toEqual(original); // the stored step is never changed
  });

  it("leaves steps without bindings exactly as they are", () => {
    const plain = node("plain", { randomSeed: 1 });
    const result = applyParameterBindings([plain], [seed], { seed: 7 });
    expect(result.ok && result.nodes[0]).toBe(plain);
  });

  it("lets an enum parameter fill a text setting", () => {
    const result = applyParameterBindings([node("a", { splitMode: "random" }, { splitMode: "mode" })], [mode], { mode: "stratified" });
    expect(result.ok && (result.nodes[0].config as { splitMode: string }).splitMode).toBe("stratified");
  });

  it("refuses what would silently do nothing or the wrong thing", () => {
    const issues = (bindings: Record<string, string>, config: Record<string, unknown> = { randomSeed: 1, splitMode: "random" }, operationId = "ml.splitDataset") => {
      const r = applyParameterBindings([node("a", config, bindings, operationId)], [seed, mode, title], { seed: 7, mode: "random", title: "T" });
      return r.ok ? [] : r.issues;
    };
    expect(issues({ nope: "seed" })[0]).toContain('"nope" isn\'t a setting of this step');
    expect(issues({ "output.deeper": "seed" })[0]).toContain("isn't a setting");
    expect(issues({ randomSeed: "ghost" })[0]).toContain('parameter "ghost", which this pipeline doesn\'t have');
    expect(issues({ randomSeed: "title" })[0]).toContain("holds a number, but the parameter is text");
    expect(issues({ splitMode: "seed" })[0]).toContain("holds text, but the parameter is a number");
    expect(issues({ projectId: "title" })[0]).toContain("can't be set by a parameter");
    expect(issues({ trust: "title" }, { trust: "x" })[0]).toContain("can't be set by a parameter");
    expect(issues({ "__proto__.polluted": "title" })[0]).toContain("isn't a valid setting path");
    expect(issues({ "a b": "title" })[0]).toContain("isn't a valid setting path");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("never lets a parameter decide what code runs", () => {
    const code = { runtime: "javascript", code: "return rows;", params: { limit: 5 } };
    const bind = (path: string) => {
      const r = applyParameterBindings([node("c", code, { [path]: "title" }, "code.runScript")], [title], { title: "x" });
      return r.ok ? null : r.issues[0];
    };
    expect(bind("code")).toContain("decides what code runs");
    expect(bind("runtime")).toContain("decides what code runs");
    expect(bind("params.limit")).toContain("holds a number"); // a value passed to the code is fine to bind (kind still checked)
  });

  it("runs the whole resolution for a run: values, then the steps with them applied", () => {
    const revision = { nodes: [node("a", { randomSeed: 1 }, { randomSeed: "seed" })], parameterSchema: [seed] };
    const ok = resolveRunParameters(revision, { seed: "11" });
    expect(ok.ok && ok.values).toEqual({ seed: 11 });
    expect(ok.ok && (ok.nodes[0].config as { randomSeed: number }).randomSeed).toBe(11);
    expect(resolveRunParameters(revision, { seed: "x" }).ok).toBe(false);
    expect(resolveRunParameters({ nodes: revision.nodes, parameterSchema: undefined }, undefined).ok).toBe(false); // bound to a parameter the pipeline no longer has
  });
});

describe("settings a parameter could replace", () => {
  it("lists a step's numbers, text and true/false values, not the project or trust", () => {
    const leaves = configLeaves(node("a", { trainFraction: 0.7, splitMode: "random", shuffle: true, output: { mode: "dedicated" }, list: [{ value: 3 }], trust: { codeHash: "x", trustedAt: 1 }, skipped: null, big: "x".repeat(300) }));
    expect(leaves.map((l) => `${l.path}:${l.type}`)).toEqual(["trainFraction:number", "splitMode:string", "shuffle:boolean", "output.mode:string", "list.0.value:number"]);
  });

  it("leaves out what decides what code runs", () => {
    const leaves = configLeaves(node("c", { runtime: "javascript", code: "return rows;", timeoutSec: 30, params: { limit: 5 } }, undefined, "code.runScript"));
    expect(leaves.map((l) => l.path)).toEqual(["timeoutSec", "params.limit"]);
  });

  it("says which parameters fit which setting", () => {
    expect(parameterFitsLeaf(seed, { type: "number" })).toBe(true);
    expect(parameterFitsLeaf(seed, { type: "string" })).toBe(false);
    expect(parameterFitsLeaf(mode, { type: "string" })).toBe(true);
    expect(parameterFitsLeaf(flag, { type: "boolean" })).toBe(true);
    expect(parameterFitsLeaf(title, { type: "boolean" })).toBe(false);
  });
});
