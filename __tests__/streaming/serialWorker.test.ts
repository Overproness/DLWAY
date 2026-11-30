// Reading a USB port in a worker. The REAL worker script (public/serial-worker.js) is run here, in a sandbox that stands in for a worker's global scope, against a fake serial port; the page's half
// (device.ts) talks to it through the same messages a browser would carry. What cannot be checked here is a browser's own worker and a real board; what can is every message between the two halves,
// the order the bytes arrive in, and every way the worker can decline before it opens anything.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectDevice, setSerialWorkerFactoryForTests, type DeviceConfig, type DeviceEnd, type SerialWorkerLike } from "../../lib/dataHub/streaming/device";

const SCRIPT = fs.readFileSync(path.join(process.cwd(), "public", "serial-worker.js"), "utf8");
const enc = new TextEncoder();
const dec = new TextDecoder();

/** A port the fake browser can plug in, feed bytes to and pull out. Its reader behaves like a stream reader: chunks come out in order, an error can be thrown into it, cancel ends it. */
class FakePort {
  opens = 0;
  closes = 0;
  openedWith: Record<string, unknown> | null = null;
  failOpen: Error | null = null;
  writes: string[] = [];
  readable: { getReader(): unknown } | null = null;
  writable: { getWriter(): unknown } | null = null;
  private queue: ({ chunk: Uint8Array } | { error: Error })[] = [];
  private waiting: ((result: { done: boolean; value?: Uint8Array }) => void) | null = null;
  private waitingReject: ((error: Error) => void) | null = null;
  private cancelled = false;
  constructor(readonly ids: { usbVendorId: number; usbProductId: number } = { usbVendorId: 0x2341, usbProductId: 0x0043 }) {}
  getInfo() {
    return this.ids;
  }
  async open(options: Record<string, unknown>) {
    this.opens++;
    if (this.failOpen) throw this.failOpen;
    this.openedWith = options;
    this.cancelled = false;
    this.readable = {
      getReader: () => ({
        read: () => {
          const next = this.queue.shift();
          if (next && "error" in next) return Promise.reject(next.error);
          if (next) return Promise.resolve({ done: false, value: next.chunk });
          if (this.cancelled) return Promise.resolve({ done: true });
          return new Promise((resolve, reject) => {
            this.waiting = resolve;
            this.waitingReject = reject;
          });
        },
        releaseLock: () => {},
        cancel: async () => {
          this.cancelled = true;
          this.waiting?.({ done: true });
          this.waiting = null;
        },
      }),
    };
    this.writable = { getWriter: () => ({ write: async (bytes: Uint8Array) => void this.writes.push(dec.decode(bytes)), releaseLock: () => {} }) };
  }
  async close() {
    this.closes++;
  }
  setSignals = vi.fn(async () => {});
  /** The board prints something. */
  print(text: string) {
    const chunk = enc.encode(text);
    if (this.waiting) {
      const resolve = this.waiting;
      this.waiting = null;
      resolve({ done: false, value: chunk });
    } else this.queue.push({ chunk });
  }
  /** The port reports an error while reading. */
  glitch(error: Error) {
    if (this.waitingReject) {
      const reject = this.waitingReject;
      this.waiting = null;
      this.waitingReject = null;
      reject(error);
    } else this.queue.push({ error });
  }
}

class FakeSerial {
  listeners = new Map<string, ((event: unknown) => void)[]>();
  constructor(public ports: FakePort[], public chosen: FakePort | null = ports[0] ?? null) {}
  async getPorts() {
    return this.ports;
  }
  async requestPort() {
    if (!this.chosen) throw Object.assign(new Error("No port selected by the user."), { name: "NotFoundError" });
    return this.chosen;
  }
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  removeEventListener() {}
  unplug(port: FakePort) {
    for (const listener of this.listeners.get("disconnect") ?? []) listener({ target: port });
  }
}

