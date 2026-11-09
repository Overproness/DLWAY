import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_STREAM_BYTES, MAX_STREAM_LINE, StreamRecords, websocketProblem } from "@/lib/dataHub/streaming/records";
import { hardwareSupport, readStream } from "@/lib/dataHub/streaming/transport";

const encode = (text: string) => new TextEncoder().encode(text);
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("stream framing and preservation", () => {
  it("joins split UTF-8 hardware chunks and flushes the final line", () => {
    const records = new StreamRecords("serial", "jsonl");
    const bytes = encode('{"label":"café","temperature":21}\r\n{"temperature":22}');
    const split = bytes.indexOf(0xc3) + 1;
    records.push(bytes.slice(0, split));
    expect(records.rows).toHaveLength(0);
    records.push(bytes.slice(split));
    expect(records.rows[0]["data.label"]).toBe("café");
    records.flush();
    expect(records.rows).toHaveLength(2);
    expect(records.rows[1]["data.temperature"]).toBe(22);
    expect(records.bytes).toBe(bytes.length);
  });
  it("accepts complete messages without newlines and preserves malformed JSON", () => {
    const records = new StreamRecords("websocket", "jsonl");
    records.push(encode('{"received_at":"device time","nested":{"x":1}}'), true);
    records.push(encode("not JSON"), true);
    expect(records.rows[0]["data.received_at"]).toBe("device time");
    expect(records.rows[0].received_at).toMatch(/^\d{4}-/);
    expect(records.rows[0]["data.nested"]).toBe('{"x":1}');
    expect(records.rows[1]).toMatchObject({ payload: "not JSON", parse_error: true });
    expect(records.parseErrors).toBe(1);
  });
  it("bounds unfinished records and total bytes before allocating more data", () => {
    const records = new StreamRecords("usb", "text");
    records.push(encode("a\n"));
    expect(() => records.push(new Uint8Array(MAX_STREAM_BYTES))).toThrow("20 MB");
    expect(records.rows).toHaveLength(1);
    expect(() => records.push(encode("x".repeat(MAX_STREAM_LINE + 1)))).toThrow("1 MB");
  });
  it("bounds schema growth across records while keeping the original payload", () => {
    const records = new StreamRecords("websocket", "jsonl");
    for (let index = 0; index < 256; index++) records.push(encode(JSON.stringify({ [`field${index}`]: index })), true);
    records.push(encode('{"extraField":257}'), true);
    expect(records.rows[256]).toMatchObject({ payload: '{"extraField":257}', parse_error: true });
    expect(records.rows[256]["data.extraField"]).toBeUndefined();
    expect(records.rows).toHaveLength(257);
  });
  it("allows secure feeds and loopback bridges, refusing credentials and insecure remote feeds", () => {
    expect(websocketProblem("wss://example.com/stream")).toBeNull();
    expect(websocketProblem("ws://localhost:9000/feed")).toBeNull();
    expect(websocketProblem("ws://127.0.0.1:9000/feed")).toBeNull();
    for (const url of ["https://example.com", "ws://remote.example", "wss://user:secret@example.com", "wss://example.com/#fragment"]) expect(websocketProblem(url)).not.toBeNull();
  });
});

class Socket {
  static CLOSING = 2;
  static latest: Socket;
  readyState = 0;
  binaryType = "";
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string | ArrayBuffer }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { wasClean: boolean; code: number }) => void) | null = null;
  close = vi.fn(() => { this.readyState = 3; });
  constructor(readonly url: string) { Socket.latest = this; }
}

