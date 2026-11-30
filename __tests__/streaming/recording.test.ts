import { describe, it, expect } from "vitest";
import { Recording } from "../../lib/dataHub/streaming/recording";
import { simulateLines, createSimulator, SIMULATOR_SCENARIOS, seededRandom, type SimulatorConfig } from "../../lib/dataHub/streaming/simulator";
import { connectSimulator, boardName, describeDeviceError, type SimulatorClock } from "../../lib/dataHub/streaming/device";
import { MemoryStagingStore, Stager, findRecoverable, recoverRecording } from "../../lib/dataHub/streaming/staging";
import { appendFrames, defaultSessionName, recordingToDataFrame, sessionsOf, uniqueSessionName } from "../../lib/dataHub/streaming/recordingFrame";
import { butterworth, sosfiltfilt, welch } from "../../lib/signal";

const enc = new TextEncoder();

/** Feeds text to a recording in random-sized pieces, as a port delivers it, one piece every `everyMs`. */
function feed(recording: Recording, text: string, options: { everyMs?: number; startMs?: number; seed?: number; maxPiece?: number } = {}): number {
  const random = seededRandom(options.seed ?? 3);
  const bytes = enc.encode(text);
  let at = options.startMs ?? 1_000_000;
  for (let i = 0; i < bytes.length; ) {
    const size = Math.max(1, Math.floor(random() * (options.maxPiece ?? 40)) + 1);
    recording.push(bytes.slice(i, i + size), at);
    at += options.everyMs ?? 5;
    i += size;
  }
  return at;
}

const motion: SimulatorConfig = { scenario: "motion", rateHz: 50, withClock: true };
const linesOf = (config: SimulatorConfig, n: number) => simulateLines(config, n).join("\n") + "\n";

describe("simulated boards", () => {
  it("print the same lines for the same seed", () => {
    expect(simulateLines(motion, 20)).toEqual(simulateLines(motion, 20));
    expect(simulateLines({ ...motion, seed: 1 }, 20)).not.toEqual(simulateLines({ ...motion, seed: 2 }, 20));
  });
  it("every scenario prints lines the recorder can read", () => {
    for (const info of SIMULATOR_SCENARIOS) {
      const r = new Recording({ session: "s", format: "auto", time: "auto" });
      feed(r, linesOf({ scenario: info.id, rateHz: info.defaultRateHz, withClock: false }, 120));
      expect(r.phase, info.id).toBe("recording");
      expect(r.channels, info.id).toEqual(info.channels);
      expect(r.rowCount).toBeGreaterThan(100);
    }
  });
  it("announce what the motion sensor is doing", () => {
    const sim = createSimulator(motion);
    expect(sim.gestureAt(0)).toBe("idle");
    expect(sim.gestureAt(50 * 4)).toBe("wave");
    expect(sim.gestureAt(50 * 8)).toBe("shake");
    expect(createSimulator({ ...motion, scenario: "mains" }).gestureAt(0)).toBeNull();
  });
});

