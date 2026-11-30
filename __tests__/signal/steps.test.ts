// The signal steps as PrepFlow runs them: on a table made by the recorder from the simulated boards, one session at a time.
import { describe, it, expect } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { getTransform, getAllTransforms, defaultParams } from "../../lib/ml/preprocessing/registry";
import { Recording } from "../../lib/dataHub/streaming/recording";
import { simulateLines, seededRandom, type SimulatorConfig } from "../../lib/dataHub/streaming/simulator";
import { appendFrames, recordingToDataFrame } from "../../lib/dataHub/streaming/recordingFrame";
import { butterworth, sosfiltfilt, findPeaks, windowFeatures, welch } from "../../lib/signal";
import type { DataFrame, CellValue } from "../../lib/ml/preprocessing/types";

const enc = new TextEncoder();

/** A table the recorder would save: a simulated board, recorded for `seconds`. */
function recorded(config: SimulatorConfig, seconds: number, session = "s1", options: { label?: (rowIndex: number) => string | null } = {}): DataFrame {
  const count = Math.round(seconds * config.rateHz) + 1;
  const r = new Recording({ session, format: "auto", time: config.withClock ? "auto" : { source: "rate", declaredRateHz: config.rateHz } });
  const lines = simulateLines(config, count);
  const random = seededRandom(5);
  const bytes = enc.encode(lines.join("\n") + "\n");
  let at = 1_000_000;
  for (let i = 0; i < bytes.length; ) {
    const size = 1 + Math.floor(random() * 50);
    r.push(bytes.slice(i, i + size), at);
    at += 4;
    i += size;
  }
  if (options.label) {
    // Re-push with labels: simpler to label the finished table below.
  }
  const df = recordingToDataFrame(r.snapshot(), session);
  if (options.label) {
    const labels = Array.from({ length: df.rowCount }, (_, i) => options.label!(i));
    df.columns.push({ name: "label", type: "string", values: labels });
  }
  return df;
}

const run = (id: string, df: DataFrame, params: Record<string, unknown>) => getTransform(id)!.fitTransform(df, params as never).result;
const col = (df: DataFrame, name: string): CellValue[] => df.columns.find((c) => c.name === name)!.values;
const nums = (df: DataFrame, name: string): number[] => col(df, name).map((v) => (v === null ? NaN : (v as number)));
const names = (df: DataFrame) => df.columns.map((c) => c.name);

const mains: SimulatorConfig = { scenario: "mains", rateHz: 200, withClock: true };
const motion: SimulatorConfig = { scenario: "motion", rateHz: 50, withClock: true };
const heart: SimulatorConfig = { scenario: "heartbeat", rateHz: 125, withClock: false };

describe("the signal steps are registered", () => {
  const ids = ["signal-detrend", "signal-calibrate", "signal-filter", "signal-notch", "signal-smooth", "signal-despike", "signal-envelope", "signal-peaks", "signal-magnitude", "signal-resample", "signal-spectrum", "signal-spectrogram", "signal-window-features"];
  it("all thirteen, in the signal category", () => {
    for (const id of ids) expect(getTransform(id)?.category, id).toBe("signal");
    expect(getAllTransforms().filter((t) => t.category === "signal")).toHaveLength(ids.length);
  });
  it("each runs with its own defaults once given channels, and says what it did", () => {
    const df = recorded(mains, 6);
    for (const id of ids) {
      const params = { ...defaultParams(id), columns: ["signal"] };
      if (id === "signal-magnitude") params.columns = ["signal", "ms"];
      if (id === "signal-window-features") Object.assign(params, { windowSeconds: 1, hopSeconds: 1 });
      const result = run(id, df, params);
      expect(result.diagnostics.length, id).toBeGreaterThan(0);
      expect(result.df.rowCount, id).toBeGreaterThan(0);
    }
  });
});

