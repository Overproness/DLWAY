import { afterEach, expect, it, vi } from "vitest";
import type { ExecuteContext } from "@/lib/pipelines/types";
import type { CaptureWebSocketAdapterConfig } from "@/lib/pipelines/adapters/captureWebSocketAdapter";

const mocks = vi.hoisted(() => ({ read: vi.fn(), deliver: vi.fn() }));
vi.mock("@/lib/dataHub/streaming/transport", () => ({ readStream: mocks.read }));
vi.mock("@/lib/pipelines/data/deliverFile", () => ({ deliverFrame: mocks.deliver }));
import { captureWebSocketAdapter } from "@/lib/pipelines/adapters/captureWebSocketAdapter";

const config: CaptureWebSocketAdapterConfig = { projectId: "p", url: "wss://example.com/feed", format: "jsonl", durationSeconds: 2, maxRecords: 2 };
const context = (patch: Partial<CaptureWebSocketAdapterConfig> = {}, signal?: AbortSignal) => ({ config: { ...config, ...patch }, cancellationSignal: signal, onProgress: vi.fn() }) as unknown as ExecuteContext<CaptureWebSocketAdapterConfig>;
afterEach(() => { vi.clearAllMocks(); vi.useRealTimers(); });

it("validates duration, record limits and URL before connecting", async () => {
  expect((await captureWebSocketAdapter.validate(config)).ok).toBe(true);
  for (const patch of [{ durationSeconds: 0 }, { maxRecords: 50001 }, { url: "ws://remote.example" }]) expect((await captureWebSocketAdapter.validate({ ...config, ...patch })).ok).toBe(false);
});

it("stops at the record cap and publishes a reusable partial-window dataset", async () => {
  mocks.read.mockImplementation(async (_config, callbacks, signal) => {
    callbacks.onOpen(); callbacks.onData(new TextEncoder().encode('{"temperature":21}\n{"temperature":22}\n{"temperature":23}'), true);
    expect(signal.aborted).toBe(true);
  });
  mocks.deliver.mockResolvedValue({ ok: true, outputs: {}, diagnostics: [] });
  expect((await captureWebSocketAdapter.execute(context())).ok).toBe(true);
  const output = mocks.deliver.mock.calls[0][1];
  expect(output.completeness).toBe("unknown");
  expect(output.df.rowCount).toBe(2);
  expect(output.df.columns.find((column: { name: string }) => column.name === "data.temperature").values).toEqual([21, 22]);
});

it("ends an idle feed at the duration limit without inventing an empty dataset", async () => {
  vi.useFakeTimers();
  mocks.read.mockImplementation((_config, callbacks, signal) => new Promise<void>(resolve => { callbacks.onOpen(); signal.addEventListener("abort", () => resolve()); }));
  const result = captureWebSocketAdapter.execute(context());
  await vi.advanceTimersByTimeAsync(2000);
  expect(await result).toMatchObject({ ok: false, reason: expect.stringContaining("no records") });
  expect(mocks.deliver).not.toHaveBeenCalled();
});

it("preserves received records with an interruption note", async () => {
  mocks.read.mockImplementation(async (_config, callbacks) => { callbacks.onOpen(); callbacks.onData(new TextEncoder().encode('{"value":1}'), true); throw new Error("Connection lost"); });
  mocks.deliver.mockResolvedValue({ ok: true, outputs: {}, diagnostics: [] });
  await captureWebSocketAdapter.execute(context());
  expect(mocks.deliver.mock.calls[0][1]).toMatchObject({ diagnostics: expect.arrayContaining(["Connection lost"]), df: { rowCount: 1 } });
});

it("does not publish after cancellation", async () => {
  const abort = new AbortController(); abort.abort();
  expect(await captureWebSocketAdapter.execute(context({}, abort.signal))).toMatchObject({ ok: false, reason: "Cancelled." });
  expect(mocks.read).not.toHaveBeenCalled();
});