describe("stream connections", () => {
  it("cancels and closes a WebSocket, with no callbacks left behind", async () => {
    vi.stubGlobal("WebSocket", Socket);
    const abort = new AbortController();
    const onData = vi.fn();
    const onOpen = vi.fn();
    const done = readStream({ transport: "websocket", url: "wss://example.com" }, { onData, onOpen }, abort.signal);
    const socket = Socket.latest;
    socket.onopen!();
    socket.onmessage!({ data: '{"x":2}' });
    expect(onData).toHaveBeenCalledWith(encode('{"x":2}'), true);
    abort.abort();
    await done;
    expect(onOpen).toHaveBeenCalledOnce();
    expect(socket.close).toHaveBeenCalledOnce();
    expect(socket.onmessage).toBeNull();
  });
  it("times out a connection that never opens", async () => {
    vi.useFakeTimers(); vi.stubGlobal("WebSocket", Socket);
    const result = readStream({ transport: "websocket", url: "wss://example.com" }, { onData: vi.fn(), onOpen: vi.fn() }, new AbortController().signal);
    const assertion = expect(result).rejects.toThrow("15 seconds");
    await vi.advanceTimersByTimeAsync(15000);
    await assertion;
    expect(Socket.latest.close).toHaveBeenCalledOnce();
  });
  it("asks for a Serial port on the click, then cancels the reader and releases the port", async () => {
    const abort = new AbortController();
    const cancelled = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ start(control) { control.enqueue(encode("one\n")); }, cancel: cancelled });
    const port = { readable: stream, open: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined) };
    const requestPort = vi.fn().mockResolvedValue(port);
    vi.stubGlobal("window", { isSecureContext: true });
    vi.stubGlobal("navigator", { serial: { requestPort } });
    const reading = readStream({ transport: "serial", baudRate: 115200 }, { onOpen: vi.fn(), onData: () => abort.abort() }, abort.signal);
    expect(requestPort).toHaveBeenCalledOnce();
    await reading;
    expect(port.open).toHaveBeenCalledWith({ baudRate: 115200 });
    expect(cancelled).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
    expect(port.close).toHaveBeenCalledOnce();
  });
  it("claims only the selected USB interface and closes a pending transfer on stop", async () => {
    const abort = new AbortController();
    let rejectTransfer: (error: Error) => void = () => {};
    const pendingTransfer = new Promise<never>((_, reject) => { rejectTransfer = reject; });
    const device = { configuration: null, open: vi.fn().mockResolvedValue(undefined), close: vi.fn(async () => { rejectTransfer(new Error("Device closed")); }), selectConfiguration: vi.fn().mockResolvedValue(undefined), claimInterface: vi.fn().mockResolvedValue(undefined), releaseInterface: vi.fn().mockResolvedValue(undefined), selectAlternateInterface: vi.fn().mockResolvedValue(undefined), transferIn: vi.fn(() => pendingTransfer) };
    const requestDevice = vi.fn().mockResolvedValue(device);
    vi.stubGlobal("window", { isSecureContext: true });
    vi.stubGlobal("navigator", { usb: { requestDevice } });
    const reading = readStream({ transport: "usb", vendorId: 0x2341, configuration: 1, interfaceNumber: 2, alternateSetting: 0, endpoint: 3, packetSize: 64 }, { onOpen: () => { queueMicrotask(() => abort.abort()); }, onData: vi.fn() }, abort.signal);
    expect(requestDevice).toHaveBeenCalledWith({ filters: [{ vendorId: 0x2341 }] });
    await reading;
    expect(device.claimInterface).toHaveBeenCalledWith(2);
    expect(device.transferIn).toHaveBeenCalledWith(3, 64);
    expect(device.releaseInterface).toHaveBeenCalledWith(2);
    expect(device.close).toHaveBeenCalled();
  });
  it("reports unsupported browsers and does not open anything after permission is denied", async () => {
    vi.stubGlobal("window", { isSecureContext: false });
    expect(hardwareSupport("usb")).toContain("HTTPS");
    vi.stubGlobal("window", { isSecureContext: true });
    vi.stubGlobal("navigator", { serial: { requestPort: vi.fn().mockRejectedValue(new DOMException("No port selected", "NotFoundError")) } });
    await expect(readStream({ transport: "serial", baudRate: 9600 }, { onOpen: vi.fn(), onData: vi.fn() }, new AbortController().signal)).rejects.toThrow("No port selected");
  });
});