describe("filters", () => {
  it("low-pass gives exactly what lib/signal gives, in a new column beside the original", () => {
    const df = recorded(mains, 10);
    const out = run("signal-filter", df, { columns: ["signal"], kind: "lowpass", cutoffHz: 25, order: 4, zeroPhase: true }).df;
    expect(names(out).slice(names(df).indexOf("signal"), names(df).indexOf("signal") + 2)).toEqual(["signal", "signal_filtered"]);
    const fs = 1 / (nums(df, "t")[1] - nums(df, "t")[0]);
    const expected = sosfiltfilt(butterworth({ kind: "lowpass", order: 4, cutoffHz: 25, sampleRate: fs }), nums(df, "signal"));
    nums(out, "signal_filtered").forEach((v, i) => expect(v).toBeCloseTo(expected[i], 9));
    // The original is untouched.
    expect(col(out, "signal")).toEqual(col(df, "signal"));
  });

  it("replaces the channel when asked", () => {
    const df = recorded(mains, 6);
    const out = run("signal-filter", df, { columns: ["signal"], kind: "lowpass", cutoffHz: 25, output: "replace" }).df;
    expect(names(out)).toEqual(names(df));
    expect(col(out, "signal")).not.toEqual(col(df, "signal"));
  });

  it("works on each session apart: another recording does not leak into this one", () => {
    const a = recorded(mains, 6, "a");
    const b = recorded({ ...mains, seed: 99 }, 6, "b");
    // Put a big offset on b so any leakage across the join would show.
    b.columns.find((c) => c.name === "signal")!.values = nums(b, "signal").map((v) => v + 50);
    const both = appendFrames(a, b);
    const together = nums(run("signal-filter", both, { columns: ["signal"], kind: "lowpass", cutoffHz: 25 }).df, "signal_filtered");
    const alone = nums(run("signal-filter", a, { columns: ["signal"], kind: "lowpass", cutoffHz: 25 }).df, "signal_filtered");
    alone.forEach((v, i) => expect(together[i]).toBeCloseTo(v, 9));
    const bAlone = nums(run("signal-filter", b, { columns: ["signal"], kind: "lowpass", cutoffHz: 25 }).df, "signal_filtered");
    bAlone.forEach((v, i) => expect(together[alone.length + i]).toBeCloseTo(v, 9));
  });

  it("takes the sample rate from the time column and refuses a cutoff the rate cannot hold", () => {
    const df = recorded(motion, 6); // 50 Hz
    expect(() => run("signal-filter", df, { columns: ["ax"], kind: "lowpass", cutoffHz: 30 })).toThrow(/below 25 Hz/);
    expect(() => run("signal-filter", df, { columns: ["ax"], kind: "bandpass", lowCutoffHz: 10, highCutoffHz: 5 })).toThrow(/lower cutoff/);
    expect(() => run("signal-filter", df, { columns: [] })).toThrow(/at least one channel/);
    expect(() => run("signal-filter", df, { columns: ["nope"], cutoffHz: 5 })).toThrow(/no column/);
  });

  it("needs a time column or a rate", () => {
    const df = recorded(mains, 4);
    const noTime: DataFrame = { ...df, columns: df.columns.filter((c) => c.name !== "t") };
    expect(() => run("signal-filter", noTime, { columns: ["signal"], kind: "lowpass", cutoffHz: 10 })).toThrow(/no time column/);
    const out = run("signal-filter", noTime, { columns: ["signal"], kind: "lowpass", cutoffHz: 10, sampleRateHz: 200 }).df;
    expect(nums(out, "signal_filtered").filter(Number.isFinite).length).toBe(df.rowCount);
  });

  it("a session too short for zero-phase filtering is left out and said so", () => {
    const long = recorded(mains, 6, "long");
    const short = recorded(mains, 0.05, "short"); // 11 samples
    const both = appendFrames(long, short);
    const result = run("signal-filter", both, { columns: ["signal"], kind: "lowpass", cutoffHz: 25 });
    const filtered = nums(result.df, "signal_filtered");
    expect(filtered.slice(0, long.rowCount).every(Number.isFinite)).toBe(true);
    expect(filtered.slice(long.rowCount).every(Number.isNaN)).toBe(true);
    expect(result.diagnostics.join(" ")).toMatch(/short.*zero-phase filtering needs more than/);
  });

  it("causal filtering does not start with a jump on a signal that has an offset", () => {
    const df = recorded(mains, 4);
    df.columns.find((c) => c.name === "signal")!.values = nums(df, "signal").map((v) => v + 100);
    const out = nums(run("signal-filter", df, { columns: ["signal"], kind: "lowpass", cutoffHz: 20, zeroPhase: false }).df, "signal_filtered");
    expect(Math.abs(out[0] - 100)).toBeLessThan(3);
  });

  it("missing readings are bridged while filtering and left empty afterwards", () => {
    const df = recorded(mains, 6);
    const values = col(df, "signal").slice();
    values[100] = null;
    values[101] = null;
    df.columns.find((c) => c.name === "signal")!.values = values;
    const result = run("signal-filter", df, { columns: ["signal"], kind: "lowpass", cutoffHz: 25 });
    const out = col(result.df, "signal_filtered");
    expect(out[100]).toBeNull();
    expect(out[101]).toBeNull();
    expect(typeof out[99]).toBe("number");
    expect(result.diagnostics.join(" ")).toMatch(/2 missing samples were bridged/);
  });

  it("the notch removes 50 Hz hum and keeps the slow waves", () => {
    const df = recorded(mains, 10);
    const out = run("signal-notch", df, { columns: ["signal"], frequencyHz: 50, quality: 30 }).df;
    const spectrum = (x: number[]) => welch(Float64Array.from(x), 200, { segmentLength: 400 });
    const before = spectrum(nums(df, "signal"));
    const after = spectrum(nums(out, "signal_notched"));
    const bin = (hz: number) => Math.round(hz / (200 / 400));
    expect(after.power[bin(50)]).toBeLessThan(before.power[bin(50)] / 1000);
    expect(after.power[bin(3)]).toBeGreaterThan(before.power[bin(3)] * 0.9);
  });
});

