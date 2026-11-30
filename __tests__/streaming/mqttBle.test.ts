// The two wireless sources with the radio and the broker stood in for: MQTT's packets and the client's conversation with a broker (refusals, split packets, publishing, a dead line), and
// Bluetooth's choosing, connecting, notifying, writing and dropping out, including the micro:bit, which uses the Nordic UART numbers the other way round.
import { describe, it, expect, afterEach, vi } from "vitest";
import { PACKET, PacketReader, connectMqtt, connectPacket, mqttProblem, packet, publishPacket, readPublish, setMqttSocketFactoryForTests, subscribePacket, type SocketLike } from "../../lib/dataHub/streaming/mqtt";
import { bleProblem, bleUuid, chooseBluetoothDevice, connectBle, setBluetoothForTests, type BleCharacteristic, type BleDevice, type BluetoothLike } from "../../lib/dataHub/streaming/ble";
import { connectDevice } from "../../lib/dataHub/streaming/device";

const text = (s: string) => new TextEncoder().encode(s);

describe("MQTT packets", () => {
  it("builds CONNECT, SUBSCRIBE and PUBLISH as the 3.1.1 specification lays them out", () => {
    expect(Array.from(connectPacket({ clientId: "ab", keepAliveSeconds: 60 }))).toEqual([0x10, 14, 0, 4, 0x4d, 0x51, 0x54, 0x54, 4, 0x02, 0, 60, 0, 2, 0x61, 0x62]);
    const withLogin = connectPacket({ clientId: "a", username: "u", password: "p", keepAliveSeconds: 30 });
    expect(withLogin[9]).toBe(0xc2); // user name, password, clean session
    expect(Array.from(withLogin.slice(-6))).toEqual([0, 1, 0x75, 0, 1, 0x70]);
    expect(Array.from(subscribePacket(1, "a/b"))).toEqual([0x82, 8, 0, 1, 0, 3, 0x61, 0x2f, 0x62, 0]);
    expect(Array.from(publishPacket("t", text("hi")))).toEqual([0x30, 5, 0, 1, 0x74, 0x68, 0x69]);
  });

  it("reads packets split across messages and several in one message, with lengths over 127", () => {
    const long = publishPacket("t", new Uint8Array(200).fill(65));
    expect(Array.from(long.slice(0, 3))).toEqual([0x30, 0xcb, 0x01]); // 203 as a variable-length number
    const stream = new Uint8Array([...long, ...packet(PACKET.pingresp, 0), ...publishPacket("t", text("x"))]);
    for (const size of [1, 2, 5, 64, 1000]) {
      const reader = new PacketReader();
      const got = [];
      for (let at = 0; at < stream.length; at += size) got.push(...reader.push(stream.slice(at, at + size)));
      expect(got.map((p) => p.type), `pieces of ${size}`).toEqual([PACKET.publish, PACKET.pingresp, PACKET.publish]);
      expect(readPublish(got[0]).payload).toHaveLength(200);
    }
    expect(() => new PacketReader(10).push(long)).toThrow(/up to 10/);
  });

  it("refuses addresses and topics that cannot work", () => {
    const base = { url: "wss://broker.example.com/mqtt", topic: "sensors/+/data" };
    expect(mqttProblem(base)).toBeNull();
    expect(mqttProblem({ ...base, url: "mqtt://broker:1883" })).toMatch(/wss/);
    expect(mqttProblem({ ...base, topic: "" })).toMatch(/topic/);
    expect(mqttProblem({ ...base, topic: "a/#/b" })).toMatch(/#/);
    expect(mqttProblem({ ...base, topic: "a/b+" })).toMatch(/\+/);
    expect(mqttProblem({ ...base, publishTopic: "a/#" })).toMatch(/answers/);
    expect(mqttProblem({ ...base, password: "x" })).toMatch(/user name/);
  });
});

/** A broker on the other end of a pretend socket: answers CONNECT and SUBSCRIBE, and remembers what it was sent. */
class FakeBroker implements SocketLike {
  binaryType = "";
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { code?: number }) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  sent: Uint8Array[] = [];
  closed = false;
  private reader = new PacketReader();
  constructor(readonly options: { connack?: number; suback?: number; silent?: boolean } = {}) {
    setTimeout(() => this.onopen?.(), 0);
  }
  send(data: ArrayBufferView | ArrayBuffer): void {
    const bytes = new Uint8Array(data as Uint8Array);
    this.sent.push(bytes.slice());
    if (this.options.silent) return;
    for (const p of this.reader.push(bytes)) {
      if (p.type === PACKET.connect) this.give(packet(PACKET.connack, 0, new Uint8Array([0, this.options.connack ?? 0])));
      if (p.type === PACKET.subscribe) this.give(packet(PACKET.suback, 0, new Uint8Array([p.body[0], p.body[1], this.options.suback ?? 0])));
    }
  }
  give(bytes: Uint8Array): void {
    queueMicrotask(() => this.onmessage?.({ data: bytes.slice().buffer }));
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    queueMicrotask(() => this.onclose?.({ code: 1000 }));
  }
  types(): number[] {
    return this.sent.map((s) => s[0] >> 4);
  }
}