describe("a recording", () => {
  it("works out the format and the board's clock from lines cut at random places", () => {
    const r = new Recording({ session: "s", format: "auto", time: "auto" });
    feed(r, linesOf(motion, 500));
    expect(r.phase).toBe("recording");
    expect(r.format?.format).toBe("plotter");
    expect(r.timeSource).toMatchObject({ source: "device", deviceColumn: "ms", deviceUnit: "ms" });
    expect(r.channels).toEqual(["ms", "ax", "ay", "az"]);
    // The first line is dropped (it can be cut off where a port opens), the rest are all kept.
    expect(r.rowCount).toBe(499);
    const stats = r.stats();
    expect(stats.parseErrors).toBe(0);
    expect(stats.sampleRateHz).toBeCloseTo(50, 6);
    expect(stats.jitter).toBeCloseTo(0, 9);
    expect(stats.gaps).toBe(0);
    expect(stats.elapsedSeconds).toBeCloseTo(498 / 50, 9);
  });

  it("puts every value in the right column and keeps the lines in order", () => {
    const r = new Recording({ session: "s", format: "auto", time: "auto" });
    const lines = simulateLines(motion, 60);
    feed(r, lines.join("\r\n") + "\r\n");
    const snap = r.snapshot();
    const ax = snap.channels.find((c) => c.name === "ax")!.data;
    const expected = lines.slice(1).map((l) => Number(/ax:(-?[\d.]+)/.exec(l)![1]));
    expect(Array.from(ax)).toEqual(expected);
    expect(Array.from(snap.t.slice(0, 3))).toEqual([0, 0.02, 0.04]);
  });

  it("skips a banner and a half-printed first line", () => {
    const r = new Recording({ session: "s", format: "auto", time: "auto", skipLines: 1 });
    feed(r, "42,0.1\nBooting sensor v1.2\n" + linesOf({ scenario: "temperature", rateHz: 5, withClock: false }, 40));
    expect(r.phase).toBe("recording");
    expect(r.channels).toEqual(["temp", "hum"]);
    // The banner arrived before the format was known, so it is among the lines the format was guessed from; it is reported, not recorded.
    expect(r.parseErrors).toBeGreaterThanOrEqual(1);
    expect(r.badLines[0].line).toContain("Booting");
    expect(r.rowCount).toBe(40);
  });

  it("drops everything in the settling time after the port opens", () => {
    const r = new Recording({ session: "s", format: { format: "plotter" }, time: { source: "computer" }, skipSeconds: 1, skipLines: 0 });
    r.push(enc.encode("garbage\nmore garbage\n"), 1000);
    r.push(enc.encode("a:1\na:2\n"), 1500);
    r.push(enc.encode("a:3\na:4\n"), 2500);
    expect(r.rowCount).toBe(2);
    expect(r.parseErrors).toBe(0);
    expect(Array.from(r.snapshot().channels[0].data)).toEqual([3, 4]);
  });

  it("reports text it cannot read instead of recording nothing in silence", () => {
    const r = new Recording({ session: "s", format: "auto", time: "auto" });
    feed(r, Array.from({ length: 60 }, (_, i) => `line number ${i} of plain words`).join("\n") + "\n");
    expect(r.phase).toBe("unreadable");
    expect(r.failure).toMatch(/baud rate/i);
    expect(r.rowCount).toBe(0);
    expect(r.sampleLines.length).toBeGreaterThan(0);
  });

  it("counts lines that stop fitting and keeps the first few", () => {
    const r = new Recording({ session: "s", format: { format: "plotter" }, time: { source: "computer" } });
    r.push(enc.encode("a:1\nb2c\na:3\n???\na:5\n"), 1000);
    expect(r.rowCount).toBe(2); // the first line is dropped by default
    expect(r.parseErrors).toBe(2);
    expect(r.badLines.map((b) => b.line)).toEqual(["b2c", "???"]);
  });

  it("a line with no clock value is reported when the board's clock is the time source", () => {
    const r = new Recording({ session: "s", format: { format: "plotter" }, time: { source: "device", deviceColumn: "ms", deviceUnit: "ms" }, skipLines: 0 });
    r.push(enc.encode("ms:0,a:1\na:2\nms:20,a:3\n"), 1000);
    expect(r.rowCount).toBe(2);
    expect(r.badLines[0].reason).toMatch(/clock/);
  });

  it("spreads a burst of lines over the time since the last delivery, so the computer's clock is not lumpy", () => {
    const burst = new Recording({ session: "s", format: { format: "plotter" }, time: { source: "computer" }, skipLines: 0 });
    // 50 Hz samples delivered two at a time, every 40 ms.
    for (let k = 0; k < 60; k++) burst.push(enc.encode(`a:${2 * k}\na:${2 * k + 1}\n`), 1_000_000 + k * 40);
    const stats = burst.stats();
    expect(stats.sampleRateHz).toBeCloseTo(50, 0);
    expect(stats.jitter!).toBeLessThan(0.05);
  });

  it("grows past its first allocation and gives a channel that appears later its earlier samples as missing", () => {
    const r = new Recording({ session: "s", format: { format: "jsonl" }, time: { source: "rate", declaredRateHz: 100 }, skipLines: 0 });
    const parts: string[] = [];
    for (let i = 0; i < 6000; i++) parts.push(i < 5000 ? `{"a":${i}}` : `{"a":${i},"b":${i * 2}}`);
    r.push(enc.encode(parts.join("\n") + "\n"), 1000);
    expect(r.rowCount).toBe(6000);
    const snap = r.snapshot();
    const b = snap.channels.find((c) => c.name === "b")!.data;
    expect(Number.isNaN(b[4999])).toBe(true);
    expect(b[5000]).toBe(10000);
    expect(snap.channels.find((c) => c.name === "a")!.data[5999]).toBe(5999);
    expect(snap.t[5999]).toBeCloseTo(59.99, 9);
  });

  it("stops taking samples at its limit", () => {
    const r = new Recording({ session: "s", format: { format: "plotter" }, time: { source: "computer" }, skipLines: 0, maxRows: 10 });
    r.push(enc.encode(Array.from({ length: 25 }, (_, i) => `a:${i}`).join("\n") + "\n"), 1000);
    expect(r.rowCount).toBe(10);
    expect(r.full).toBe(true);
    expect(r.stats().full).toBe(true);
  });

  it("labels and marks the samples that follow", () => {
    const r = new Recording({ session: "s", format: { format: "plotter" }, time: { source: "computer" }, skipLines: 0 });
    r.push(enc.encode("a:1\na:2\n"), 1000);
    r.setLabel("wave");
    r.mark("door opened");
    r.push(enc.encode("a:3\na:4\n"), 1100);
    r.setLabel("shake");
    r.push(enc.encode("a:5\n"), 1200);
    r.setLabel(null);
    r.push(enc.encode("a:6\n"), 1300);
    const df = recordingToDataFrame(r.snapshot(), "s");
    expect(df.columns.find((c) => c.name === "label")!.values).toEqual([null, null, "wave", "wave", "shake", null]);
    expect(df.columns.find((c) => c.name === "marker")!.values).toEqual([null, null, "door opened", null, null, null]);
  });

  it("reads WebSocket messages, one line each", () => {
    const r = new Recording({ session: "s", format: "auto", time: "auto", skipLines: 0 });
    for (let i = 0; i < 8; i++) r.pushMessage(`{"temp":${20 + i}}`, 1000 + i * 100);
    expect(r.format?.format).toBe("jsonl");
    expect(r.rowCount).toBe(8);
  });

  it("finish reads the last line when no newline came", () => {
    const r = new Recording({ session: "s", format: { format: "plotter" }, time: { source: "computer" }, skipLines: 0 });
    r.push(enc.encode("a:1\na:2"), 1000);
    expect(r.rowCount).toBe(1);
    r.finish(1100);
    expect(r.rowCount).toBe(2);
  });

  it("gives the live view the last samples without copying the recording", () => {
    const r = new Recording({ session: "s", format: { format: "plotter" }, time: { source: "rate", declaredRateHz: 10 }, skipLines: 0 });
    r.push(enc.encode(Array.from({ length: 100 }, (_, i) => `a:${i}`).join("\n") + "\n"), 1000);
    const tail = r.tail("a", 5);
    expect(Array.from(tail.values)).toEqual([95, 96, 97, 98, 99]);
    expect(tail.t[4]).toBeCloseTo(9.9, 9);
    expect(r.tail("missing", 5).values.length).toBe(0);
  });
});