describe("smoothing, spikes and trends", () => {
  it("moving average, median and Savitzky–Golay each run, and the median ignores a single bad reading", () => {
    const df = recorded({ scenario: "temperature", rateHz: 5, withClock: false }, 60);
    for (const method of ["moving_average", "median", "savgol"]) {
      const out = run("signal-smooth", df, { columns: ["temp"], method, windowSamples: 9, polyorder: 2 }).df;
      expect(nums(out, "temp_smooth").filter(Number.isFinite).length).toBe(df.rowCount);
    }
    const spiky = recorded({ scenario: "mains", rateHz: 100, withClock: false }, 5);
    const v = col(spiky, "signal").slice();
    v[200] = 500;
    spiky.columns.find((c) => c.name === "signal")!.values = v;
    expect(Math.abs(nums(run("signal-smooth", spiky, { columns: ["signal"], method: "median", windowSamples: 5 }).df, "signal_smooth")[200])).toBeLessThan(5);
    expect(nums(run("signal-smooth", spiky, { columns: ["signal"], method: "moving_average", windowSamples: 5 }).df, "signal_smooth")[200]).toBeGreaterThan(90);
  });

  it("refuses an even median window and a polynomial as large as the window", () => {
    const df = recorded(mains, 3);
    expect(() => run("signal-smooth", df, { columns: ["signal"], method: "median", windowSamples: 8 })).toThrow(/odd/);
    expect(() => run("signal-smooth", df, { columns: ["signal"], method: "savgol", windowSamples: 5, polyorder: 5 })).toThrow(/smaller than the window/);
  });

  it("finds the bad temperature readings and says which they were", () => {
    const df = recorded({ scenario: "temperature", rateHz: 5, withClock: false }, 240);
    const glitches = nums(df, "temp").filter((v) => v === -127 || v === 85).length;
    expect(glitches).toBeGreaterThan(3);
    const out = run("signal-despike", df, { columns: ["temp"], windowSamples: 11, sigmas: 3 }).df;
    const flagged = col(out, "temp_spike").filter((v) => v === true).length;
    expect(flagged).toBeGreaterThanOrEqual(glitches);
    expect(Math.min(...nums(out, "temp_clean"))).toBeGreaterThan(20);
    expect(names(out)).toContain("temp_clean");
  });

  it("removes a drift and an offset", () => {
    const df = recorded(mains, 5);
    const drift = nums(df, "signal").map((v, i) => v + 0.05 * i + 10);
    df.columns.find((c) => c.name === "signal")!.values = drift;
    const out = nums(run("signal-detrend", df, { columns: ["signal"], kind: "linear" }).df, "signal_detrended");
    const mean = out.reduce((s, v) => s + v, 0) / out.length;
    expect(Math.abs(mean)).toBeLessThan(1e-9);
    const slope = (out[out.length - 1] - out[0]) / out.length;
    expect(Math.abs(slope)).toBeLessThan(0.005);
  });

  it("calibrates by gain and offset, or from two known readings", () => {
    const df: DataFrame = { rowCount: 3, columns: [{ name: "raw", type: "float64", values: [0, 512, 1023] }, { name: "t", type: "float64", values: [0, 1, 2] }] };
    expect(nums(run("signal-calibrate", df, { columns: ["raw"], mode: "gain_offset", gain: 0.5, offset: -1 }).df, "raw_cal")).toEqual([-1, 255, 510.5]);
    const two = nums(run("signal-calibrate", df, { columns: ["raw"], mode: "two_point", rawLow: 0, refLow: 0, rawHigh: 1023, refHigh: 100 }).df, "raw_cal");
    expect(two[0]).toBeCloseTo(0, 9);
    expect(two[2]).toBeCloseTo(100, 9);
    expect(two[1]).toBeCloseTo(50.0489, 3);
    expect(() => run("signal-calibrate", df, { columns: ["raw"], mode: "two_point", rawLow: 5, rawHigh: 5 })).toThrow(/different/);
  });

  it("an envelope follows the swings", () => {
    const n = 800;
    const t = Array.from({ length: n }, (_, i) => i / 200);
    const swing = t.map((x) => 2 * Math.sin(2 * Math.PI * 20 * x));
    const df: DataFrame = { rowCount: n, columns: [{ name: "t", type: "float64", values: t }, { name: "v", type: "float64", values: swing }] };
    const hil = nums(run("signal-envelope", df, { columns: ["v"], method: "hilbert" }).df, "v_envelope").slice(100, 700);
    expect(Math.min(...hil)).toBeGreaterThan(1.8);
    expect(Math.max(...hil)).toBeLessThan(2.2);
    const rms = nums(run("signal-envelope", df, { columns: ["v"], method: "rms", windowSamples: 20 }).df, "v_envelope").slice(100, 700);
    expect(rms[0]).toBeCloseTo(Math.SQRT2, 1);
  });
});

