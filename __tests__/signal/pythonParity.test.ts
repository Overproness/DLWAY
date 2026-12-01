// The Python the PrepFlow export writes for the signal steps, run in a real Python (NumPy, SciPy, pandas) and compared with the
// browser's own result step by step. If it disagrees, an exported script would not give the table the student saw on screen.
// Skipped when there is no Python with SciPy and pandas; set DLWAY_PREPFLOW_PYTHON to choose one.
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "../../lib/ml/preprocessing/transforms";
import { PYTHON_RUNTIME } from "../../lib/ml/preprocessing/pythonCodeGenerator";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { dfToRecords, type DataFrame } from "../../lib/ml/preprocessing/types";
import { Recording } from "../../lib/dataHub/streaming/recording";
import { simulateLines, type SimulatorConfig } from "../../lib/dataHub/streaming/simulator";
import { appendFrames, recordingToDataFrame } from "../../lib/dataHub/streaming/recordingFrame";

const python = process.env.DLWAY_PREPFLOW_PYTHON ?? "python";
const available = (() => {
  const probe = spawnSync(python, ["-c", "import numpy, scipy, pandas"], { encoding: "utf8" });
  return probe.status === 0;
})();

const enc = new TextEncoder();
function recorded(config: SimulatorConfig, seconds: number, session: string, labelFrom?: number): DataFrame {
  const r = new Recording({ session, format: "auto", time: config.withClock ? "auto" : { source: "rate", declaredRateHz: config.rateHz } });
  r.push(enc.encode(simulateLines(config, Math.round(seconds * config.rateHz) + 1).join("\n") + "\n"), 1_000_000);
  const df = recordingToDataFrame(r.snapshot(), session);
  if (labelFrom !== undefined) df.columns.push({ name: "label", type: "string", values: Array.from({ length: df.rowCount }, (_, i) => (i < labelFrom ? "idle" : "shake")) });
  return df;
}

const mainsA = recorded({ scenario: "mains", rateHz: 200, withClock: true }, 6, "a");
const mainsB = recorded({ scenario: "mains", rateHz: 200, withClock: true, seed: 5 }, 5, "b");
const mains = appendFrames(mainsA, mainsB);
// A few missing readings, to check they are bridged and put back the same way.
mains.columns.find((c) => c.name === "signal")!.values[40] = null;
mains.columns.find((c) => c.name === "signal")!.values[41] = null;
const motion = appendFrames(recorded({ scenario: "motion", rateHz: 50, withClock: true }, 16, "m1", 400), recorded({ scenario: "motion", rateHz: 50, withClock: true, seed: 9 }, 12, "m2", 200));
const heart = recorded({ scenario: "heartbeat", rateHz: 125, withClock: false }, 12, "h");
const temp = recorded({ scenario: "temperature", rateHz: 5, withClock: false }, 120, "t");

interface Case {
  name: string;
  step: string;
  df: DataFrame;
  params: Record<string, unknown>;
}

const cases: Case[] = [
  { name: "detrend", step: "signal-detrend", df: mains, params: { columns: ["signal"], kind: "linear" } },
  { name: "detrend, average only, replacing", step: "signal-detrend", df: mains, params: { columns: ["signal"], kind: "constant", output: "replace" } },
  { name: "calibrate from two readings", step: "signal-calibrate", df: mains, params: { columns: ["signal"], mode: "two_point", rawLow: -2, refLow: 0, rawHigh: 2, refHigh: 100 } },
  { name: "low-pass, zero phase", step: "signal-filter", df: mains, params: { columns: ["signal"], kind: "lowpass", cutoffHz: 25, order: 4, zeroPhase: true } },
  { name: "high-pass, causal", step: "signal-filter", df: mains, params: { columns: ["signal"], kind: "highpass", cutoffHz: 5, order: 2, zeroPhase: false } },
  { name: "band-pass order 3", step: "signal-filter", df: mains, params: { columns: ["signal"], kind: "bandpass", lowCutoffHz: 8, highCutoffHz: 25, order: 3, zeroPhase: true } },
  { name: "band-stop", step: "signal-filter", df: mains, params: { columns: ["signal"], kind: "bandstop", lowCutoffHz: 35, highCutoffHz: 45, order: 2, zeroPhase: true } },
  { name: "filter several channels", step: "signal-filter", df: motion, params: { columns: ["ax", "ay", "az"], kind: "lowpass", cutoffHz: 10, order: 4 } },
  { name: "notch", step: "signal-notch", df: mains, params: { columns: ["signal"], frequencyHz: 50, quality: 30 } },
  { name: "moving average, even window", step: "signal-smooth", df: mains, params: { columns: ["signal"], method: "moving_average", windowSamples: 8 } },
  { name: "median", step: "signal-smooth", df: mains, params: { columns: ["signal"], method: "median", windowSamples: 9 } },
  { name: "Savitzky–Golay", step: "signal-smooth", df: mains, params: { columns: ["signal"], method: "savgol", windowSamples: 11, polyorder: 3 } },
  { name: "despike", step: "signal-despike", df: temp, params: { columns: ["temp"], windowSamples: 11, sigmas: 3 } },
  { name: "Hilbert envelope", step: "signal-envelope", df: mains, params: { columns: ["signal"], method: "hilbert" } },
  { name: "RMS envelope", step: "signal-envelope", df: mains, params: { columns: ["signal"], method: "rms", windowSamples: 25 } },
  { name: "peaks", step: "signal-peaks", df: heart, params: { columns: ["ecg"], minProminence: 0.5, minDistanceSeconds: 0.3 } },
  { name: "vector magnitude, averages removed", step: "signal-magnitude", df: motion, params: { columns: ["ax", "ay", "az"], outputColumn: "movement", removeMean: true } },
  { name: "resample, linear", step: "signal-resample", df: mains, params: { columns: ["signal"], targetRateHz: 120, method: "linear" } },
  { name: "resample, linear, with a gap limit", step: "signal-resample", df: mains, params: { columns: ["signal"], targetRateHz: 90, method: "linear", maxGapSeconds: 0.004 } },
  { name: "resample, polyphase", step: "signal-resample", df: mains, params: { columns: ["signal"], targetRateHz: 100, method: "polyphase" } },
  { name: "spectrum, Welch", step: "signal-spectrum", df: mains, params: { columns: ["signal"], method: "welch", segmentSamples: 200, overlap: 0.5, window: "hamming" } },
  { name: "spectrum, amplitude in decibels", step: "signal-spectrum", df: mains, params: { columns: ["signal"], method: "amplitude", scale: "db", window: "hann", maxFrequencyHz: 60 } },
  { name: "spectrogram", step: "signal-spectrogram", df: mains, params: { columns: ["signal"], segmentSamples: 128, overlap: 0.5, maxFrequencyHz: 70 } },
  { name: "window features", step: "signal-window-features", df: motion, params: { columns: ["ax", "az"], windowSeconds: 2, hopSeconds: 1, features: ["mean", "std", "min", "max", "range", "rms", "median", "iqr", "skew", "kurtosis", "zero_crossings", "mean_abs_change", "slope", "peak_count", "dominant_frequency", "spectral_centroid", "spectral_entropy", "total_power"], bands: "0.5-3, 3-8", labelRule: "drop_mixed" } },
  { name: "window features with the most common label", step: "signal-window-features", df: motion, params: { columns: ["ay"], windowSeconds: 3, hopSeconds: 3, features: ["mean", "std"], labelRule: "majority", onlyLabeled: true } },
];

