// Several boards in one recording: each board its own connection and samples, labels and markers on all of them at once, one session each in one dataset, a board that drops out while the others
// go on, one that cannot be opened, switching which board is looked at, and the rules the setup form applies (names, the same board twice, a port that has to be chosen beforehand).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Recording } from "../../lib/dataHub/streaming/recording";

const mocks = vi.hoisted(() => ({ save: vi.fn(), connect: vi.fn(), real: null as null | ((...args: unknown[]) => Promise<unknown>), tracked: [] as { name: string; props: unknown }[] }));

vi.mock("@/lib/project-store", () => ({ getActiveProjectId: () => "p1" }));
vi.mock("@/lib/analytics/track", () => ({ track: (name: string, props: unknown) => void mocks.tracked.push({ name, props }) }));
vi.mock("../../lib/dataHub/streaming/recordingSave", () => ({ saveRecordingAsDataset: (...args: unknown[]) => mocks.save(...args) }));
vi.mock("../../lib/dataHub/streaming/device", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../lib/dataHub/streaming/device")>();
  mocks.real = original.connectDevice as unknown as (...args: unknown[]) => Promise<unknown>;
  return { ...original, connectDevice: (...args: Parameters<typeof original.connectDevice>) => mocks.connect(...args) };
});

import { useRecorder, getActiveRecording, setStagingStoreForTests, type StartOptions } from "../../lib/dataHub/streaming/recorderService";
import type { DeviceConfig, DeviceConnection, DeviceEnd } from "../../lib/dataHub/streaming/device";
import { MemoryStagingStore, findRecoverable } from "../../lib/dataHub/streaming/staging";
import { buildStartOptions, defaultSetup, loadSetup, newBoard, saveSetup, type SetupState } from "../../lib/dataHub/streaming/setupModel";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";

const staging = new MemoryStagingStore();

/** A board that prints `x:<n>` every 100 ms until unplugged or closed. */
function board(name: string, options: { silent?: boolean } = {}) {
  const sent: string[] = [];
  let timer: ReturnType<typeof setInterval> | null = null;
  let end: ((value: DeviceEnd) => void) | null = null;
  const stop = (value: DeviceEnd) => {
    if (timer) clearInterval(timer);
    timer = null;
    end?.(value);
    end = null;
  };
  const connection: DeviceConnection = {
    info: { kind: "serial", label: name },
    canWrite: true,
    hint: () => null,
    read: (callbacks) =>
      new Promise((resolve) => {
        end = resolve;
        let n = 0;
        if (!options.silent) timer = setInterval(() => callbacks.onBytes(new TextEncoder().encode(`x:${n++}\n`), Date.now()), 100);
      }),
    write: async (data) => void sent.push(String(data)),
    setSignals: async () => {},
    close: async () => stop({ reason: "closed" }),
  };
  return { connection, sent, unplug: () => stop({ reason: "disconnected", message: "The board was unplugged. The samples recorded so far are kept." }) };
}