describe("peaks", () => {
  it("marks about one peak per heartbeat", () => {
    const df = recorded(heart, 20); // 72 beats a minute
    const result = run("signal-peaks", df, { columns: ["ecg"], minProminence: 0.5, minDistanceSeconds: 0.3 });
    const flags = col(result.df, "ecg_peak");
    const beats = flags.filter((v) => v === true).length;
    expect(beats).toBeGreaterThanOrEqual(22);
    expect(beats).toBeLessThanOrEqual(25);
    // It matches the library, given the same settings.
    const direct = findPeaks(nums(df, "ecg"), { prominence: 0.5, distance: 0.3 * 125 });
    expect(beats).toBe(direct.length);
    expect(names(result.df)).toContain("ecg_peak");
    expect(names(result.df)).not.toContain("ecg_filtered");
  });
});

describe("vector magnitude", () => {
  it("combines the three axes, and can take each axis's average out first", () => {
    const df = recorded(motion, 8);
    const plain = nums(run("signal-magnitude", df, { columns: ["ax", "ay", "az"], outputColumn: "m" }).df, "m");
    const ax = nums(df, "ax"), ay = nums(df, "ay"), az = nums(df, "az");
    expect(plain[10]).toBeCloseTo(Math.hypot(ax[10], ay[10], az[10]), 12);
    const centred = nums(run("signal-magnitude", df, { columns: ["ax", "ay", "az"], outputColumn: "m", removeMean: true }).df, "m");
    const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
    expect(centred[10]).toBeCloseTo(Math.hypot(ax[10] - mean(ax), ay[10] - mean(ay), az[10] - mean(az)), 12);
    expect(() => run("signal-magnitude", df, { columns: ["ax"] })).toThrow(/at least two/);
  });
});

