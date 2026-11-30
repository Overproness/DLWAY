import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { categoryOf, estimatedCost, getUsage, installDataMeter, recordUsage, resetUsage, totalBytes } from "@/lib/net/dataUsage";
import { DATA_SAVER_KEY, currentDataSaver, getManualDataSaver, setManualDataSaver, subscribeDataSaver } from "@/lib/net/dataSaverSetting";

const OWN = "https://studio.test";
const cat = (url: string) => categoryOf(new URL(url), OWN);

describe("what a request is for", () => {
  it("tells the Studio's own routes apart by path, and well-known hosts by name", () => {
    expect(cat(`${OWN}/api/studio/ai/agent/turn`)).toBe("ai");
    expect(cat(`${OWN}/api/studio/copilot`)).toBe("ai");
    expect(cat(`${OWN}/api/studio/kaggle/datasets/download-range?ownerSlug=a`)).toBe("datasets");
    expect(cat(`${OWN}/api/projects`)).toBe("other");
    expect(cat("https://huggingface.co/datasets/a/b/resolve/main/x.parquet")).toBe("datasets");
    expect(cat("https://huggingface.co/api/models/a/b")).toBe("models");
    expect(cat("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs/dist/tf.min.js")).toBe("libraries");
    expect(cat("https://files.pythonhosted.org/x.whl")).toBe("libraries");
    expect(cat("https://example.org/data.csv")).toBe("other");
  });
});

describe("the meter", () => {
  let dom: JSDOM;
  let calls: string[];
  beforeEach(() => {
    dom = new JSDOM("", { url: `${OWN}/studio` });
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("sessionStorage", dom.window.sessionStorage);
    calls = [];
    dom.window.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("nolength")) return new Response("abc", { status: 200 });
      if (url.includes("missing")) return new Response("x", { status: 404, headers: { "content-length": "999" } });
      return new Response("x".repeat(10), { status: url.includes("range") ? 206 : 200, headers: { "content-length": "1000" } });
    }) as typeof fetch;
    resetUsage(0);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    dom.window.close();
  });

  it("counts the size each response says it has, by what it is for, and leaves the response alone", async () => {
    const stop = installDataMeter();
    const res = await window.fetch("https://huggingface.co/datasets/a/b/resolve/main/x.parquet");
    expect(await res.text()).toBe("x".repeat(10));
    await window.fetch(`${OWN}/api/studio/kaggle/datasets/download-range?x=range`);
    await window.fetch("https://cdn.jsdelivr.net/npm/x");
    expect(getUsage().bytes).toMatchObject({ datasets: 2000, libraries: 1000, ai: 0 });
    expect(totalBytes()).toBe(3000);
    stop();
  });

  it("does not count a failed request, counts a response with no stated size as unsized, and puts fetch back", async () => {
    const before = window.fetch;
    const stop = installDataMeter();
    await window.fetch("https://example.org/missing");
    await window.fetch("https://example.org/nolength");
    expect(totalBytes()).toBe(0);
    expect(getUsage().unsized).toBe(1);
    stop();
    expect(window.fetch).toBe(before);
  });

  it("keeps the count across a reload of the tab, and starts again on Reset", async () => {
    const stop = installDataMeter();
    await window.fetch("https://cdn.jsdelivr.net/npm/x");
    stop();
    // A new page: the module's totals are lost, the session's copy is read back.
    recordUsage("other", 0);
    const stop2 = installDataMeter();
    expect(getUsage().bytes.libraries).toBe(1000);
    resetUsage();
    expect(totalBytes()).toBe(0);
    stop2();
  });

  it("estimates a cost only when there is a price", () => {
    expect(estimatedCost(1024 ** 3, 2)).toBe(2);
    expect(estimatedCost(512 * 1024 * 1024, 4)).toBe(2);
    expect(estimatedCost(1024 ** 3, null)).toBeNull();
    expect(estimatedCost(1024 ** 3, 0)).toBeNull();
    expect(estimatedCost(1024 ** 3, Number.NaN)).toBeNull();
  });
});

describe("the Data saver switch", () => {
  const memory = () => {
    const map = new Map<string, string>();
    return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
  };

  it("follows the browser until the person chooses, and a choice wins either way", () => {
    const storage = memory();
    expect(getManualDataSaver(storage)).toBeNull();
    expect(currentDataSaver(storage, { saveData: true })).toEqual({ active: true, reason: "save-data" });
    expect(currentDataSaver(storage, { effectiveType: "2g" })).toEqual({ active: true, reason: "slow-connection" });
    expect(currentDataSaver(storage, { effectiveType: "4g" })).toEqual({ active: false, reason: null });
    setManualDataSaver(true, storage);
    expect(storage.getItem(DATA_SAVER_KEY)).toBe("on");
    expect(currentDataSaver(storage, { effectiveType: "4g" })).toEqual({ active: true, reason: "manual" });
    setManualDataSaver(false, storage);
    expect(currentDataSaver(storage, { saveData: true })).toEqual({ active: false, reason: null });
    setManualDataSaver(null, storage);
    expect(getManualDataSaver(storage)).toBeNull();
  });

  it("tells a screen when it changes", () => {
    const storage = memory();
    const listener = vi.fn();
    const stop = subscribeDataSaver(listener);
    setManualDataSaver(true, storage);
    setManualDataSaver(null, storage);
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    setManualDataSaver(false, storage);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
