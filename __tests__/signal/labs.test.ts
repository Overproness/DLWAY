// The labs keep no private pipeline: what they show is what the PrepFlow steps do and what the SciPy / OpenCV code does.
import { describe, it, expect, afterAll } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { setVisionIO } from "../../lib/ml/preprocessing/transforms/imaging/visionIO";
import { labPrepFlowSteps, labPython, type LabConfig } from "../../lib/signal/labCode";
import { prepFlowStepFor } from "../../lib/vision/prepflowMap";
import { OPERATIONS, applyStep, defaultStep, fromRgb, gray, type Raster, type VisionStep } from "../../lib/vision";
import { Recording } from "../../lib/dataHub/streaming/recording";
import { simulateLines } from "../../lib/dataHub/streaming/simulator";
import { recordingToDataFrame } from "../../lib/dataHub/streaming/recordingFrame";
import ref from "../fixtures/vision/reference.json";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

const enc = new TextEncoder();

describe("Signal Lab", () => {
  const config: LabConfig = {
    session: "2026-11-25 14:03",
    channel: "signal",
    sampleRateHz: 200,
    notch: { frequencyHz: 50, quality: 30 },
    filter: { kind: "lowpass", order: 4, cutoffHz: 25, lowCutoffHz: 5, highCutoffHz: 20, zeroPhase: true },
    smooth: { method: "savgol", windowSamples: 11, polyorder: 3 },
    spectrum: { method: "welch", segmentSamples: 256 },
  };

  it("writes the code for what is on screen, in order", () => {
    const code = labPython(config);
    const at = (s: string) => code.indexOf(s);
    expect(code).toContain('one = df[df["session"] == "2026-11-25 14:03"].sort_values("t")');
    expect(code).toContain('x = one["signal"].to_numpy(dtype=float)');
    expect(at("iirnotch")).toBeGreaterThan(0);
    expect(at("signal.butter(4, 25, btype=\"lowpass\", fs=fs, output=\"sos\")")).toBeGreaterThan(at("iirnotch"));
    expect(code).toContain("signal.sosfiltfilt(sos, y)");
    expect(at("savgol_filter(y, 11, 3)")).toBeGreaterThan(at("sosfiltfilt"));
    expect(at("signal.welch(y, fs=fs, nperseg=256)")).toBeGreaterThan(at("savgol_filter"));
  });

  it("leaves out what is switched off, and writes a causal or band filter as such", () => {
    const code = labPython({ ...config, notch: null, smooth: null, filter: { ...config.filter!, kind: "bandpass", zeroPhase: false }, spectrum: { method: "amplitude", segmentSamples: 256 } });
    expect(code).not.toContain("iirnotch");
    expect(code).not.toContain("savgol");
    expect(code).toContain('signal.butter(4, [5, 20], btype="bandpass"');
    expect(code).toContain("sosfilt_zi");
    expect(code).toContain("np.fft.rfft");
  });

  it("is runnable Python in the way it quotes names", () => {
    const code = labPython({ ...config, session: 'say "hi"' });
    expect(code).toContain('== "say \\"hi\\""');
  });

  it("the PrepFlow steps it lists give the same numbers as the chain the lab draws", () => {
    const r = new Recording({ session: "s", format: "auto", time: "auto" });
    r.push(enc.encode(simulateLines({ scenario: "mains", rateHz: 200, withClock: true }, 1500).join("\n") + "\n"), 1_000_000);
    const df: DataFrame = recordingToDataFrame(r.snapshot(), "s");
    const steps = labPrepFlowSteps(config);
    expect(steps.map((s) => s.transformId)).toEqual(["signal-notch", "signal-filter", "signal-smooth", "signal-spectrum"]);
    let table = df;
    for (const step of steps.slice(0, 3)) table = getTransform(step.transformId)!.fitTransform(table, step.params as never).result.df;
    // The chain replaced the channel in place, step after step.
    expect(table.columns.map((c) => c.name)).toEqual(df.columns.map((c) => c.name));
    const before = df.columns.find((c) => c.name === "signal")!.values as number[];
    const after = table.columns.find((c) => c.name === "signal")!.values as number[];
    expect(after).not.toEqual(before);
    expect(Math.max(...after.map(Math.abs))).toBeLessThan(Math.max(...before.map(Math.abs)));
    const spectrum = getTransform("signal-spectrum")!.fitTransform(table, steps[3].params as never).result.df;
    expect(spectrum.rowCount).toBeGreaterThan(100);
  });
});

describe("Image Lab", () => {
  const store = new Map<string, Raster>();
  const written = new Map<string, Raster>();
  setVisionIO({
    read: async (cell) => store.get(cell) ?? null,
    write: async (raster) => {
      const key = `out-${written.size + 1}`;
      written.set(key, raster);
      return key;
    },
  });
  afterAll(() => setVisionIO(null));
  const rgb = fromRgb(ref.width, ref.height, ref.rgb);
  const binary = gray(ref.width, ref.height, ref.binary);

  it("every operation maps to a PrepFlow step that gives exactly the lab's picture", async () => {
    for (const info of OPERATIONS) {
      const step = defaultStep(info.op);
      // A colour mask needs colour; a threshold or morphology step is meant for grey. Both are given what they would be given in a flow.
      const input = info.op === "color_mask" || info.op === "grayscale" ? rgb : info.group === "Shapes" ? binary : rgb;
      store.clear();
      written.clear();
      store.set("img", input);
      const spec = prepFlowStepFor(step);
      const transform = getTransform(spec.transformId)!;
      expect(transform, info.op).toBeDefined();
      const frame: DataFrame = { rowCount: 1, columns: [{ name: "image", type: "string", values: ["img"] }] };
      const { result } = await transform.fitAsync!(frame, spec.params as never);
      const key = result.df.columns.find((c) => c.name === "image")!.values[0] as string;
      const stored = written.get(key)!;
      const direct = applyStep(input, step);
      expect(stored.channels, info.op).toBe(direct.channels);
      expect(Array.from(stored.data), info.op).toEqual(Array.from(direct.data));
    }
  });

  it("a chain of two operations is two steps, each over the picture column", async () => {
    store.clear();
    written.clear();
    store.set("img", rgb);
    const stack: VisionStep[] = [{ op: "grayscale" }, { op: "canny", low: 50, high: 150, l2: false, auto: false }];
    let frame: DataFrame = { rowCount: 1, columns: [{ name: "image", type: "string", values: ["img"] }] };
    for (const step of stack) {
      const spec = prepFlowStepFor(step);
      frame = (await getTransform(spec.transformId)!.fitAsync!(frame, spec.params as never)).result.df;
      // The result is a new stored picture; the next step reads it.
      const key = frame.columns[0].values[0] as string;
      store.set(key, written.get(key)!);
    }
    const final = written.get(frame.columns[0].values[0] as string)!;
    expect(Array.from(final.data)).toEqual(ref.canny["50_150"]);
  });
});