let broker: FakeBroker;
const use = (options: ConstructorParameters<typeof FakeBroker>[0] = {}) => setMqttSocketFactoryForTests(() => (broker = new FakeBroker(options)));
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("the MQTT client", () => {
  afterEach(() => {
    setMqttSocketFactoryForTests(null);
    vi.useRealTimers();
  });
  const options = { url: "ws://localhost:9001", topic: "sensors/one" };

  it("connects, subscribes, hands over messages (those that came first too) and publishes", async () => {
    use();
    const client = await connectMqtt(options);
    broker.give(publishPacket("sensors/one", text("a:1")));
    await settle();
    const got: string[] = [];
    const ended = client.listen((payload) => got.push(new TextDecoder().decode(payload)));
    broker.give(publishPacket("sensors/one", text("a:2")));
    await settle();
    expect(got).toEqual(["a:1", "a:2"]);
    client.publish("answers", "shake");
    expect(Array.from(broker.sent.at(-1)!)).toEqual(Array.from(publishPacket("answers", text("shake"))));
    client.close();
    expect(await ended).toEqual({ reason: "closed" });
    expect(broker.types().slice(-1)).toEqual([PACKET.disconnect]);
    expect(() => client.publish("answers", "x")).toThrow(/closed/);
  });

  it("acknowledges a message sent with a higher quality of service", async () => {
    use();
    const client = await connectMqtt(options);
    void client.listen(() => {});
    broker.give(packet(PACKET.publish, 0x02, new Uint8Array([0, 1, 0x74, 0, 7, 0x31])));
    await settle();
    expect(Array.from(broker.sent.at(-1)!)).toEqual([0x40, 2, 0, 7]);
    client.close();
  });

  it("says in plain words why a broker refused", async () => {
    use({ connack: 4 });
    await expect(connectMqtt(options)).rejects.toThrow(/user name or password/);
    use({ connack: 5 });
    await expect(connectMqtt(options)).rejects.toThrow(/does not allow this connection/);
    use({ suback: 0x80 });
    await expect(connectMqtt(options)).rejects.toThrow(/does not allow listening/);
    use({ silent: true });
    await expect(connectMqtt(options, 30)).rejects.toThrow(/did not answer/);
  });

  it("ends the recording when the broker goes away, and pings while it is there", async () => {
    use();
    const client = await connectMqtt({ ...options, keepAliveSeconds: 0.04 });
    const ended = client.listen(() => {});
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(broker.types()).toContain(PACKET.pingreq);
    // This broker never answers a ping, so after a while the line counts as dead.
    expect(await ended).toMatchObject({ reason: "disconnected", message: expect.stringMatching(/stopped answering/) });
  });

  it("is a device: lines per message, binary messages as packets, and sending back only with a topic for it", async () => {
    use();
    const device = await connectDevice({ kind: "mqtt", options: { ...options, publishTopic: "answers" } });
    expect(device.canWrite).toBe(true);
    expect(device.info).toMatchObject({ kind: "mqtt", label: "MQTT localhost:9001 · sensors/one" });
    const lines: string[] = [];
    void device.read({ onBytes: () => {}, onMessage: (line) => lines.push(line) });
    broker.give(publishPacket("sensors/one", text("t:1")));
    await settle();
    expect(lines).toEqual(["t:1"]);
    await device.write("shake\n");
    expect(Array.from(broker.sent.at(-1)!)).toEqual(Array.from(publishPacket("answers", text("shake"))));
    await device.close();

    use();
    const binary = await connectDevice({ kind: "mqtt", options, binary: true });
    expect(binary.canWrite).toBe(false);
    const packets: number[][] = [];
    void binary.read({ onBytes: () => {}, onMessage: () => {}, onPacket: (bytes) => packets.push(Array.from(bytes)) });
    broker.give(publishPacket("sensors/one", new Uint8Array([1, 2, 3])));
    await settle();
    expect(packets).toEqual([[1, 2, 3]]);
    await binary.close();
  });
});

