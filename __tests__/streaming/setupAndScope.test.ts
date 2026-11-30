import { describe, it, expect } from "vitest";
import { buildStartOptions, defaultSetup, parseLabels, parseChannelNames, type SetupState } from "../../lib/dataHub/streaming/setupModel";
import { decimate, formatTick, lowerBound, niceTicks, rangeOf, samplesFor } from "../../lib/dataHub/streaming/scopeMath";

const setup = (patch: Partial<SetupState> = {}): SetupState => ({ ...defaultSetup(new Date(2026, 10, 25, 14, 3)), ...patch });

describe("the setup form", () => {
  it("starts with a session named from the time and a USB board", () => {
    const s = defaultSetup(new Date(2026, 10, 25, 14, 3));
    expect(s.session).toBe("2026-11-25 14:03");
    expect(s.source).toBe("serial");
    expect(s.baudRate).toBe(115200);
  });

  it("a serial board with the defaults becomes a recording that asks the browser for the port", () => {
    const r = buildStartOptions(setup());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.options.device).toMatchObject({ kind: "serial", settings: { baudRate: 115200, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" }, pick: { mode: "prompt" } });
    expect(r.options.format).toBe("auto");
    expect(r.options.time).toBe("auto");
    expect(r.options.session).toBe("2026-11-25 14:03");
    expect(r.options.appendToDatasetId).toBeUndefined();
    expect(r.options.sendOnConnect).toBeUndefined();
  });

  it("a remembered port is reopened without the prompt", () => {
    const r = buildStartOptions(setup({ knownPort: "1A86:7523" }));
    expect(r.ok && r.options.device).toMatchObject({ pick: { mode: "known", key: "1A86:7523" } });
  });

  it("the simulated board and a WebSocket", () => {
    const sim = buildStartOptions(setup({ source: "simulator", scenario: "heartbeat", simulatorRateHz: 125, simulatorClock: false }));
    expect(sim.ok && sim.options.device).toEqual({ kind: "simulator", config: { scenario: "heartbeat", rateHz: 125, withClock: false }, fragment: true });
    expect(buildStartOptions(setup({ source: "websocket", url: "ws://example.com/feed" }))).toMatchObject({ ok: false, problem: expect.stringMatching(/wss/) });
    expect(buildStartOptions(setup({ source: "websocket", url: "wss://example.com/feed" })).ok).toBe(true);
    expect(buildStartOptions(setup({ source: "websocket", url: "ws://localhost:8765" })).ok).toBe(true);
  });

  it("refuses what cannot work, in words that say what to do", () => {
    expect(buildStartOptions(setup({ baudRate: 0 }))).toMatchObject({ ok: false, problem: expect.stringMatching(/Serial\.begin/) });
    expect(buildStartOptions(setup({ source: "simulator", simulatorRateHz: 5000 }))).toMatchObject({ ok: false });
    expect(buildStartOptions(setup({ format: "csv", columns: "" }))).toMatchObject({ ok: false, problem: expect.stringMatching(/Name the channels/) });
    expect(buildStartOptions(setup({ time: "rate", declaredRateHz: 0 }))).toMatchObject({ ok: false });
    expect(buildStartOptions(setup({ time: "device", deviceColumn: " " }))).toMatchObject({ ok: false, problem: expect.stringMatching(/clock/) });
    expect(buildStartOptions(setup({ datasetName: "  " }))).toMatchObject({ ok: false, problem: expect.stringMatching(/name/) });
  });

  it("manual formats and time sources carry their settings", () => {
    const r = buildStartOptions(setup({ format: "csv", delimiter: ";", columns: "t, ax , ay", hasHeader: true, time: "device", deviceColumn: "t", deviceUnit: "us" }));
    expect(r.ok && r.options.format).toEqual({ format: "csv", delimiter: ";", columns: ["t", "ax", "ay"], hasHeader: true });
    expect(r.ok && r.options.time).toEqual({ source: "device", deviceColumn: "t", deviceUnit: "us" });
    const rate = buildStartOptions(setup({ time: "rate", declaredRateHz: 250 }));
    expect(rate.ok && rate.options.time).toEqual({ source: "rate", declaredRateHz: 250 });
  });

  it("adding to a dataset needs no new name, and a command to send is kept for serial only", () => {
    const r = buildStartOptions(setup({ appendTo: "ds-1", datasetName: "", sendOnConnect: "START" }));
    expect(r.ok && r.options.appendToDatasetId).toBe("ds-1");
    expect(r.ok && r.options.sendOnConnect).toBe("START");
    const sim = buildStartOptions(setup({ source: "simulator", sendOnConnect: "START" }));
    expect(sim.ok && sim.options.sendOnConnect).toBeUndefined();
  });

  it("makes label buttons from a list: trimmed, without repeats, nine at most", () => {
    expect(parseLabels("idle, wave ,shake,wave,, tap")).toEqual(["idle", "wave", "shake", "tap"]);
    expect(parseLabels("a,b,c,d,e,f,g,h,i,j,k")).toHaveLength(9);
    expect(parseLabels("")).toEqual([]);
    expect(parseChannelNames("t, ax\n ay")).toEqual(["t", "ax", "ay"]);
  });
});

describe("the plot's arithmetic", () => {
  const t = Float64Array.from({ length: 1000 }, (_, i) => i / 100); // 0 … 9.99 s
  const v = Float64Array.from(t, (x) => Math.sin(x * 4));

  it("finds the first sample at or after a time", () => {
    expect(lowerBound(t, 0)).toBe(0);
    expect(lowerBound(t, 5)).toBe(500);
    expect(lowerBound(t, 5.001)).toBe(501);
    expect(lowerBound(t, 100)).toBe(1000);
  });

  it("reduces a window to one minimum and maximum per pixel and keeps every extreme", () => {
    const c = decimate(t, v, 2, 4, 100);
    expect(c.has.every((h) => h === 1)).toBe(true);
    let lo = Infinity, hi = -Infinity;
    for (let i = 200; i <= 400; i++) {
      lo = Math.min(lo, v[i]);
      hi = Math.max(hi, v[i]);
    }
    expect(Math.min(...c.min)).toBeCloseTo(lo, 12);
    expect(Math.max(...c.max)).toBeCloseTo(hi, 12);
  });

  it("leaves a stretch without samples empty and skips missing values", () => {
    const gappy = Float64Array.from(v);
    for (let i = 300; i < 600; i++) gappy[i] = NaN;
    const c = decimate(t, gappy, 0, 10, 100);
    expect(c.has[40]).toBe(0);
    expect(c.has[10]).toBe(1);
    expect(decimate(t, v, 5, 5, 10).has.some((h) => h)).toBe(false);
    expect(decimate(t, v, 0, 10, 0).has.length).toBe(0);
  });

  it("chooses a range with room round the data, even for a flat line", () => {
    const r = rangeOf([decimate(t, v, 0, 10, 50)])!;
    expect(r.lo).toBeLessThan(-1);
    expect(r.hi).toBeGreaterThan(1);
    const flat = rangeOf([decimate(t, new Float64Array(1000).fill(3), 0, 10, 50)])!;
    expect(flat.hi).toBeGreaterThan(flat.lo);
    expect(rangeOf([decimate(t, new Float64Array(1000).fill(NaN), 0, 10, 50)])).toBeNull();
  });

  it("picks round tick values and writes them short", () => {
    expect(niceTicks(0, 10, 5)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(niceTicks(-1.04, 1.04, 4)).toEqual([-1, -0.5, 0, 0.5, 1]);
    expect(niceTicks(5, 5, 4)).toEqual([]);
    expect(formatTick(0.5, 0.5)).toBe("0.5");
    expect(formatTick(120, 20)).toBe("120");
    expect(formatTick(12000, 1000)).toBe("12k");
  });

  it("works out how many recent samples to read for a window", () => {
    expect(samplesFor(10, 100, 100_000)).toBe(1266);
    expect(samplesFor(10, 100, 50)).toBe(50);
    expect(samplesFor(300, 5000, 10_000_000)).toBe(600_000);
    expect(samplesFor(5, null, 100_000)).toBeGreaterThan(1000);
  });
});