describe("safekeeping and recovery", () => {
  it("a recording comes back from its chunks exactly as it was", async () => {
    const store = new MemoryStagingStore();
    const r = new Recording({ session: "morning", format: "auto", time: "auto" });
    const stager = new Stager(store, "r1", { projectId: "p1", datasetName: "Gestures", startedAt: 1 });
    const lines = simulateLines(motion, 300);
    for (let part = 0; part < 3; part++) {
      if (part === 1) r.setLabel("wave");
      feed(r, lines.slice(part * 100, part * 100 + 100).join("\n") + "\n", { startMs: 1_000_000 + part * 2000, seed: part });
      await stager.flush(r);
    }
    expect(stager.failed).toBeNull();
    const found = await findRecoverable(store, "p1");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ datasetName: "Gestures", rows: r.rowCount });
    expect(await findRecoverable(store, "other")).toEqual([]);

    const back = await recoverRecording(store, found[0]);
    expect(back.rowCount).toBe(r.rowCount);
    const a = recordingToDataFrame(r.snapshot(), "morning");
    const b = recordingToDataFrame(back.snapshot(), "morning");
    expect(b.columns.map((c) => c.name)).toEqual(a.columns.map((c) => c.name));
    for (let i = 0; i < a.columns.length; i++) expect(b.columns[i].values).toEqual(a.columns[i].values);

    await stager.clear();
    expect(await findRecoverable(store, "p1")).toEqual([]);
  });

  it("recovers what was written before a crash, not what came after the last chunk", async () => {
    const store = new MemoryStagingStore();
    const r = new Recording({ session: "s", format: { format: "plotter" }, time: { source: "computer" }, skipLines: 0 });
    const stager = new Stager(store, "r2", { projectId: "p", datasetName: "d", startedAt: 1 });
    r.push(enc.encode("a:1\na:2\na:3\n"), 1000);
    await stager.flush(r);
    r.push(enc.encode("a:4\na:5\n"), 2000); // never staged: the tab closed
    const back = await recoverRecording(store, (await findRecoverable(store, "p"))[0]);
    expect(Array.from(back.snapshot().channels[0].data)).toEqual([1, 2, 3]);
  });

  it("a store that fails does not stop the recording", async () => {
    const failing = new MemoryStagingStore();
    failing.saveChunk = async () => {
      throw new Error("disk full");
    };
    const r = new Recording({ session: "s", format: { format: "plotter" }, time: { source: "computer" }, skipLines: 0 });
    const stager = new Stager(failing, "r3", { projectId: "p", datasetName: "d", startedAt: 1 });
    r.push(enc.encode("a:1\n"), 1000);
    await expect(stager.flush(r)).resolves.toBeUndefined();
    expect(stager.failed?.message).toBe("disk full");
    expect(r.rowCount).toBe(1);
  });
});

