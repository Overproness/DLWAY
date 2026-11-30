// The "Record from a device" pipeline step: the simulated board on a fake clock, the publishing step replaced by a stand-in.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ExecuteContext } from "@/lib/pipelines/types";
import type { CaptureDeviceAdapterConfig } from "@/lib/pipelines/adapters/captureDeviceAdapter";

const mocks = vi.hoisted(() => ({ deliver: vi.fn(), resolve: vi.fn(), row: vi.fn(), load: vi.fn(), connect: vi.fn(), real: null as null | ((...a: unknown[]) => Promise<unknown>) }));
vi.mock("@/lib/pipelines/data/deliverFile", () => ({ deliverFrame: mocks.deliver }));
vi.mock("@/lib/pipelines/assets/outputDataset", () => ({ resolveOutputDataset: mocks.resolve, getDatasetRow: mocks.row }));
vi.mock("@/lib/pipelines/assets/loadVersionFrame", () => ({ loadVersionFrame: mocks.load }));
vi.mock("@/lib/dataHub/streaming/device", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/dataHub/streaming/device")>();
  mocks.real = original.connectDevice as unknown as (...a: unknown[]) => Promise<unknown>;
  return { ...original, connectDevice: (...args: unknown[]) => mocks.connect(...args) };
});
import { captureDeviceAdapter, DEFAULT_CAPTURE_DEVICE_CONFIG, captureDeviceProblem } from "@/lib/pipelines/adapters/captureDeviceAdapter";
import { recordingToDataFrame } from "@/lib/dataHub/streaming/recordingFrame";
import { Recording } from "@/lib/dataHub/streaming/recording";

const config = (patch: Partial<CaptureDeviceAdapterConfig> = {}): CaptureDeviceAdapterConfig => ({ ...DEFAULT_CAPTURE_DEVICE_CONFIG, projectId: "p", transport: "simulator", scenario: "motion", simulatorRateHz: 50, simulatorClock: true, durationSeconds: 3, append: false, ...patch });
const context = (patch: Partial<CaptureDeviceAdapterConfig> = {}, signal?: AbortSignal, engine?: unknown) =>
  ({ config: config(patch), cancellationSignal: signal, onProgress: vi.fn(), runId: "r1", nodeId: "n1", definitionId: "d1", runtimeServices: { engine } }) as unknown as ExecuteContext<CaptureDeviceAdapterConfig>;

beforeEach(() => {
  vi.useFakeTimers();
  mocks.deliver.mockReset().mockResolvedValue({ ok: true, outputs: {}, diagnostics: [] });
  mocks.resolve.mockReset().mockResolvedValue({ datasetId: "out", created: false });
  mocks.row.mockReset().mockResolvedValue({ currentVersionId: "v1" });
  mocks.load.mockReset();
  mocks.connect.mockReset().mockImplementation((...args: unknown[]) => mocks.real!(...args));
});
afterEach(() => vi.useRealTimers());

it("checks what it can before touching a device", async () => {
  expect((await captureDeviceAdapter.validate(config())).ok).toBe(true);
  expect((await captureDeviceAdapter.validate(config({ durationSeconds: 0 }))).ok).toBe(false);
  expect((await captureDeviceAdapter.validate(config({ maxRecords: 2_000_000 }))).ok).toBe(false);
  expect(captureDeviceProblem(config({ transport: "serial", portKey: undefined }))).toMatch(/Choose the board/);
  expect(captureDeviceProblem(config({ transport: "serial", portKey: "2341:0043" }))).toBeNull();
  expect(captureDeviceProblem(config({ transport: "websocket", url: "ws://example.com" }))).toMatch(/wss/);
  expect(captureDeviceProblem(config({ format: "csv", columns: "" }))).toMatch(/Name the channels/);
  const result = await captureDeviceAdapter.validate(config({ transport: "serial", portKey: undefined }));
  expect(result.ok).toBe(false);
});