/** The worker: the real script run against a serial API of its own (or none), joined to the page by messages. */
function workerFactoryFor(serialForWorker: FakeSerial | null, log: { terminated: number; sent: Record<string, unknown>[] }): () => SerialWorkerLike {
  return () => {
    const scope: { postMessage: (message: unknown, transfer?: unknown[]) => void; navigator: unknown; onmessage: ((event: { data: unknown }) => void) | null } = {
      postMessage: (message) => queueMicrotask(() => worker.onmessage?.({ data: message })),
      navigator: serialForWorker ? { serial: serialForWorker } : {},
      onmessage: null,
    };
    const context = vm.createContext({ self: scope, Date, TextEncoder, setTimeout, clearTimeout, Promise });
    vm.runInContext(SCRIPT, context);
    const worker: SerialWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage: (message) => {
        log.sent.push(message as Record<string, unknown>);
        queueMicrotask(() => scope.onmessage?.({ data: structuredClone(message) }));
      },
      terminate: () => void log.terminated++,
    };
    return worker;
  };
}

const settings = { baudRate: 115200, dataBits: 8 as const, stopBits: 1 as const, parity: "none" as const, flowControl: "none" as const };
const config = (patch: Partial<Extract<DeviceConfig, { kind: "serial" }>> = {}): DeviceConfig => ({ kind: "serial", settings, pick: { mode: "prompt" }, ...patch });
const tick = async (n = 6) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

let log: { terminated: number; sent: Record<string, unknown>[] };

beforeEach(() => {
  log = { terminated: 0, sent: [] };
  vi.stubGlobal("window", { isSecureContext: true });
});
afterEach(() => {
  setSerialWorkerFactoryForTests(undefined);
  vi.unstubAllGlobals();
});

function plug(ports: FakePort[], chosen?: FakePort, workerHasSerial = true) {
  const serial = new FakeSerial(ports, chosen ?? ports[0]);
  vi.stubGlobal("navigator", { serial });
  // The worker sees the same allowed ports the page does.
  setSerialWorkerFactoryForTests(workerFactoryFor(workerHasSerial ? serial : null, log));
  return serial;
}