describe("the table a recording becomes", () => {
  const make = (session: string, text: string, label?: string) => {
    const r = new Recording({ session, format: { format: "plotter" }, time: { source: "computer" }, skipLines: 0 });
    if (label) r.setLabel(label);
    r.push(enc.encode(text), 1_700_000_000_000);
    return recordingToDataFrame(r.snapshot(), session);
  };

  it("has the session, number, time and clock columns first, then the channels", () => {
    const df = make("s1", "a:1,b:2\na:3,b:NaN\n");
    expect(df.columns.map((c) => c.name)).toEqual(["session", "seq", "t", "received_at", "a", "b"]);
    expect(df.columns.map((c) => c.type)).toEqual(["string", "int64", "float64", "datetime", "float64", "float64"]);
    expect(df.rowCount).toBe(2);
    expect(df.columns.find((c) => c.name === "b")!.values).toEqual([2, null]);
    expect(df.columns[3].values[0]).toBe("2023-11-14T22:13:20.000Z");
  });

  it("adds a session under earlier ones, leaving columns it lacks empty", () => {
    const first = make("s1", "a:1\na:2\n");
    const second = make("s2", "a:3,b:9\n", "wave");
    const merged = appendFrames(first, second);
    expect(merged.rowCount).toBe(3);
    expect(merged.columns.find((c) => c.name === "session")!.values).toEqual(["s1", "s1", "s2"]);
    expect(merged.columns.find((c) => c.name === "b")!.values).toEqual([null, null, 9]);
    expect(merged.columns.find((c) => c.name === "label")!.values).toEqual([null, null, "wave"]);
    expect(sessionsOf(merged)).toEqual([{ name: "s1", rows: 2 }, { name: "s2", rows: 1 }]);
  });

  it("never reuses a session name", () => {
    const df = make("2026-11-25 14:03", "a:1\n");
    expect(uniqueSessionName(df, "2026-11-25 14:03")).toBe("2026-11-25 14:03 (2)");
    expect(uniqueSessionName(df, "other")).toBe("other");
    expect(uniqueSessionName(null, "x")).toBe("x");
    expect(defaultSessionName(new Date(2026, 10, 5, 9, 7))).toBe("2026-11-05 09:07");
  });
});

