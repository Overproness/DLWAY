// Opt-in: DLWAY's MQTT client against a real broker (aedes, over WebSocket): logging in, a refused password, wildcards, long messages, messages published at a higher quality of service,
// publishing back, a broker that closes the connection, and a recording made from a topic. Set DLWAY_LIVE_MQTT_BROKER_DIR to a folder with `aedes` and `ws` installed
// (npm install aedes@0.51 ws@8 there; it is deliberately not a dependency of the app).
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectMqtt } from "../../lib/dataHub/streaming/mqtt";
import { connectDevice } from "../../lib/dataHub/streaming/device";
import { Recording } from "../../lib/dataHub/streaming/recording";

const DIR = process.env.DLWAY_LIVE_MQTT_BROKER_DIR;

describe.skipIf(!DIR)("a real MQTT broker", { timeout: 60_000 }, () => {
  /* eslint-disable @typescript-eslint/no-explicit-any -- the broker is loaded from outside the project */
  let aedes: any;
  let server: Server;
  let url = "";
  const publish = (topic: string, payload: string | Uint8Array, qos = 0) => new Promise<void>((resolve, reject) => aedes.publish({ topic, payload: Buffer.from(payload), qos, retain: false }, (error: Error | null) => (error ? reject(error) : resolve())));
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 400 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  };

  beforeAll(async () => {
    const require = createRequire(path.join(DIR!, "package.json"));
    aedes = new (require("aedes").Aedes ?? require("aedes"))();
    aedes.authenticate = (_client: unknown, user: string | undefined, password: Buffer | undefined, done: (error: any, ok: boolean) => void) => {
      if (user === undefined || (user === "ada" && password?.toString() === "lovelace")) return done(null, true);
      const error: any = new Error("bad login");
      error.returnCode = 4;
      done(error, false);
    };
    const { WebSocketServer, createWebSocketStream } = require("ws");
    server = createServer();
    new WebSocketServer({ server }).on("connection", (socket: unknown) => aedes.handle(createWebSocketStream(socket)));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => aedes.close(() => resolve()));
    server.close();
  });

  it("logs in, listens with a wildcard, takes long and quality-1 messages, and publishes back", async () => {
    const client = await connectMqtt({ url, topic: "lab/+/data", username: "ada", password: "lovelace" });
    const got: { topic: string; text: string }[] = [];
    const ended = client.listen((payload, topic) => got.push({ topic, text: new TextDecoder().decode(payload) }));
    await publish("lab/a/data", "x:1");
    await publish("lab/b/data", "y".repeat(5000));
    await publish("lab/c/data", "x:3", 1);
    await publish("lab/a/other", "not for us");
    await until(() => got.length >= 3);
    expect(got.map((m) => [m.topic, m.text.length])).toEqual([["lab/a/data", 3], ["lab/b/data", 5000], ["lab/c/data", 3]]);

    const answers: string[] = [];
    aedes.subscribe("lab/answer", (packet: { payload: Buffer }, done: () => void) => (answers.push(packet.payload.toString()), done()), () => {});
    client.publish("lab/answer", "shake");
    await until(() => answers.length > 0);
    expect(answers).toEqual(["shake"]);
    client.close();
    expect(await ended).toEqual({ reason: "closed" });
  });

  it("is refused with a wrong password", async () => {
    await expect(connectMqtt({ url, topic: "a", username: "ada", password: "wrong" })).rejects.toThrow(/user name or password/);
  });

  it("stays connected across pings, and says when the broker drops it", async () => {
    const client = await connectMqtt({ url, topic: "a", clientId: "dlway-drop", keepAliveSeconds: 1 });
    let over = false;
    const ended = client.listen(() => {}).then((end) => ((over = true), end));
    await new Promise((r) => setTimeout(r, 2200));
    expect(over).toBe(false);
    aedes.clients["dlway-drop"].close();
    expect(await ended).toMatchObject({ reason: "disconnected" });
  });

  it("records a topic into samples", async () => {
    const device = await connectDevice({ kind: "mqtt", options: { url, topic: "board/1" } });
    const recording = new Recording({ session: "mqtt", format: "auto", time: "auto", skipLines: 0 });
    void device.read({ onBytes: (b, at) => recording.push(b, at), onMessage: (t, at) => recording.pushMessage(t, at) });
    for (let i = 0; i < 20; i++) await publish("board/1", JSON.stringify({ ms: i * 10, temp: 20 + i }));
    await until(() => recording.rowCount >= 20);
    await device.close();
    expect(recording.stats()).toMatchObject({ rows: 20, parseErrors: 0, channels: ["ms", "temp"] });
    expect(recording.snapshot().t[19]).toBeCloseTo(0.19, 9);
  });
});