describe("resampling", () => {
  it("puts an unevenly timed recording on a regular grid, interpolating the channels", () => {
    const t = [0, 0.1, 0.25, 0.3, 0.5, 0.6, 1.0];
    const v = t.map((x) => 2 * x + 1);
    const df: DataFrame = { rowCount: t.length, columns: [{ name: "session", type: "string", values: t.map(() => "a") }, { name: "t", type: "float64", values: t }, { name: "v", type: "float64", values: v }, { name: "tag", type: "string", values: ["a", "b", "c", "d", "e", "f", "g"] }] };
    const out = run("signal-resample", df, { columns: ["v"], targetRateHz: 10, method: "linear" }).df;
    expect(out.rowCount).toBe(11);
    expect(nums(out, "t").map((x) => +x.toFixed(9))).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]);
    nums(out, "v").forEach((x, i) => expect(x).toBeCloseTo(2 * (i / 10) + 1, 9));
    // A column that is not a channel takes the nearest sample's value.
    expect(col(out, "tag")[0]).toBe("a");
    expect(col(out, "tag")[10]).toBe("g");
    expect(col(out, "session").every((s) => s === "a")).toBe(true);
  });

  it("does not draw a line across a stall longer than the limit", () => {
    const t = [0, 0.1, 0.2, 2.0, 2.1, 2.2];
    const df: DataFrame = { rowCount: 6, columns: [{ name: "t", type: "float64", values: t }, { name: "v", type: "float64", values: [1, 1, 1, 2, 2, 2] }] };
    const filled = nums(run("signal-resample", df, { columns: ["v"], targetRateHz: 10 }).df, "v");
    expect(filled.every(Number.isFinite)).toBe(true);
    const gapped = nums(run("signal-resample", df, { columns: ["v"], targetRateHz: 10, maxGapSeconds: 0.5 }).df, "v");
    expect(gapped.filter(Number.isNaN).length).toBeGreaterThan(10);
    expect(gapped[0]).toBe(1);
    expect(gapped[gapped.length - 1]).toBe(2);
  });

  it("lowering a regular signal's rate with polyphase keeps the slow wave and numbers the rows again in every session", () => {
    const a = recorded(mains, 8, "a");
    const b = recorded(mains, 8, "b");
    const both = appendFrames(a, b);
    const out = run("signal-resample", both, { columns: ["signal"], targetRateHz: 100, method: "polyphase" }).df;
    expect(out.rowCount).toBeGreaterThan(1500);
    expect(out.rowCount).toBeLessThan(1700);
    const seq = nums(out, "seq");
    expect(seq[0]).toBe(0);
    expect(seq[seq.length - 1]).toBe(seq.filter((s) => s === 0).length === 2 ? out.rowCount / 2 - 1 : -1);
    expect(() => run("signal-resample", both, { columns: ["signal"], targetRateHz: 123.457, method: "polyphase" })).toThrow(/not a simple ratio of the measured 200 Hz/);
  });
});

describe("spectra", () => {
  it("the spectrum shows the 3 Hz and 17 Hz waves and the 50 Hz hum as the three tallest peaks", () => {
    const df = recorded(mains, 10);
    const out = run("signal-spectrum", df, { columns: ["signal"], method: "welch", segmentSamples: 400, overlap: 0.5 }).df;
    expect(names(out)).toEqual(["session", "channel", "frequency_hz", "power"]);
    const f = nums(out, "frequency_hz"), p = nums(out, "power");
    const peaks = findPeaks(p).sort((a, b) => b.height - a.height).slice(0, 3).map((pk) => Math.round(f[pk.index])).sort((a, b) => a - b);
    expect(peaks).toEqual([3, 17, 50]);
    expect(Math.max(...f)).toBeCloseTo(100, 9);
  });

  it("the amplitude spectrum reads a tone's size straight off the chart, in decibels if asked", () => {
    const n = 1000;
    const df: DataFrame = { rowCount: n, columns: [{ name: "t", type: "float64", values: Array.from({ length: n }, (_, i) => i / 100) }, { name: "v", type: "float64", values: Array.from({ length: n }, (_, i) => 3 * Math.sin(2 * Math.PI * 10 * (i / 100))) }] };
    const out = run("signal-spectrum", df, { columns: ["v"], method: "amplitude" }).df;
    expect(names(out)).toEqual(["channel", "frequency_hz", "amplitude"]);
    const f = nums(out, "frequency_hz"), a = nums(out, "amplitude");
    expect(Math.max(...a)).toBeCloseTo(3, 1);
    expect(f[a.indexOf(Math.max(...a))]).toBeCloseTo(10, 6);
    const db = run("signal-spectrum", df, { columns: ["v"], method: "amplitude", scale: "db" }).df;
    expect(names(db)[2]).toBe("amplitude_db");
    expect(Math.max(...nums(db, "amplitude_db"))).toBeCloseTo(20 * Math.log10(3), 1);
    expect(Math.max(...nums(run("signal-spectrum", df, { columns: ["v"], method: "amplitude", maxFrequencyHz: 20 }).df, "frequency_hz"))).toBeCloseTo(20, 6);
  });

  it("a spectrogram has one row per time, frequency and channel", () => {
    const df = recorded(mains, 6);
    const out = run("signal-spectrogram", df, { columns: ["signal"], segmentSamples: 128, overlap: 0.5, maxFrequencyHz: 60 }).df;
    expect(names(out)).toEqual(["session", "channel", "time_s", "frequency_hz", "power_db"]);
    const frames = new Set(nums(out, "time_s")).size;
    const freqs = new Set(nums(out, "frequency_hz")).size;
    expect(out.rowCount).toBe(frames * freqs);
    expect(Math.max(...nums(out, "frequency_hz"))).toBeLessThanOrEqual(60);
  });
});