function runPython(): Record<string, { ok: boolean; columns?: string[]; records?: Record<string, unknown>[]; error?: string }> {
  let stdout = "";
  const driver = [
    PYTHON_RUNTIME,
    "import sys",
    "payload = json.load(open(sys.argv[1], encoding='utf-8'))",
    "out = {}",
    "for case in payload['cases']:",
    "    try:",
    "        frame = pd.DataFrame(case['records'], columns=case['columns'])",
    "        result, _ = _apply_step(case['step'], [frame], case['params'], [])",
    "        result = result.astype(object).where(pd.notna(result), None)",
    "        out[case['name']] = {'ok': True, 'columns': list(result.columns), 'records': result.to_dict(orient='records')}",
    "    except Exception as exc:",
    "        out[case['name']] = {'ok': False, 'error': type(exc).__name__ + ': ' + str(exc)}",
    "print('__RESULT__' + json.dumps(out, default=str))",
  ].join("\n");
  const input = JSON.stringify({ cases: cases.map((c) => ({ name: c.name, step: c.step, params: c.params, columns: c.df.columns.map((x) => x.name), records: dfToRecords(c.df) })) });
  // The runtime is far longer than a command line may be, so the script and its input go through files.
  const dir = mkdtempSync(join(tmpdir(), "dlway-signal-parity-"));
  try {
    writeFileSync(join(dir, "driver.py"), driver, "utf8");
    writeFileSync(join(dir, "input.json"), input, "utf8");
    const result = spawnSync(python, [join(dir, "driver.py"), join(dir, "input.json")], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: 240_000 });
    if (result.status !== 0) throw new Error(`Python failed: ${result.error?.message ?? ""} ${result.stderr?.slice(-2500)}`);
    stdout = result.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const line = stdout.split("\n").find((l) => l.startsWith("__RESULT__"));
  if (!line) throw new Error(`No result from Python: ${stdout.slice(-500)}`);
  return JSON.parse(line.slice("__RESULT__".length));
}

function close(a: unknown, b: unknown, scale: number): boolean {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-7 * Math.max(1, scale) || a === b;
  return a === b;
}

describe.skipIf(!available)("the exported Python gives the table the browser gave", () => {
  const results = available ? runPython() : {};
  for (const c of cases) {
    it(c.name, () => {
      const python = results[c.name];
      expect(python?.error, python?.error).toBeUndefined();
      const ts = getTransform(c.step)!.fitTransform(c.df, c.params as never).result.df;
      expect(python.columns).toEqual(ts.columns.map((x) => x.name));
      expect(python.records!.length).toBe(ts.rowCount);
      for (const column of ts.columns) {
        const scale = Math.max(1, ...column.values.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).map((v) => Math.abs(v)));
        const mismatches: string[] = [];
        for (let i = 0; i < ts.rowCount && mismatches.length < 3; i++) {
          const expected = column.values[i];
          const actual = python.records![i][column.name];
          if (!close(expected, actual, scale)) mismatches.push(`row ${i}: browser ${JSON.stringify(expected)} vs Python ${JSON.stringify(actual)}`);
        }
        expect(mismatches, `column ${column.name}`).toEqual([]);
      }
    });
  }
});
