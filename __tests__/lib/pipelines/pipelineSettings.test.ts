// Pipeline settings: clamped, persisted per browser, and applied by the run engine.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PIPELINE_SETTINGS, normalizePipelineSettings, PIPELINE_SETTING_LIMITS } from "../../../lib/pipelines/settings";

async function fresh() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  return import("../../../lib/pipelines/settings");
}

describe("normalizePipelineSettings", () => {
  it("is the defaults for nothing, for junk, and for a value of the wrong type", () => {
    expect(normalizePipelineSettings(undefined)).toEqual(DEFAULT_PIPELINE_SETTINGS);
    expect(normalizePipelineSettings("nope")).toEqual(DEFAULT_PIPELINE_SETTINGS);
    expect(normalizePipelineSettings({ runsKeptPerPipeline: "many", retryAttempts: NaN, catchUp: 5 })).toEqual(DEFAULT_PIPELINE_SETTINGS);
  });

  it("clamps every number into its range and rounds it", () => {
    const [runsMin, runsMax] = PIPELINE_SETTING_LIMITS.runsKeptPerPipeline;
    expect(normalizePipelineSettings({ runsKeptPerPipeline: 1 }).runsKeptPerPipeline).toBe(runsMin);
    expect(normalizePipelineSettings({ runsKeptPerPipeline: 1e9 }).runsKeptPerPipeline).toBe(runsMax);
    expect(normalizePipelineSettings({ retryAttempts: 99 }).retryAttempts).toBe(5);
    expect(normalizePipelineSettings({ retryAttempts: 0 }).retryAttempts).toBe(1);
    expect(normalizePipelineSettings({ retryDelaySeconds: 2.6 }).retryDelaySeconds).toBe(3);
    expect(normalizePipelineSettings({ cleanUpKeepsRuns: -4 }).cleanUpKeepsRuns).toBe(1);
  });

  it("keeps good values, and only 'skip' turns catch-up off", () => {
    expect(normalizePipelineSettings({ runsKeptPerPipeline: 120, cleanUpKeepsRuns: 25, retryAttempts: 4, retryDelaySeconds: 10, catchUp: "skip" })).toEqual({ runsKeptPerPipeline: 120, cleanUpKeepsRuns: 25, retryAttempts: 4, retryDelaySeconds: 10, catchUp: "skip", parallelSteps: 1 });
    expect(normalizePipelineSettings({ catchUp: "later" }).catchUp).toBe("once");
  });
});

describe("loading and saving", () => {
  beforeEach(() => vi.resetModules());

  it("uses the defaults until loaded, then what was stored", async () => {
    const first = await fresh();
    expect(first.pipelineSettings()).toEqual(DEFAULT_PIPELINE_SETTINGS);
    await first.savePipelineSettings({ runsKeptPerPipeline: 80, catchUp: "skip" });

    // a new session over the same storage
    vi.resetModules();
    const second = await import("../../../lib/pipelines/settings");
    expect(second.pipelineSettings()).toEqual(DEFAULT_PIPELINE_SETTINGS); // not loaded yet
    expect(await second.loadPipelineSettings()).toMatchObject({ runsKeptPerPipeline: 80, catchUp: "skip", retryAttempts: 3 });
    expect(second.pipelineSettings().runsKeptPerPipeline).toBe(80);
  });

  it("stores and applies the clamped value, and tells subscribers", async () => {
    const s = await fresh();
    const seen: number[] = [];
    const stop = s.subscribePipelineSettings(() => seen.push(s.pipelineSettings().runsKeptPerPipeline));
    const saved = await s.savePipelineSettings({ runsKeptPerPipeline: 100000 });
    expect(saved.runsKeptPerPipeline).toBe(200);
    expect(s.pipelineSettings().runsKeptPerPipeline).toBe(200);
    expect(seen).toEqual([200]);
    stop();
    await s.savePipelineSettings({ runsKeptPerPipeline: 20 });
    expect(seen).toEqual([200]); // unsubscribed
  });

  it("a change merges into what is there, so saving one setting leaves the others", async () => {
    const s = await fresh();
    await s.savePipelineSettings({ retryAttempts: 5 });
    await s.savePipelineSettings({ retryDelaySeconds: 10 });
    expect(s.pipelineSettings()).toMatchObject({ retryAttempts: 5, retryDelaySeconds: 10, runsKeptPerPipeline: 50 });
  });

  it("keeps working when storage is refused: the change still applies for the session", async () => {
    const s = await fresh();
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = undefined;
    vi.resetModules();
    const broken = await import("../../../lib/pipelines/settings");
    await expect(broken.savePipelineSettings({ retryAttempts: 2 })).resolves.toMatchObject({ retryAttempts: 2 });
    expect(broken.pipelineSettings().retryAttempts).toBe(2);
    void s;
  });
});
