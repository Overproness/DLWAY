// The recorder as a service, with a simulated board on a fake clock, an in-memory safekeeping store and a stand-in for saving into
// the project: starting, labelling, the unplugged cable, a project changed mid-recording, a save that fails, and recovery.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Recording } from "../../lib/dataHub/streaming/recording";

const mocks = vi.hoisted(() => ({
  projectId: "p1" as string | null,
  save: vi.fn(),
  connect: vi.fn(),
  /** The real connectDevice, which the mock calls through to unless a test says otherwise. */
  real: null as null | ((...args: unknown[]) => Promise<unknown>),
}));

vi.mock("@/lib/project-store", () => ({ getActiveProjectId: () => mocks.projectId }));
vi.mock("../../lib/dataHub/streaming/recordingSave", () => ({ saveRecordingAsDataset: (...args: unknown[]) => mocks.save(...args) }));
vi.mock("../../lib/dataHub/streaming/device", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../lib/dataHub/streaming/device")>();
  mocks.real = original.connectDevice as unknown as (...args: unknown[]) => Promise<unknown>;
  return { ...original, connectDevice: (...args: Parameters<typeof original.connectDevice>) => mocks.connect(...args) };
});

import { useRecorder, getActiveRecording, setStagingStoreForTests } from "../../lib/dataHub/streaming/recorderService";
import type { DeviceConnection } from "../../lib/dataHub/streaming/device";
import { MemoryStagingStore, findRecoverable } from "../../lib/dataHub/streaming/staging";
import type { StartOptions } from "../../lib/dataHub/streaming/recorderService";

const staging = new MemoryStagingStore();

const motionOptions = (patch: Partial<StartOptions> = {}): StartOptions => ({
  device: { kind: "simulator", config: { scenario: "motion", rateHz: 50, withClock: true }, fragment: true },
  format: "auto",
  time: "auto",
  session: "morning",
  datasetName: "Gestures",
  labels: ["idle", "wave"],
  ...patch,
});

beforeEach(() => {
  vi.useFakeTimers();
  mocks.projectId = "p1";
  mocks.save.mockReset();
  mocks.save.mockImplementation(async (input: { recording: Recording; datasetName: string }) => ({ datasetId: "ds1", versionId: "v1", datasetName: input.datasetName, session: input.recording.session, rows: input.recording.rowCount, totalRows: input.recording.rowCount, appended: false }));
  mocks.connect.mockReset();
  mocks.connect.mockImplementation((...args: unknown[]) => mocks.real!(...args));
  staging.infos.clear();
  staging.chunks.clear();
  setStagingStoreForTests(staging);
  useRecorder.setState({ phase: "idle", stats: null, saved: null, message: null, screenOpen: false, setupOpen: false, recoverable: [] });
});

afterEach(async () => {
  if (getActiveRecording()) await useRecorder.getState().discard();
  vi.useRealTimers();
  setStagingStoreForTests(undefined);
});

describe("recording from the simulated board", () => {
  it("records, labels, and saves what it recorded into the project", async () => {
    const r = useRecorder.getState();
    await r.start(motionOptions());
    expect(useRecorder.getState().phase).toBe("recording");
    expect(useRecorder.getState().deviceLabel).toMatch(/Simulated board/);
    expect(useRecorder.getState().screenOpen).toBe(true);

    await vi.advanceTimersByTimeAsync(3000);
    expect(useRecorder.getState().stats!.rows).toBeGreaterThan(120);
    expect(useRecorder.getState().hint).toBe("idle");

    r.setLabel("wave");
    expect(useRecorder.getState().currentLabel).toBe("wave");
    r.mark("lifted");
    await vi.advanceTimersByTimeAsync(2000);

    await useRecorder.getState().stop();
    const state = useRecorder.getState();
    expect(state.phase).toBe("saved");
    expect(state.saved).toMatchObject({ datasetId: "ds1", datasetName: "Gestures", session: "morning" });
    expect(mocks.save).toHaveBeenCalledTimes(1);
    const saved = mocks.save.mock.calls[0][0] as { projectId: string; recording: Recording; datasetName: string };
    expect(saved.projectId).toBe("p1");
    expect(saved.recording.rowCount).toBeGreaterThan(220);
    const snap = saved.recording.snapshot();
    expect(snap.labels).toEqual(["", "idle", "wave"]);
    expect(snap.labelIdx[snap.rows - 1]).toBe(2);
    expect(snap.markers).toContain("lifted");
    // The safekeeping copy is no longer needed once it is a dataset.
    expect(await findRecoverable(staging, "p1")).toEqual([]);
    expect(getActiveRecording()).toBeNull();
  });

  it("keeps the recording safe in storage while it goes on", async () => {
    await useRecorder.getState().start(motionOptions());
    await vi.advanceTimersByTimeAsync(4500);
    const found = await findRecoverable(staging, "p1");
    expect(found).toHaveLength(1);
    expect(found[0].datasetName).toBe("Gestures");
    expect(found[0].rows).toBeGreaterThan(100);
    await useRecorder.getState().stop();
  });

  it("throws it away when asked, leaving nothing behind", async () => {
    await useRecorder.getState().start(motionOptions());
    await vi.advanceTimersByTimeAsync(3000);
    await useRecorder.getState().discard();
    expect(useRecorder.getState().phase).toBe("idle");
    expect(mocks.save).not.toHaveBeenCalled();
    expect(await findRecoverable(staging, "p1")).toEqual([]);
  });

  it("refuses a second recording and a recording with no project", async () => {
    await useRecorder.getState().start(motionOptions());
    await expect(useRecorder.getState().start(motionOptions())).rejects.toThrow(/already running/);
    await useRecorder.getState().discard();
    mocks.projectId = null;
    await expect(useRecorder.getState().start(motionOptions())).rejects.toThrow(/Open a project/);
  });

  it("stopping with nothing recorded says so instead of saving an empty dataset", async () => {
    await useRecorder.getState().start(motionOptions({ device: { kind: "simulator", config: { scenario: "motion", rateHz: 1, withClock: true } } }));
    await vi.advanceTimersByTimeAsync(200);
    await useRecorder.getState().stop();
    expect(useRecorder.getState().phase).toBe("error");
    expect(useRecorder.getState().message).toMatch(/Nothing/);
    expect(mocks.save).not.toHaveBeenCalled();
  });
});