describe("a simulated board as a device", () => {
  function manualClock(): SimulatorClock & { advance(ms: number): void } {
    let now = 5_000_000;
    let task: (() => void) | null = null;
    return {
      now: () => now,
      setInterval: (fn) => {
        task = fn;
        return 1;
      },
      clearInterval: () => {
        task = null;
      },
      advance(ms) {
        for (let left = ms; left > 0; left -= 20) {
          now += Math.min(20, left);
          task?.();
        }
      },
    };
  }

  it("delivers the lines at its rate, cut at awkward places, and every one arrives whole", async () => {
    const clock = manualClock();
    const device = connectSimulator({ kind: "simulator", config: motion, fragment: true }, clock);
    const r = new Recording({ session: "s", format: "auto", time: "auto" });
    const ended = device.read({ onBytes: (b, at) => r.push(b, at), onMessage: (t, at) => r.pushMessage(t, at) });
    clock.advance(10_000);
    await device.close();
    expect(await ended).toEqual({ reason: "closed" });
    r.finish(clock.now());
    expect(r.parseErrors).toBe(0);
    expect(r.rowCount).toBeGreaterThanOrEqual(490);
    expect(r.rowCount).toBeLessThanOrEqual(500);
    expect(r.stats().sampleRateHz).toBeCloseTo(50, 6);
    expect(device.canWrite).toBe(false);
    await expect(device.write("x")).rejects.toThrow(/does not listen/);
  });

  it("says what the board is doing, for the label hint", () => {
    const clock = manualClock();
    const device = connectSimulator({ kind: "simulator", config: motion }, clock);
    void device.read({ onBytes: () => {}, onMessage: () => {} });
    clock.advance(1000);
    expect(device.hint()).toBe("idle");
    clock.advance(4000);
    expect(device.hint()).toBe("wave");
  });
});

describe("names and messages", () => {
  it("names common boards", () => {
    expect(boardName(0x2341, 0x0043)).toBe("Arduino Uno");
    expect(boardName(0x1a86, 0x7523)).toMatch(/CH340/);
    expect(boardName(0x2e8a, 0x0005)).toBe("Raspberry Pi Pico");
    expect(boardName(0x9999, 1)).toBe("USB serial device");
    expect(boardName()).toBe("Serial device");
  });
  it("turns errors into something a student can act on", () => {
    expect(describeDeviceError(Object.assign(new Error("Failed to open serial port."), { name: "NetworkError" }))).toMatch(/Serial Monitor/);
    expect(describeDeviceError(Object.assign(new Error("No port selected by the user."), { name: "NotFoundError" }))).toBe("No port was chosen.");
    expect(describeDeviceError(new Error("The device has been lost."))).toMatch(/unplugged/);
    expect(describeDeviceError(Object.assign(new Error("already open"), { name: "InvalidStateError" }))).toMatch(/already open/);
  });
});

describe("from a board to a filtered signal", () => {
  it("records the noisy simulator and a low-pass filter removes its 50 Hz hum", () => {
    const config: SimulatorConfig = { scenario: "mains", rateHz: 200, withClock: true };
    const r = new Recording({ session: "s", format: "auto", time: "auto" });
    feed(r, linesOf(config, 2000), { everyMs: 5 });
    const df = recordingToDataFrame(r.snapshot(), "s");
    const signal = Float64Array.from(df.columns.find((c) => c.name === "signal")!.values as number[]);
    const fs = r.stats().sampleRateHz!;
    expect(fs).toBeCloseTo(200, 6);
    const hum = (x: Float64Array) => {
      const s = welch(x, fs, { segmentLength: 400 });
      return s.power[Math.round(50 / (fs / 400))];
    };
    const filtered = sosfiltfilt(butterworth({ kind: "lowpass", order: 4, cutoffHz: 25, sampleRate: fs }), signal);
    expect(hum(filtered)).toBeLessThan(hum(signal) / 1000);
    // The slow waves are still there.
    const slow = (x: Float64Array) => welch(x, fs, { segmentLength: 400 }).power[Math.round(3 / (fs / 400))];
    expect(slow(filtered)).toBeGreaterThan(slow(signal) * 0.8);
  });
});
