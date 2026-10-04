import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ instantiate: vi.fn(), connect: vi.fn(), terminate: vi.fn() }));
vi.mock("@duckdb/duckdb-wasm", () => ({
  ConsoleLogger: class {},
  LogLevel: { WARNING: 1 },
  AsyncDuckDB: class { instantiate = mocks.instantiate; connect = mocks.connect; terminate = mocks.terminate; },
}));
let workers: { terminate: ReturnType<typeof vi.fn> }[];

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  workers = [];
  mocks.instantiate.mockReset().mockResolvedValue(undefined);
  mocks.connect.mockReset().mockResolvedValue({ close: vi.fn() });
  mocks.terminate.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("Worker", class {
    terminate = vi.fn();
    addEventListener = vi.fn();
    removeEventListener = vi.fn();
    constructor() { workers.push(this); }
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("data engine startup", () => {
  it("times out a stalled worker, releases it and permits a fresh retry", async () => {
    mocks.instantiate.mockImplementationOnce(() => new Promise(() => {}));
    const { createEngine } = await import("@/lib/dataHub/engine/duckdb");
    const assertion = expect(createEngine()).rejects.toThrow("startup timed out");
    await vi.advanceTimersByTimeAsync(45_000);
    await assertion;
    expect(workers[0].terminate).toHaveBeenCalled();
    const engine = await createEngine();
    expect(workers).toHaveLength(2);
    await engine.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports a rejected startup and reuses the initialized database after retry", async () => {
    mocks.instantiate.mockRejectedValueOnce(new Error("bad wasm"));
    const { createEngine } = await import("@/lib/dataHub/engine/duckdb");
    await expect(createEngine()).rejects.toThrow("bad wasm");
    await createEngine();
    await createEngine();
    expect(workers).toHaveLength(2);
    expect(mocks.instantiate).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