it("records for the time asked and publishes the session as a window of a sensor", async () => {
  const run = captureDeviceAdapter.execute(context({ session: "walk {date}", label: "walking" }));
  await vi.advanceTimersByTimeAsync(3200);
  expect((await run).ok).toBe(true);
  expect(mocks.deliver).toHaveBeenCalledTimes(1);
  const published = mocks.deliver.mock.calls[0][1];
  expect(published.completeness).toBe("unknown");
  expect(published.source).toBe("the simulated board");
  expect(published.df.rowCount).toBeGreaterThan(120);
  expect(published.df.rowCount).toBeLessThanOrEqual(151);
  const names = published.df.columns.map((c: { name: string }) => c.name);
  expect(names.slice(0, 4)).toEqual(["session", "seq", "t", "received_at"]);
  expect(names).toEqual(expect.arrayContaining(["ax", "ay", "az", "label"]));
  const session = published.df.columns.find((c: { name: string }) => c.name === "session").values[0] as string;
  expect(session).toMatch(/^walk \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  expect(published.df.columns.find((c: { name: string }) => c.name === "label").values.every((v: unknown) => v === "walking")).toBe(true);
  expect(published.versionLabel).toMatch(/samples at 50 Hz/);
});

it("stops at the sample limit before the time is up", async () => {
  const run = captureDeviceAdapter.execute(context({ maxRecords: 40, durationSeconds: 60 }));
  await vi.advanceTimersByTimeAsync(2500);
  expect((await run).ok).toBe(true);
  expect(mocks.deliver.mock.calls[0][1].df.rowCount).toBe(40);
});

it("reports a board that cannot be opened, and publishes nothing", async () => {
  mocks.connect.mockRejectedValueOnce(new Error("Could not open the port. Close the Arduino IDE's Serial Monitor or any other program using it, then try again."));
  const result = await captureDeviceAdapter.execute(context({ transport: "serial", portKey: "2341:0043" }));
  expect(result).toMatchObject({ ok: false, reason: expect.stringContaining("Serial Monitor") });
  expect(mocks.deliver).not.toHaveBeenCalled();
});

it("a board unplugged part-way keeps what arrived, with a note", async () => {
  let unplug: () => void = () => {};
  mocks.connect.mockResolvedValueOnce({
    info: { kind: "serial", label: "Arduino" },
    canWrite: false,
    hint: () => null,
    read: (cb: { onBytes: (b: Uint8Array, at: number) => void }) => new Promise((resolve) => {
      const timer = setInterval(() => cb.onBytes(new TextEncoder().encode("temp:21,hum:50\n"), Date.now()), 50);
      unplug = () => { clearInterval(timer); resolve({ reason: "disconnected", message: "The board was unplugged. The samples recorded so far are kept." }); };
    }),
    write: async () => {},
    setSignals: async () => {},
    close: async () => { unplug(); },
  });
  const run = captureDeviceAdapter.execute(context({ transport: "serial", portKey: "2341:0043", durationSeconds: 30, settleSeconds: 0 }));
  await vi.advanceTimersByTimeAsync(1500);
  unplug();
  await vi.advanceTimersByTimeAsync(10);
  expect((await run).ok).toBe(true);
  const published = mocks.deliver.mock.calls[0][1];
  expect(published.df.rowCount).toBeGreaterThan(10);
  expect(published.diagnostics.join(" ")).toMatch(/unplugged/);
  expect(published.why).toMatch(/interrupted/);
});

it("a device that says nothing in the time fails with a reason rather than saving an empty dataset", async () => {
  mocks.connect.mockResolvedValueOnce({ info: { kind: "serial", label: "board" }, canWrite: false, hint: () => null, read: () => new Promise((resolve) => setTimeout(() => resolve({ reason: "closed" }), 2900)), write: async () => {}, setSignals: async () => {}, close: async () => {} });
  const run = captureDeviceAdapter.execute(context({ transport: "serial", portKey: "2341:0043" }));
  await vi.advanceTimersByTimeAsync(3100);
  expect(await run).toMatchObject({ ok: false, reason: expect.stringContaining("no readings") });
  expect(mocks.deliver).not.toHaveBeenCalled();
});

it("does nothing when cancelled before it starts", async () => {
  const abort = new AbortController();
  abort.abort();
  expect(await captureDeviceAdapter.execute(context({}, abort.signal))).toMatchObject({ ok: false, reason: "Cancelled." });
  expect(mocks.connect).not.toHaveBeenCalled();
});

it("adds the run as a session under the earlier ones", async () => {
  const earlier = new Recording({ session: "earlier", format: { format: "plotter" }, time: { source: "computer" }, skipLines: 0 });
  earlier.push(new TextEncoder().encode("ax:1,ay:2,az:3\nax:1,ay:2,az:3\n"), 1000);
  mocks.load.mockResolvedValue({ ok: true, df: recordingToDataFrame(earlier.snapshot(), "earlier"), version: {} });
  const run = captureDeviceAdapter.execute(context({ append: true, session: "later" }, undefined, {}));
  await vi.advanceTimersByTimeAsync(3200);
  expect((await run).ok).toBe(true);
  const published = mocks.deliver.mock.calls[0][1];
  const sessions = published.df.columns.find((c: { name: string }) => c.name === "session").values as string[];
  expect(sessions.slice(0, 2)).toEqual(["earlier", "earlier"]);
  expect(sessions[sessions.length - 1]).toBe("later");
  expect(published.diagnostics.join(" ")).toMatch(/2 earlier samples kept/);
  expect(mocks.load).toHaveBeenCalledWith(expect.objectContaining({ projectId: "p" }));
});

it("will not overwrite earlier sessions it cannot read", async () => {
  // Without the data engine the earlier sessions cannot be read, so the run says so instead of replacing them.
  const run = captureDeviceAdapter.execute(context({ append: true }));
  await vi.advanceTimersByTimeAsync(3200);
  expect(await run).toMatchObject({ ok: false, reason: expect.stringContaining("data engine") });
  expect(mocks.deliver).not.toHaveBeenCalled();
});

it("listens to an MQTT topic, with the password read from the secret kept in this browser", async () => {
  const secrets = await import("@/lib/pipelines/data/secrets");
  const read = vi.spyOn(secrets, "readSecret").mockImplementation(async (_project, name) => (name === "broker" ? "lovelace" : undefined));
  const mqtt = { transport: "mqtt" as const, url: "wss://broker.example.com/mqtt", topic: "lab/1", username: "ada", passwordSecret: "broker", durationSeconds: 2 };
  expect((await captureDeviceAdapter.validate(config(mqtt))).ok).toBe(true);
  expect(captureDeviceProblem(config({ ...mqtt, username: undefined }))).toMatch(/user name/);
  expect(captureDeviceProblem(config({ ...mqtt, topic: "" }))).toMatch(/topic/);

  let stop: () => void = () => {};
  mocks.connect.mockResolvedValueOnce({
    info: { kind: "mqtt", label: "MQTT broker.example.com · lab/1" },
    canWrite: false,
    hint: () => null,
    read: (cb: { onMessage: (t: string, at: number) => void }) => new Promise((resolve) => {
      let n = 0;
      const timer = setInterval(() => cb.onMessage(`{"ms": ${n * 100}, "temp": ${20 + n++}}`, Date.now()), 100);
      stop = () => { clearInterval(timer); resolve({ reason: "closed" }); };
    }),
    write: async () => {},
    setSignals: async () => {},
    close: async () => stop(),
  });
  const run = captureDeviceAdapter.execute(context(mqtt));
  await vi.advanceTimersByTimeAsync(2200);
  expect((await run).ok).toBe(true);
  expect(mocks.connect).toHaveBeenCalledWith({ kind: "mqtt", options: { url: mqtt.url, topic: "lab/1", username: "ada", password: "lovelace", publishTopic: undefined } });
  const published = mocks.deliver.mock.calls[0][1];
  expect(published.source).toBe("broker.example.com");
  expect(published.df.rowCount).toBeGreaterThan(10);
  // Neither the password nor the secret's value is part of what is kept with the output.
  expect(JSON.stringify([published.watermark, published.versionLabel, published.diagnostics])).not.toContain("lovelace");

  const missing = await captureDeviceAdapter.execute(context({ ...mqtt, passwordSecret: "gone" }));
  expect(missing).toMatchObject({ ok: false, reason: expect.stringContaining("is not kept in this browser") });
  read.mockRestore();
});

it("records binary frames described in the step", async () => {
  const frame = { format: "binary" as const, frameHeader: "AA", frameFields: "ms:u16, v:u8", transport: "websocket" as const, url: "wss://x.example.com/s", durationSeconds: 1 };
  expect((await captureDeviceAdapter.validate(config(frame))).ok).toBe(true);
  expect(captureDeviceProblem(config({ ...frame, frameFields: "v:u99" }))).toMatch(/not a field/);
  let stop: () => void = () => {};
  mocks.connect.mockResolvedValueOnce({
    info: { kind: "websocket", label: "WebSocket x" },
    canWrite: false,
    hint: () => null,
    read: (cb: { onPacket?: (b: Uint8Array, at: number) => void }) => new Promise((resolve) => {
      cb.onPacket!(new Uint8Array([0xaa, 10, 0, 7, 0xaa, 20, 0, 8]), Date.now());
      stop = () => resolve({ reason: "closed" });
    }),
    write: async () => {},
    setSignals: async () => {},
    close: async () => stop(),
  });
  const run = captureDeviceAdapter.execute(context(frame));
  await vi.advanceTimersByTimeAsync(1200);
  expect((await run).ok).toBe(true);
  const df = mocks.deliver.mock.calls[0][1].df;
  expect(df.columns.find((c: { name: string }) => c.name === "v").values).toEqual([7, 8]);
  expect(df.columns.find((c: { name: string }) => c.name === "t").values).toEqual([0, 0.01]);
});
