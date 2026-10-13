import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createEngine: vi.fn(), close: vi.fn() }));
vi.mock("@/lib/dataHub/engine/duckdb", () => ({ createEngine: mocks.createEngine }));

let idleCallbacks: (() => void)[];
const cancelIdleCallback = vi.fn();

function stubBrowser(connection?: { saveData?: boolean; effectiveType?: string }, withIdle = true) {
  vi.stubGlobal("window", withIdle ? { requestIdleCallback: (cb: () => void) => idleCallbacks.push(cb), cancelIdleCallback } : {});
  vi.stubGlobal("navigator", { connection });
}

beforeEach(() => {
  vi.resetModules();
  idleCallbacks = [];
  cancelIdleCallback.mockReset();
  mocks.close.mockReset().mockResolvedValue(undefined);
  mocks.createEngine.mockReset().mockResolvedValue({ close: mocks.close });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("warming the data engine in the background", () => {
  it("waits for the browser to be idle, then starts the engine once however often it is asked", async () => {
    stubBrowser();
    const { warmEngineInBackground } = await import("@/lib/dataHub/engine");
    warmEngineInBackground();
    warmEngineInBackground();
    expect(mocks.createEngine).not.toHaveBeenCalled();
    idleCallbacks.forEach((cb) => cb());
    // the engine module is a dynamic import, so it arrives a moment later
    await vi.waitFor(() => expect(mocks.close).toHaveBeenCalledTimes(1));
    expect(mocks.createEngine).toHaveBeenCalledTimes(1);
  });

  it("starts nothing when the person has asked the browser to save data, or is on a slow connection", async () => {
    const { warmEngineInBackground } = await import("@/lib/dataHub/engine");
    for (const connection of [{ saveData: true }, { effectiveType: "2g" }, { effectiveType: "slow-2g" }]) {
      stubBrowser(connection);
      warmEngineInBackground();
    }
    expect(idleCallbacks).toHaveLength(0);
    expect(mocks.createEngine).not.toHaveBeenCalled();
  });

  it("can be cancelled before it starts", async () => {
    stubBrowser();
    const { warmEngineInBackground } = await import("@/lib/dataHub/engine");
    warmEngineInBackground()();
    expect(cancelIdleCallback).toHaveBeenCalledTimes(1);
  });

  it("falls back to a timer where there is no idle callback", async () => {
    vi.useFakeTimers();
    stubBrowser(undefined, false);
    const { warmEngineInBackground } = await import("@/lib/dataHub/engine");
    warmEngineInBackground();
    expect(mocks.createEngine).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1500);
    expect(mocks.createEngine).toHaveBeenCalledTimes(1);
  });

  it("does nothing on the server", async () => {
    const { warmEngineInBackground } = await import("@/lib/dataHub/engine");
    warmEngineInBackground();
    expect(mocks.createEngine).not.toHaveBeenCalled();
  });

  it("keeps a failed warm-up quiet and lets the next try start again", async () => {
    stubBrowser();
    mocks.createEngine.mockRejectedValueOnce(new Error("offline"));
    const { warmEngineInBackground, warmEngine } = await import("@/lib/dataHub/engine");
    warmEngineInBackground();
    idleCallbacks.forEach((cb) => cb());
    await vi.waitFor(() => expect(mocks.createEngine).toHaveBeenCalledTimes(1));
    // let the failure settle, which is when the next try is allowed to start
    await new Promise((resolve) => setTimeout(resolve, 0));
    await warmEngine();
    expect(mocks.createEngine).toHaveBeenCalledTimes(2);
  });
});
