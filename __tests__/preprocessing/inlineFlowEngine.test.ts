// A flow over a dataset the page holds in full (an inline one) runs in the data engine only when a person asked for it (lib/dataHub/engine/index.ts `inlineFlowEngineMinRows`, D-64), and only for
// the datasets whose rows are the version's own: the Dashboard's rule (D-46). This holds the setting and the rule; the engine's run of a flow equal to the page's is
// __tests__/live/prepflowEngine.live.test.ts (the same steps over the same table, once in the page and once in the engine).
import { afterEach, describe, expect, it } from "vitest";
import { INLINE_FLOW_ENGINE_KEY, inlineFlowEngineMinRows } from "../../lib/dataHub/engine";
import { readsInEngine, readsInlineInEngine } from "../../lib/ml/preprocessing/graph/engineSteps";
import type { DataSource } from "../../lib/dataHub/types";

const inline = (extra: Record<string, unknown> = {}, rows = 30_000): DataSource =>
  ({ id: "d", name: "d", access: "inline", versionId: "v1", sourceKind: "csv", headers: ["a"], rows: Array.from({ length: rows }, () => [1]), ...extra }) as unknown as DataSource;

const store = new Map<string, string>();
const fakeStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
Object.defineProperty(globalThis, "localStorage", { value: fakeStorage, configurable: true });

describe("a flow over an inline dataset runs in the engine only when the setting asks", () => {
  afterEach(() => store.clear());

  it("the setting is off until a row count is kept, and a bad value is off", () => {
    expect(inlineFlowEngineMinRows()).toBeNull();
    store.set(INLINE_FLOW_ENGINE_KEY, "20000");
    expect(inlineFlowEngineMinRows()).toBe(20_000);
    store.set(INLINE_FLOW_ENGINE_KEY, "1.9");
    expect(inlineFlowEngineMinRows()).toBe(1);
    for (const bad of ["", "abc", "0", "-5", "NaN", "Infinity"]) {
      store.set(INLINE_FLOW_ENGINE_KEY, bad);
      expect(inlineFlowEngineMinRows(), JSON.stringify(bad)).toBeNull();
    }
  });

  it("an inline dataset of a Data Hub version of at least that many rows is read by the engine; fewer, or another kind of source, is not", () => {
    expect(readsInlineInEngine(inline())).toBe(false);
    store.set(INLINE_FLOW_ENGINE_KEY, "20000");
    expect(readsInlineInEngine(inline())).toBe(true);
    expect(readsInlineInEngine(inline({}, 19_999)), "one row fewer").toBe(false);
    expect(readsInlineInEngine(inline({}, 20_000)), "exactly that many").toBe(true);
    expect(readsInlineInEngine(inline({ versionId: undefined })), "not a version").toBe(false);
    expect(readsInlineInEngine(inline({ queryBacked: true })), "a query's rows").toBe(false);
    expect(readsInlineInEngine(inline({ databaseToken: "t" })), "a live database").toBe(false);
    expect(readsInlineInEngine(inline({ sourceKind: "databaseQuery" })), "a database query").toBe(false);
    expect(readsInlineInEngine(inline({ inlineSpillKey: "k" })), "a table that only previews a larger one").toBe(false);
    expect(readsInlineInEngine(inline({ access: "cursor" })), "a cursor is the engine's already").toBe(false);
    // given the number, the setting is not asked
    expect(readsInlineInEngine(inline(), null)).toBe(false);
    expect(readsInlineInEngine(inline({}, 10), 5)).toBe(true);
  });

  it("a table too big for the page is the engine's whatever the setting says", () => {
    expect(readsInEngine({ ...inline(), access: "cursor", engineRead: true } as unknown as DataSource)).toBe(true);
    expect(readsInEngine(inline())).toBe(false);
  });
});