describe("when things go wrong", () => {
  it("an unplugged board ends the recording and the samples so far are saved", async () => {
    let unplug: () => void = () => {};
    const connection: DeviceConnection = {
      info: { kind: "serial", label: "Arduino Uno (USB 2341:0043) at 115200 baud" },
      canWrite: true,
      hint: () => null,
      read: (callbacks) =>
        new Promise((resolve) => {
          let n = 0;
          const timer = setInterval(() => callbacks.onBytes(new TextEncoder().encode(`temp:${20 + (n++ % 5)},hum:50\n`), Date.now()), 100);
          unplug = () => {
            clearInterval(timer);
            resolve({ reason: "disconnected", message: "The board was unplugged. The samples recorded so far are kept." });
          };
        }),
      write: async () => {},
      setSignals: async () => {},
      close: async () => {},
    };
    mocks.connect.mockResolvedValueOnce(connection);
    await useRecorder.getState().start(motionOptions({ device: { kind: "serial", settings: { baudRate: 115200, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" }, pick: { mode: "prompt" } } }));
    await vi.advanceTimersByTimeAsync(3000);
    unplug();
    await vi.advanceTimersByTimeAsync(50);
    const state = useRecorder.getState();
    expect(state.phase).toBe("saved");
    expect(state.message).toMatch(/unplugged/);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect((mocks.save.mock.calls[0][0] as { recording: Recording }).recording.rowCount).toBeGreaterThan(10);
  });

  it("a board that cannot be opened is reported and nothing starts", async () => {
    mocks.connect.mockRejectedValueOnce(new Error("Could not open the port. Close the Arduino IDE's Serial Monitor or any other program using it, then try again."));
    await expect(useRecorder.getState().start(motionOptions())).rejects.toThrow(/Serial Monitor/);
    expect(useRecorder.getState().phase).toBe("error");
    expect(getActiveRecording()).toBeNull();
  });

  it("a project changed mid-recording is not written into the new one; the samples are kept for recovery", async () => {
    await useRecorder.getState().start(motionOptions());
    await vi.advanceTimersByTimeAsync(3000);
    mocks.projectId = "p2";
    await useRecorder.getState().stop();
    expect(useRecorder.getState().phase).toBe("error");
    expect(useRecorder.getState().message).toMatch(/project was changed/);
    expect(mocks.save).not.toHaveBeenCalled();
    const kept = await findRecoverable(staging, "p1");
    expect(kept).toHaveLength(1);
    expect(await findRecoverable(staging, "p2")).toEqual([]);
  });

  it("a save that fails keeps the samples, and recovery saves them", async () => {
    mocks.save.mockRejectedValueOnce(new Error("The dataset to add to is no longer in this project."));
    await useRecorder.getState().start(motionOptions({ appendToDatasetId: "gone" }));
    await vi.advanceTimersByTimeAsync(3000);
    await useRecorder.getState().stop();
    expect(useRecorder.getState().phase).toBe("error");
    expect(useRecorder.getState().message).toMatch(/Could not save the recording: The dataset to add to/);

    await useRecorder.getState().refreshRecoverable("p1");
    const [info] = useRecorder.getState().recoverable;
    expect(info).toBeDefined();
    expect(info.datasetId).toBe("gone");

    const saved = await useRecorder.getState().recover(info, { appendToDatasetId: "", datasetName: "Rescued" });
    expect(saved.datasetName).toBe("Rescued");
    expect(mocks.save).toHaveBeenLastCalledWith(expect.objectContaining({ projectId: "p1", datasetName: "Rescued", appendToDatasetId: undefined }));
    expect(useRecorder.getState().recoverable).toEqual([]);
    expect(await findRecoverable(staging, "p1")).toEqual([]);
  });

  it("a recording the format of which cannot be read is not saved as an empty table", async () => {
    mocks.connect.mockResolvedValueOnce({
      info: { kind: "serial", label: "board" },
      canWrite: false,
      hint: () => null,
      read: (callbacks: Parameters<DeviceConnection["read"]>[0]) =>
        new Promise((resolve) => {
          const timer = setInterval(() => callbacks.onBytes(new TextEncoder().encode("hello from the board\n"), Date.now()), 20);
          setTimeout(() => {
            clearInterval(timer);
            resolve({ reason: "closed" });
          }, 2500);
        }),
      write: async () => {},
      setSignals: async () => {},
      close: async () => {},
    } satisfies DeviceConnection);
    await useRecorder.getState().start(motionOptions({ device: { kind: "serial", settings: { baudRate: 9600, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" }, pick: { mode: "prompt" } } }));
    await vi.advanceTimersByTimeAsync(3000);
    expect(useRecorder.getState().formatFailure).toMatch(/baud rate/i);
    await useRecorder.getState().stop();
    expect(useRecorder.getState().phase).toBe("error");
    expect(useRecorder.getState().message).toMatch(/Nothing could be recorded.*baud rate/i);
  });
});