describe("window features", () => {
  it("one row per window, equal to lib/signal on the same samples, with the label of the main gesture", () => {
    const df = recorded(motion, 32, "s1", { label: (i) => (i < 800 ? "idle" : "shake") });
    const result = run("signal-window-features", df, { columns: ["ax", "ay", "az"], windowSeconds: 2, hopSeconds: 2, features: ["mean", "std", "rms", "dominant_frequency"], labelRule: "majority" });
    const out = result.df;
    expect(names(out).slice(0, 5)).toEqual(["session", "window_start", "window_end", "samples", "label"]);
    expect(names(out)).toContain("ax_dominant_frequency");
    expect(names(out)).toContain("az_rms");
    expect(out.rowCount).toBe(Math.floor((df.rowCount - 100) / 100) + 1);
    expect(nums(out, "window_start").slice(0, 3)).toEqual([0, 2, 4]);
    const ax = nums(df, "ax").slice(0, 100);
    const direct = windowFeatures(ax, ["mean", "std", "rms", "dominant_frequency"], { sampleRateHz: 50 });
    expect(nums(out, "ax_mean")[0]).toBeCloseTo(direct.mean, 12);
    expect(nums(out, "ax_std")[0]).toBeCloseTo(direct.std, 12);
    expect(nums(out, "ax_dominant_frequency")[0]).toBeCloseTo(direct.dominant_frequency, 12);
    const labels = col(out, "label");
    expect(labels[0]).toBe("idle");
    expect(labels[labels.length - 1]).toBe("shake");
    // A waving window moves more than an idle one.
    expect(nums(out, "ax_std")[nums(out, "ax_std").length - 1]).toBeGreaterThan(nums(out, "ax_std")[0] * 5);
  });

  it("can keep only clean windows when a window holds two labels", () => {
    const df = recorded(motion, 20, "s1", { label: (i) => (i < 150 ? "idle" : "wave") });
    const mixed = run("signal-window-features", df, { columns: ["ax"], windowSeconds: 2, hopSeconds: 2, features: ["mean"], labelRule: "majority" }).df;
    const clean = run("signal-window-features", df, { columns: ["ax"], windowSeconds: 2, hopSeconds: 2, features: ["mean"], labelRule: "drop_mixed" });
    expect(clean.df.rowCount).toBe(mixed.rowCount - 1);
    expect(clean.diagnostics.join(" ")).toMatch(/1 window dropped/);
  });

  it("can keep only labelled windows", () => {
    const df = recorded(motion, 12, "s1", { label: (i) => (i >= 300 ? "wave" : null) });
    const out = run("signal-window-features", df, { columns: ["ax"], windowSeconds: 2, hopSeconds: 2, features: ["mean"], onlyLabeled: true }).df;
    expect(col(out, "label").every((l) => l === "wave")).toBe(true);
    expect(out.rowCount).toBe(3);
  });

  it("adds the power inside the bands it is given, and refuses a band it cannot read", () => {
    const df = recorded(mains, 8);
    const out = run("signal-window-features", df, { columns: ["signal"], windowSeconds: 2, hopSeconds: 2, features: [], bands: "2-4, 45-55" }).df;
    expect(names(out)).toContain("signal_power_2_4");
    expect(names(out)).toContain("signal_power_45_55");
    expect(nums(out, "signal_power_2_4")[0]).toBeGreaterThan(0);
    expect(() => run("signal-window-features", df, { columns: ["signal"], bands: "five to ten" })).toThrow(/not a band/);
    expect(() => run("signal-window-features", df, { columns: ["signal"], features: [], bands: "" })).toThrow(/at least one feature/);
  });

  it("drops windows where the board stalled", () => {
    const df = recorded(motion, 12);
    const ax = col(df, "ax").slice();
    for (let i = 100; i < 200; i++) ax[i] = null;
    df.columns.find((c) => c.name === "ax")!.values = ax;
    const result = run("signal-window-features", df, { columns: ["ax"], windowSeconds: 2, hopSeconds: 2, features: ["mean"] });
    expect(result.df.rowCount).toBe(5);
    expect(result.diagnostics.join(" ")).toMatch(/1 window dropped/);
  });
});
