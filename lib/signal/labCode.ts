// What the Signal Lab shows on screen, written out twice: as the SciPy a student could run in a notebook, and as the PrepFlow steps
// that do the same to every session of a dataset. The lab never keeps a private pipeline; this is the whole of it.

export type LabFilterKind = "lowpass" | "highpass" | "bandpass" | "bandstop";

export interface LabConfig {
  /** The session and channel shown, for the comments in the code and the step settings. */
  session: string;
  channel: string;
  /** The measured sample rate of that session. */
  sampleRateHz: number;
  notch: { frequencyHz: number; quality: number } | null;
  filter: { kind: LabFilterKind; order: number; cutoffHz: number; lowCutoffHz: number; highCutoffHz: number; zeroPhase: boolean } | null;
  smooth: { method: "moving_average" | "median" | "savgol"; windowSamples: number; polyorder: number } | null;
  spectrum: { method: "welch" | "amplitude"; segmentSamples: number };
}

export interface PrepFlowStepSpec {
  transformId: string;
  /** The settings to give the step. */
  params: Record<string, unknown>;
  /** One line for the list. */
  summary: string;
}

const num = (v: number): string => String(Number(v.toPrecision(10)));

/** The PrepFlow steps, in order, that give the same result on every session. */
export function labPrepFlowSteps(config: LabConfig): PrepFlowStepSpec[] {
  const steps: PrepFlowStepSpec[] = [];
  const column = config.channel;
  // Each step works on the previous step's result column, so the chain is written with "replace".
  if (config.notch) {
    steps.push({ transformId: "signal-notch", params: { columns: [column], frequencyHz: config.notch.frequencyHz, quality: config.notch.quality, output: "replace" }, summary: `Remove mains hum: notch at ${config.notch.frequencyHz} Hz` });
  }
  if (config.filter) {
    const f = config.filter;
    const band = f.kind === "bandpass" || f.kind === "bandstop";
    steps.push({
      transformId: "signal-filter",
      params: { columns: [column], kind: f.kind, order: f.order, ...(band ? { lowCutoffHz: f.lowCutoffHz, highCutoffHz: f.highCutoffHz } : { cutoffHz: f.cutoffHz }), zeroPhase: f.zeroPhase, output: "replace" },
      summary: `Filter: ${f.kind} ${band ? `${f.lowCutoffHz}–${f.highCutoffHz}` : f.cutoffHz} Hz, order ${f.order}${f.zeroPhase ? ", zero phase" : ""}`,
    });
  }
  if (config.smooth) {
    steps.push({ transformId: "signal-smooth", params: { columns: [column], method: config.smooth.method, windowSamples: config.smooth.windowSamples, polyorder: config.smooth.polyorder, output: "replace" }, summary: `Smooth: ${config.smooth.method.replace("_", " ")} over ${config.smooth.windowSamples} samples` });
  }
  steps.push({
    transformId: "signal-spectrum",
    params: { columns: [column], method: config.spectrum.method, segmentSamples: config.spectrum.segmentSamples },
    summary: `Spectrum (${config.spectrum.method === "welch" ? "Welch" : "amplitude"})`,
  });
  return steps;
}

/** SciPy code for what is on screen: load the session, apply each chosen step, and take the spectrum. */
export function labPython(config: LabConfig): string {
  const lines: string[] = [
    "import numpy as np",
    "import pandas as pd",
    "from scipy import signal",
    "",
    '# Export the dataset from Data Hub as CSV, or read it however you like.',
    'df = pd.read_csv("recording.csv")',
    `one = df[df["session"] == ${JSON.stringify(config.session)}].sort_values("t")`,
    `x = one[${JSON.stringify(config.channel)}].to_numpy(dtype=float)`,
    'fs = 1 / np.median(np.diff(one["t"].to_numpy()))' + `   # about ${num(config.sampleRateHz)} Hz`,
    "y = x",
  ];
  if (config.notch) {
    lines.push("", `# Remove ${config.notch.frequencyHz} Hz mains hum`, `b, a = signal.iirnotch(${num(config.notch.frequencyHz)}, ${num(config.notch.quality)}, fs=fs)`, "y = signal.filtfilt(b, a, y)");
  }
  if (config.filter) {
    const f = config.filter;
    const band = f.kind === "bandpass" || f.kind === "bandstop";
    lines.push("", `# ${f.kind} Butterworth filter`, `sos = signal.butter(${f.order}, ${band ? `[${num(f.lowCutoffHz)}, ${num(f.highCutoffHz)}]` : num(f.cutoffHz)}, btype="${f.kind}", fs=fs, output="sos")`, f.zeroPhase ? "y = signal.sosfiltfilt(sos, y)" : "y = signal.sosfilt(sos, y, zi=signal.sosfilt_zi(sos) * y[0])[0]");
  }
  if (config.smooth) {
    const s = config.smooth;
    lines.push("", "# Smoothing");
    if (s.method === "median") lines.push("from scipy import ndimage", `y = ndimage.median_filter(y, size=${s.windowSamples}, mode="nearest")`);
    else if (s.method === "savgol") lines.push(`y = signal.savgol_filter(y, ${s.windowSamples}, ${s.polyorder})`);
    else lines.push(`y = pd.Series(y).rolling(${s.windowSamples}, center=True, min_periods=1).mean().to_numpy()`);
  }
  lines.push("", "# The frequencies in the signal");
  if (config.spectrum.method === "welch") lines.push(`f, power = signal.welch(y, fs=fs, nperseg=${Math.max(8, Math.floor(config.spectrum.segmentSamples))})`);
  else lines.push('window = signal.get_window("hann", len(y))', "amplitude = np.abs(np.fft.rfft((y - y.mean()) * window)) * 2 / window.sum()", "f = np.fft.rfftfreq(len(y), 1 / fs)");
  return lines.join("\n");
}