// ── Bluetooth ─────────────────────────────────────────────────────────────────────────────────────

class FakeCharacteristic implements BleCharacteristic {
  value: DataView | null = null;
  written: number[][] = [];
  notifying = false;
  private listeners = new Set<() => void>();
  constructor(readonly uuid: string, readonly properties: BleCharacteristic["properties"]) {}
  async startNotifications() {
    this.notifying = true;
  }
  async stopNotifications() {
    this.notifying = false;
  }
  async writeValueWithoutResponse(data: Uint8Array) {
    this.written.push(Array.from(data));
  }
  addEventListener(_type: string, listener: () => void) {
    this.listeners.add(listener);
  }
  removeEventListener(_type: string, listener: () => void) {
    this.listeners.delete(listener);
  }
  notify(bytes: number[]) {
    this.value = new DataView(new Uint8Array(bytes).buffer);
    for (const l of this.listeners) l();
  }
}

function fakeBoard(characteristics: FakeCharacteristic[], options: { name?: string; id?: string; service?: string; failConnect?: boolean } = {}) {
  let gone: (() => void) | null = null;
  const asked: Parameters<BluetoothLike["requestDevice"]>[0][] = [];
  let connected = false;
  const device: BleDevice = {
    id: options.id ?? "dev-1",
    name: options.name ?? "ESP32-sensor",
    gatt: {
      async connect() {
        if (options.failConnect) throw new DOMException("GATT operation failed", "NetworkError");
        connected = true;
        return {
          async getPrimaryService(uuid: string) {
            if (options.service && uuid !== options.service) throw new DOMException("no service", "NotFoundError");
            return { getCharacteristic: async (id: string) => characteristics.find((c) => c.uuid === id)!, getCharacteristics: async () => characteristics };
          },
        };
      },
      disconnect() {
        connected = false;
      },
    },
    addEventListener: (_t, listener) => void (gone = listener),
    removeEventListener: () => void (gone = null),
  };
  const api: BluetoothLike = { requestDevice: async (o) => (asked.push(o), device) };
  setBluetoothForTests(api);
  return { device, asked, drop: () => gone?.(), isConnected: () => connected };
}

const NUS = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const uart = () => [new FakeCharacteristic("6e400002-b5a3-f393-e0a9-e50e24dcca9e", { write: true, writeWithoutResponse: true }), new FakeCharacteristic("6e400003-b5a3-f393-e0a9-e50e24dcca9e", { notify: true })];