describe("a port read in a worker", () => {
  it("is opened by the worker, not the page, and hands over the bytes in order with their arrival times", async () => {
    const port = new FakePort();
    plug([port]);
    const connection = await connectDevice(config());
    expect(connection.info.worker).toBe(true);
    expect(connection.info.label).toMatch(/115200 baud/);
    expect(port.opens).toBe(1);
    expect(port.openedWith).toMatchObject({ baudRate: 115200, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none", bufferSize: 65536 });

    // Bytes that come before the page starts reading are kept.
    port.print("a:1\n");
    port.print("a:2\n");
    await tick();
    const got: { text: string; at: number }[] = [];
    const end = connection.read({ onBytes: (bytes, at) => got.push({ text: dec.decode(bytes), at }), onMessage: () => {} });
    await tick();
    port.print("a:3\n");
    await tick();
    expect(got.map((g) => g.text)).toEqual(["a:1\n", "a:2\n", "a:3\n"]);
    expect(got.every((g) => Math.abs(g.at - Date.now()) < 5000)).toBe(true);
    // The arrival time was taken in the worker as each chunk came: it is not later for a later chunk.
    expect(got[0].at).toBeLessThanOrEqual(got[2].at);

    await connection.close();
    expect(await end).toEqual({ reason: "closed" });
    expect(port.closes).toBe(1);
    expect(log.terminated).toBe(1);
  });

  it("writes to the board and sets its signals through the worker, and says when it cannot", async () => {
    const port = new FakePort();
    plug([port]);
    const connection = await connectDevice(config());
    await connection.write("SHAKE\n");
    await connection.write(new Uint8Array([72, 105]));
    expect(port.writes).toEqual(["SHAKE\n", "Hi"]);
    await connection.setSignals({ dataTerminalReady: false });
    expect(port.setSignals).toHaveBeenCalledWith({ dataTerminalReady: false });
    port.setSignals.mockRejectedValueOnce(new Error("not supported"));
    await expect(connection.setSignals({ requestToSend: true })).rejects.toThrow(/not supported/);
    await connection.close();
  });

  it("carries on after a framing error and ends when the board is unplugged", async () => {
    const port = new FakePort();
    const serial = plug([port]);
    const connection = await connectDevice(config());
    const got: string[] = [];
    const end = connection.read({ onBytes: (bytes) => got.push(dec.decode(bytes)), onMessage: () => {} });
    port.print("x:1\n");
    await tick();
    port.glitch(Object.assign(new Error("framing"), { name: "FramingError" }));
    await tick();
    port.print("x:2\n");
    await tick();
    expect(got).toEqual(["x:1\n", "x:2\n"]);
    serial.unplug(port);
    const result: DeviceEnd = await end;
    expect(result).toEqual({ reason: "disconnected", message: expect.stringMatching(/unplugged/) });
    await connection.close();
  });

  it("reads the second of two identical boards when that one was chosen", async () => {
    const first = new FakePort();
    const second = new FakePort();
    plug([first, second], second);
    const connection = await connectDevice(config());
    expect(connection.info.worker).toBe(true);
    expect(first.opens).toBe(0);
    expect(second.opens).toBe(1);
    await connection.close();
  });
});

describe("when the worker cannot take the port, the page reads it as before", () => {
  it("falls back when the worker has no serial API", async () => {
    const port = new FakePort();
    plug([port], port, false);
    const connection = await connectDevice(config());
    expect(connection.info.worker).toBeUndefined();
    expect(port.opens).toBe(1);
    expect(log.terminated).toBe(1);
    const got: string[] = [];
    const end = connection.read({ onBytes: (bytes) => got.push(dec.decode(bytes)), onMessage: () => {} });
    port.print("on the page\n");
    await tick();
    expect(got).toEqual(["on the page\n"]);
    await connection.close();
    expect((await end).reason).toBe("closed");
  });

  it("falls back when the worker cannot find the port, and when there is no worker at all", async () => {
    const port = new FakePort();
    const serial = new FakeSerial([port]);
    vi.stubGlobal("navigator", { serial });
    // The worker is shown an empty list of allowed ports.
    setSerialWorkerFactoryForTests(workerFactoryFor(new FakeSerial([]), log));
    const lost = await connectDevice(config());
    expect(lost.info.worker).toBeUndefined();
    expect(port.opens).toBe(1);
    await lost.close();

    const plain = new FakePort();
    plug([plain]);
    setSerialWorkerFactoryForTests(null);
    const noWorker = await connectDevice(config());
    expect(noWorker.info.worker).toBeUndefined();
    expect(plain.opens).toBe(1);
    await noWorker.close();
  });

  it("reads on the page when the setup says so", async () => {
    const port = new FakePort();
    plug([port]);
    const connection = await connectDevice(config({ worker: false }));
    expect(connection.info.worker).toBeUndefined();
    expect(log.sent).toEqual([]);
    await connection.close();
  });

  it("does not try the page after the worker's open failed: the error is the port's, and it is said once", async () => {
    const port = new FakePort();
    port.failOpen = Object.assign(new Error("Failed to open serial port."), { name: "NetworkError" });
    plug([port]);
    await expect(connectDevice(config())).rejects.toThrow(/Close the Arduino IDE's Serial Monitor/);
    expect(port.opens).toBe(1);
    expect(log.terminated).toBe(1);
  });

  it("does not guess between two identical boards it cannot tell apart", async () => {
    const first = new FakePort();
    const second = new FakePort();
    const stranger = new FakePort();
    // The page was handed a port that is not among the allowed ones (and two boards share its ids): the worker is not asked.
    const serial = new FakeSerial([first, second], stranger);
    vi.stubGlobal("navigator", { serial });
    setSerialWorkerFactoryForTests(workerFactoryFor(serial, log));
    const connection = await connectDevice(config());
    expect(connection.info.worker).toBeUndefined();
    expect(log.sent).toEqual([]);
    expect(stranger.opens).toBe(1);
    await connection.close();
  });
});