const serial = (key: string): DeviceConfig => ({ kind: "serial", settings: { baudRate: 115200, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" }, pick: { mode: "known", key } });

const options = (patch: Partial<StartOptions> = {}): StartOptions => ({
  device: serial("1A86:7523"),
  boardName: "left",
  extra: [{ name: "right", device: serial("2341:0043") }],
  format: "auto",
  time: "auto",
  session: "morning",
  datasetName: "Wrists",
  labels: ["idle", "wave"],
  ...patch,
});

type Saved = { recording: Recording; others?: Recording[]; datasetName: string };

beforeEach(() => {
  vi.useFakeTimers();
  mocks.tracked.length = 0;
  mocks.save.mockReset();
  mocks.save.mockImplementation(async (input: Saved) => ({ datasetId: "ds1", versionId: "v1", datasetName: input.datasetName, session: input.recording.session, rows: input.recording.rowCount, totalRows: input.recording.rowCount, appended: false }));
  mocks.connect.mockReset();
  mocks.connect.mockImplementation((...args: unknown[]) => mocks.real!(...args));
  staging.infos.clear();
  staging.chunks.clear();
  setStagingStoreForTests(staging);
  useRecorder.setState({ phase: "idle", stats: null, saved: null, message: null, screenOpen: false, setupOpen: false, recoverable: [], boards: [], selectedBoard: 0 });
});

afterEach(async () => {
  if (getActiveRecording()) await useRecorder.getState().discard();
  vi.useRealTimers();
  setStagingStoreForTests(undefined);
});

describe("recording two boards at once", () => {
  async function two() {
    const left = board("Arduino left");
    const right = board("Arduino right");
    mocks.connect.mockResolvedValueOnce(left.connection).mockResolvedValueOnce(right.connection);
    await useRecorder.getState().start(options());
    await vi.advanceTimersByTimeAsync(2000);
    return { left, right };
  }

  it("shows each board, labels them together, and saves one session for each in one dataset", async () => {
    await two();
    let state = useRecorder.getState();
    expect(state.boards.map((b) => [b.name, b.deviceLabel, b.ended])).toEqual([["left", "Arduino left", null], ["right", "Arduino right", null]]);
    expect(state.boards.every((b) => b.rows > 5)).toBe(true);
    expect(mocks.tracked).toEqual([{ name: "device_connected", props: { transport: "serial" } }, { name: "device_connected", props: { transport: "serial" } }]);

    useRecorder.getState().setLabel("wave");
    useRecorder.getState().mark("clap");
    await vi.advanceTimersByTimeAsync(1000);
    await useRecorder.getState().stop();

    state = useRecorder.getState();
    expect(state.phase).toBe("saved");
    expect(state.boards).toEqual([]);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    const saved = mocks.save.mock.calls[0][0] as Saved;
    expect(saved.datasetName).toBe("Wrists");
    expect([saved.recording.session, ...saved.others!.map((r) => r.session)]).toEqual(["morning · left", "morning · right"]);
    for (const recording of [saved.recording, ...saved.others!]) {
      const snap = recording.snapshot();
      expect(snap.labels[snap.labelIdx[snap.rows - 1]]).toBe("wave");
      expect(snap.markers).toContain("clap");
    }
    expect(await findRecoverable(staging, "p1")).toEqual([]);
  });

  it("keeps a safekeeping copy for each board", async () => {
    await two();
    await vi.advanceTimersByTimeAsync(2500);
    const found = await findRecoverable(staging, "p1");
    expect(Object.fromEntries(found.map((i) => [i.datasetName, i.meta.session]))).toEqual({ Wrists: "morning · left", "Wrists · right": "morning · right" });
  });

  it("looks at one board at a time, and sends to that one", async () => {
    const { left, right } = await two();
    expect(useRecorder.getState().deviceLabel).toBe("Arduino left");
    useRecorder.getState().selectBoard(1);
    expect(useRecorder.getState().deviceLabel).toBe("Arduino right");
    expect(getActiveRecording()!.session).toBe("morning · right");
    useRecorder.getState().selectBoard(7); // there is no such board
    expect(useRecorder.getState().selectedBoard).toBe(1);
    await useRecorder.getState().send("GO");
    expect(right.sent).toEqual(["GO\n"]);
    expect(left.sent).toEqual([]);
  });

  it("goes on when one board drops out, and saves both when the last one stops", async () => {
    const { left, right } = await two();
    left.unplug();
    await vi.advanceTimersByTimeAsync(1000);
    let state = useRecorder.getState();
    expect(state.phase).toBe("recording");
    expect(state.message).toMatch(/left: The board was unplugged.*other boards go on/);
    expect(state.boards[0].ended).toMatch(/unplugged/);
    expect(state.boards[1].ended).toBeNull();
    right.unplug();
    await vi.advanceTimersByTimeAsync(50);
    state = useRecorder.getState();
    expect(state.phase).toBe("saved");
    expect(state.message).toMatch(/right: The board was unplugged/);
    const saved = mocks.save.mock.calls[0][0] as Saved;
    expect(saved.others).toHaveLength(1);
    expect(saved.others![0].rowCount).toBeGreaterThan(saved.recording.rowCount);
  });

  it("saves what it has when a board sends nothing, and says which", async () => {
    mocks.connect.mockResolvedValueOnce(board("left").connection).mockResolvedValueOnce(board("right", { silent: true }).connection);
    await useRecorder.getState().start(options());
    await vi.advanceTimersByTimeAsync(1500);
    await useRecorder.getState().stop();
    expect(useRecorder.getState()).toMatchObject({ phase: "saved", message: "Nothing arrived from right." });
    expect((mocks.save.mock.calls[0][0] as Saved).others).toBeUndefined();
  });

  it("starts nothing when a board cannot be opened, and closes the ones already open", async () => {
    const left = board("left");
    const closed = vi.spyOn(left.connection, "close");
    mocks.connect.mockResolvedValueOnce(left.connection).mockRejectedValueOnce(new Error("Could not open the port."));
    await expect(useRecorder.getState().start(options())).rejects.toThrow("right: Could not open the port.");
    expect(closed).toHaveBeenCalled();
    expect(useRecorder.getState().phase).toBe("error");
    expect(getActiveRecording()).toBeNull();
  });
});

describe("the first line", () => {
  it("is dropped from a stream, which may be joined part-way, and kept from MQTT, whose messages are whole", async () => {
    const lines = (): DeviceConnection => ({
      info: { kind: "mqtt", label: "feed" },
      canWrite: false,
      hint: () => null,
      read: (callbacks) =>
        new Promise((resolve) => {
          for (let i = 0; i < 6; i++) callbacks.onMessage(`x:${i}`, Date.now());
          resolve({ reason: "closed" });
        }),
      write: async () => {},
      setSignals: async () => {},
      close: async () => {},
    });
    for (const [device, first] of [[{ kind: "mqtt", options: { url: "wss://b/mqtt", topic: "a" } }, 0], [{ kind: "websocket", url: "wss://b/feed" }, 1]] as [DeviceConfig, number][]) {
      mocks.connect.mockResolvedValueOnce(lines());
      await useRecorder.getState().start(options({ device, extra: undefined }));
      await vi.advanceTimersByTimeAsync(10);
      expect(getActiveRecording()!.snapshot().channels[0].data[0], device.kind).toBe(first);
      await useRecorder.getState().discard();
    }
  });
});

describe("the setup of several boards", () => {
  const two = (patch: Partial<SetupState> = {}): SetupState => {
    const base = defaultSetup(new Date("2026-11-30T10:00:00"));
    return { ...base, source: "simulator", boardName: "left", moreBoards: [{ ...newBoard(base, 2), source: "simulator", name: "right", scenario: "temperature" }], ...patch };
  };

  it("becomes the first board and the others, each named", () => {
    const built = buildStartOptions(two());
    expect(built.ok && built.options.boardName).toBe("left");
    expect(built.ok && built.options.extra?.map((e) => [e.name, e.device.kind])).toEqual([["right", "simulator"]]);
    const one = buildStartOptions(two({ moreBoards: [] }));
    expect(one.ok && one.options.extra).toBeUndefined();
  });

  it("wants names that differ, a port or a device chosen beforehand, and not the same source twice", () => {
    const base = two();
    const problem = (patch: Partial<SetupState>) => {
      const built = buildStartOptions({ ...base, ...patch });
      return built.ok ? null : built.problem;
    };
    const other = base.moreBoards[0];
    expect(problem({ moreBoards: [{ ...other, name: "left" }] })).toMatch(/Two boards are called/);
    expect(problem({ moreBoards: [{ ...other, name: "  " }] })).toMatch(/Give each board a name/);
    expect(problem({ moreBoards: [{ ...other, source: "serial" }] })).toMatch(/right: Choose the board first/);
    expect(problem({ moreBoards: [{ ...other, source: "bluetooth" }] })).toMatch(/right: Choose the Bluetooth device first/);
    expect(problem({ source: "serial", knownPort: "1A86:7523", moreBoards: [{ ...other, source: "serial", knownPort: "1A86:7523" }] })).toMatch(/same source/);
    // Two boards of the same make are told apart by which one they are.
    expect(problem({ source: "serial", knownPort: "1A86:7523", moreBoards: [{ ...other, source: "serial", knownPort: "1A86:7523", knownPortIndex: 1 }] })).toBeNull();
    const broker = { ...other, source: "mqtt" as const, mqttUrl: "wss://b/mqtt", mqttTopic: "a" };
    expect(problem({ source: "mqtt", mqttUrl: "wss://b/mqtt", mqttTopic: "a", moreBoards: [broker] })).toMatch(/same source/);
    expect(problem({ source: "mqtt", mqttUrl: "wss://b/mqtt", mqttTopic: "b", moreBoards: [broker] })).toBeNull();
    expect(problem({ moreBoards: [other, { ...other, name: "c" }, { ...other, name: "d" }, { ...other, name: "e" }] })).toMatch(/At most 4/);
  });

  it("builds a Bluetooth source, an MQTT source and binary frames, and refuses what cannot work", () => {
    const base = defaultSetup();
    const built = (patch: Partial<SetupState>) => buildStartOptions({ ...base, ...patch });
    const ble = built({ source: "bluetooth", bleName: "ESP", sendOnConnect: "GO" });
    expect(ble.ok && ble.options.device).toEqual({ kind: "bluetooth", settings: { profile: "uart", namePrefix: "ESP" } });
    expect(ble.ok && ble.options.sendOnConnect).toBe("GO");
    const mqtt = built({ source: "mqtt", mqttUrl: "wss://b/mqtt", mqttTopic: "a/b", mqttUsername: "u", mqttPassword: "p", format: "binary", frameHeader: "", frameFields: "x:i16" });
    expect(mqtt.ok && mqtt.options.device).toMatchObject({ kind: "mqtt", binary: true, options: { url: "wss://b/mqtt", topic: "a/b", username: "u", password: "p" } });
    expect(mqtt.ok && mqtt.options.format).toMatchObject({ format: "binary", frame: { header: [] } });
    // A stream needs a header to find the start of a frame.
    expect(built({ format: "binary", frameHeader: "", frameFields: "x:i16" })).toMatchObject({ ok: false, problem: expect.stringMatching(/header/) });
    expect(built({ format: "binary", frameFields: "" })).toMatchObject({ ok: false });
    expect(built({ format: "binary", frameFields: "x:i16", time: "device", deviceColumn: "ms" })).toMatchObject({ ok: false, problem: expect.stringMatching(/no field called "ms"/) });
    expect(built({ source: "simulator", format: "binary", frameFields: "x:i16" })).toMatchObject({ ok: false, problem: expect.stringMatching(/prints text/) });
    expect(built({ source: "mqtt", mqttUrl: "tcp://b:1883", mqttTopic: "a" })).toMatchObject({ ok: false });
    expect(built({ source: "bluetooth", bleProfile: "custom" })).toMatchObject({ ok: false, problem: expect.stringMatching(/service UUID/) });
  });

  it("remembers the boards for next time, but never a password, a port or a chosen device", () => {
    installLocalStorageShim();
    try {
      const base = defaultSetup();
      saveSetup({ ...base, source: "mqtt", mqttPassword: "secret-1", knownPort: "1A86:7523", bleDeviceId: "id-1", moreBoards: [{ ...newBoard(base, 2), source: "mqtt", mqttPassword: "secret-2", mqttTopic: "t", bleDeviceId: "id-2" }] });
      const raw = localStorage.getItem("dlway:recorder-setup")!;
      expect(raw).not.toMatch(/secret-1|secret-2|1A86|id-1|id-2/);
      const again = loadSetup();
      expect(again.moreBoards).toHaveLength(1);
      expect(again.moreBoards[0]).toMatchObject({ source: "mqtt", mqttTopic: "t", mqttPassword: "", bleDeviceId: "" });
    } finally {
      uninstallLocalStorageShim();
    }
  });
});