describe("Bluetooth", () => {
  afterEach(() => setBluetoothForTests(undefined));

  it("takes short and full UUIDs, and wants a service for a custom board", () => {
    expect(bleUuid("FFE1")).toBe("0000ffe1-0000-1000-8000-00805f9b34fb");
    expect(bleUuid("0x180d")).toBe("0000180d-0000-1000-8000-00805f9b34fb");
    expect(bleUuid(NUS.toUpperCase())).toBe(NUS);
    expect(bleUuid("heart")).toBeNull();
    expect(bleProblem({ profile: "uart" })).toBeNull();
    expect(bleProblem({ profile: "custom" })).toMatch(/service UUID/);
    expect(bleProblem({ profile: "custom", serviceUuid: "180d", notifyUuid: "x" })).toMatch(/not a UUID/);
  });

  it("asks for the board, reads what it notifies, writes in pieces of twenty bytes and lets go", async () => {
    const [rx, tx] = uart();
    const board = fakeBoard([rx, tx], { service: NUS });
    const link = await connectBle({ profile: "uart", namePrefix: "ESP" });
    expect(board.asked[0]).toEqual({ filters: [{ namePrefix: "ESP" }], optionalServices: [NUS] });
    expect(tx.notifying).toBe(true);
    tx.notify([1, 2]); // before anyone listens: kept
    const got: number[][] = [];
    const ended = link.listen((bytes) => got.push(Array.from(bytes)));
    tx.notify([3]);
    expect(got).toEqual([[1, 2], [3]]);
    await link.write(new Uint8Array(45).map((_, i) => i));
    expect(rx.written.map((w) => w.length)).toEqual([20, 20, 5]);
    await link.close();
    expect(await ended).toEqual({ reason: "closed" });
    expect(tx.notifying).toBe(false);
    expect(board.isConnected()).toBe(false);
  });

  it("picks by what a characteristic can do: the micro:bit uses the numbers the other way round", async () => {
    const sends = new FakeCharacteristic("6e400002-b5a3-f393-e0a9-e50e24dcca9e", { indicate: true });
    const hears = new FakeCharacteristic("6e400003-b5a3-f393-e0a9-e50e24dcca9e", { writeWithoutResponse: true });
    fakeBoard([sends, hears], { name: "BBC micro:bit" });
    const link = await connectBle({ profile: "uart" });
    const got: number[] = [];
    void link.listen((bytes) => got.push(...bytes));
    sends.notify([7]);
    await link.write(new Uint8Array([9]));
    expect(got).toEqual([7]);
    expect(hears.written).toEqual([[9]]);
    await link.close();
  });

  it("keeps a chosen device for starting without asking, says when it drops, and explains failures", async () => {
    const [rx, tx] = uart();
    const board = fakeBoard([rx, tx], { id: "chosen-1" });
    expect(await chooseBluetoothDevice({ profile: "uart" })).toEqual({ id: "chosen-1", name: "ESP32-sensor" });
    expect(board.asked).toHaveLength(1);
    const device = await connectDevice({ kind: "bluetooth", settings: { profile: "uart" }, deviceId: "chosen-1" });
    expect(board.asked).toHaveLength(1);
    expect(device.info.label).toBe("Bluetooth · ESP32-sensor");
    const ended = device.read({ onBytes: () => {}, onMessage: () => {} });
    board.drop();
    expect(await ended).toMatchObject({ reason: "disconnected", message: expect.stringMatching(/ESP32-sensor disconnected/) });
    await device.close();

    await expect(connectBle({ profile: "uart" }, "never-chosen")).rejects.toThrow(/Choose the Bluetooth device again/);
    fakeBoard([rx], { service: "0000ffe0-0000-1000-8000-00805f9b34fb" });
    await expect(connectBle({ profile: "uart" })).rejects.toThrow(/does not offer that service/);
    fakeBoard([new FakeCharacteristic("x", { write: true })]);
    await expect(connectBle({ profile: "uart" })).rejects.toThrow(/no characteristic that sends/);
    fakeBoard(uart(), { failConnect: true });
    await expect(connectBle({ profile: "uart" })).rejects.toThrow(/Could not connect to ESP32-sensor/);
  });

  it("returns nothing when the person closes the list, and says when the browser has no Bluetooth", async () => {
    setBluetoothForTests({ requestDevice: async () => Promise.reject(new DOMException("User cancelled", "NotFoundError")) });
    expect(await chooseBluetoothDevice({ profile: "uart" })).toBeNull();
    await expect(connectBle({ profile: "uart" })).rejects.toThrow("No device was chosen.");
    setBluetoothForTests(null);
    await expect(connectBle({ profile: "uart" })).rejects.toThrow(/cannot talk to Bluetooth/);
  });
});
