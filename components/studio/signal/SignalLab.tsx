"use client";

// The Signal Lab: look at one channel of one recording, try a filter and watch what it does to the signal and to its frequencies.
// Everything it shows is made by the same functions the PrepFlow signal steps use (lib/signal, checked against SciPy), and what
// is on screen is written out as the SciPy code and as the PrepFlow steps that repeat it on every session of the dataset.

import { useEffect, useMemo, useState } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getActiveProjectId } from "@/lib/project-store";
import { requestOpenView } from "@/lib/studioNavigation";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { loadSensorTable } from "@/lib/dataHub/streaming/loadSensorTable";
import { RECORDER_COLUMNS, sessionsOf } from "@/lib/dataHub/streaming/recordingFrame";
import { lowerBound } from "@/lib/dataHub/streaming/scopeMath";
import { amplitudeSpectrum, butterworth, butterworthProblem, findPeaks, medianFilter, movingAverage, notch, savitzkyGolay, savitzkyGolayProblem, sosMagnitude, spectrogram, welch, type FilterKind, type Sos } from "@/lib/signal";
import { labPrepFlowSteps, labPython, type LabConfig } from "@/lib/signal/labCode";
import { addStepsToFlow } from "@/lib/ml/preprocessing/addStepsToFlow";
import { useLabs } from "@/lib/studio/labs";
import type { DataFrame } from "@/lib/ml/preprocessing/types";
import { applySections } from "@/lib/ml/preprocessing/transforms/signal/channelSteps";
import { numericValues, prepare, sliceChannel, type Prepared, type SessionData } from "@/lib/ml/preprocessing/transforms/signal/common";
import { Callout, HubButton, Segmented, hubInputClass, hubSelectClass } from "@/components/studio/datahub/ui/hub";
import { Heatmap } from "./Heatmap";
import { LinePlot, type PlotSeries } from "./LinePlot";

type Tab = "time" | "spectrum" | "spectrogram" | "code" | "prepflow";

const MAX_LAB_SAMPLES = 300_000;
const CLOCK_NAMES = /^(ms|millis|micros|us|time|timestamp|elapsed)$/i;

function Section({ title, enabled, onToggle, children }: { title: string; enabled?: boolean; onToggle?: (value: boolean) => void; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-[10px] border border-border bg-card/40 p-2.5">
      <label className="flex items-center gap-2 text-[12px] font-semibold">
        {onToggle && <input type="checkbox" checked={!!enabled} onChange={(e) => onToggle(e.target.checked)} />}
        {title}
      </label>
      {(enabled ?? true) && children}
    </div>
  );
}

function Num({ label, value, onChange, min, max, step }: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number }) {
  return (
    <label className="flex items-center justify-between gap-2 text-[11.5px]">
      <span className="text-muted-foreground">{label}</span>
      <input className={`${hubInputClass} !w-24 !py-[3px]`} type="number" value={Number.isFinite(value) ? value : 0} min={min} max={max} step={step} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function usableChannels(df: DataFrame): string[] {
  return df.columns.filter((c) => (c.type === "float64" || c.type === "int64") && !RECORDER_COLUMNS.includes(c.name) && !CLOCK_NAMES.test(c.name)).map((c) => c.name);
}

export function SignalLab() {
  const datasetId = useLabs((s) => s.signalDatasetId);
  const close = useLabs((s) => s.closeSignal);
  // What was loaded, and for which dataset: a lab opened on another dataset shows loading until that one arrives.
  const [loadedState, setLoaded] = useState<{ datasetId: string; df: DataFrame; name: string; prepared: Prepared } | null>(null);
  const [problemState, setProblem] = useState<{ datasetId: string; message: string } | null>(null);
  const loaded = loadedState && loadedState.datasetId === datasetId ? loadedState : null;
  const problem = problemState && problemState.datasetId === datasetId ? problemState.message : null;
  const loading = datasetId !== null && !loaded && !problem;

  const [tab, setTab] = useState<Tab>("time");
  const [sessionKey, setSessionKey] = useState("");
  const [channel, setChannel] = useState("");
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(1);
  const [useNotch, setUseNotch] = useState(false);
  const [mains, setMains] = useState(50);
  const [quality, setQuality] = useState(30);
  const [useFilter, setUseFilter] = useState(true);
  const [kind, setKind] = useState<FilterKind>("lowpass");
  const [order, setOrder] = useState(4);
  const [cutoff, setCutoff] = useState(10);
  const [lowCut, setLowCut] = useState(5);
  const [highCut, setHighCut] = useState(20);
  const [zeroPhase, setZeroPhase] = useState(true);
  const [useSmooth, setUseSmooth] = useState(false);
  const [smoothMethod, setSmoothMethod] = useState<"moving_average" | "median" | "savgol">("moving_average");
  const [smoothWindow, setSmoothWindow] = useState(9);
  const [polyorder, setPolyorder] = useState(2);
  const [usePeaks, setUsePeaks] = useState(false);
  const [prominence, setProminence] = useState(0.5);
  const [spectrumMethod, setSpectrumMethod] = useState<"welch" | "amplitude">("welch");
  const [segment, setSegment] = useState(256);
  const [decibels, setDecibels] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!datasetId) return;
    const projectId = getActiveProjectId();
    if (!projectId) return;
    let alive = true;
    void loadSensorTable(projectId, datasetId)
      .then(({ df, name }) => {
        if (!alive) return;
        const prepared = prepare(df, {}, { needRate: false });
        const channels = usableChannels(df);
        if (prepared.sessions.length === 0 || channels.length === 0) throw new Error("This does not look like a sensor recording: it needs a time column (t) and at least one number column.");
        setLoaded({ datasetId, df, name, prepared });
        setSessionKey(prepared.sessions[0].key);
        setChannel(channels[0]);
        setFrom(0);
        setTo(1);
      })
      .catch((error) => alive && setProblem({ datasetId, message: error instanceof Error ? error.message : String(error) }));
    return () => {
      alive = false;
    };
  }, [datasetId]);

  const session: SessionData | undefined = loaded?.prepared.sessions.find((s) => s.key === sessionKey);
  const channels = useMemo(() => (loaded ? usableChannels(loaded.df) : []), [loaded]);
  const sessionNames = useMemo(() => (loaded ? sessionsOf(loaded.df) : []), [loaded]);

  const computed = useMemo(() => {
    if (!loaded || !session || !channel || !session.fs) return null;
    const column = loaded.df.columns.find((c) => c.name === channel);
    if (!column) return null;
    const slice = sliceChannel(numericValues(column), session);
    const duration = session.t[session.t.length - 1] || 0;
    const t0 = duration * Math.min(from, to);
    const t1 = duration * Math.max(from, to);
    const i0 = lowerBound(session.t, t0);
    let i1 = Math.max(i0 + 8, lowerBound(session.t, t1) + 1);
    let note: string | null = null;
    if (i1 - i0 > MAX_LAB_SAMPLES) {
      i1 = i0 + MAX_LAB_SAMPLES;
      note = `The lab works on up to ${MAX_LAB_SAMPLES.toLocaleString()} samples at a time, so it stops at second ${session.t[i1 - 1].toFixed(1)}. PrepFlow's steps process the whole recording.`;
    }
    i1 = Math.min(i1, session.t.length);
    const t = session.t.slice(i0, i1);
    const raw = slice.x.slice(i0, i1);
    const fs = session.fs;
    const errors: string[] = [];
    let y: Float64Array = Float64Array.from(raw);
    let sos: Sos[] | null = null;
    const apply = (build: () => Sos[]) => {
      try {
        const sections = build();
        const result = applySections(sections, y, zeroPhase);
        if (result.y) y = result.y;
        else if (result.skip) errors.push(result.skip);
        return sections;
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
        return null;
      }
    };
    if (useNotch) apply(() => notch(mains, quality, fs));
    if (useFilter) {
      const cutoffHz = kind === "bandpass" || kind === "bandstop" ? ([lowCut, highCut] as [number, number]) : cutoff;
      const issue = butterworthProblem({ kind, order, cutoffHz, sampleRate: fs });
      if (issue) errors.push(issue);
      else sos = apply(() => butterworth({ kind, order, cutoffHz, sampleRate: fs }));
    }
    if (useSmooth) {
      try {
        if (smoothMethod === "median") y = medianFilter(y, smoothWindow % 2 === 0 ? smoothWindow + 1 : smoothWindow);
        else if (smoothMethod === "savgol") {
          const issue = savitzkyGolayProblem(smoothWindow, polyorder);
          if (issue) errors.push(issue);
          else y = savitzkyGolay(y, smoothWindow, polyorder, "interp");
        } else y = movingAverage(y, smoothWindow);
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }
    const processed = useNotch || useFilter || useSmooth;
    const peaks = usePeaks ? findPeaks(y, { prominence }) : [];
    return { t, raw, y, fs, sos, errors, note, processed, peaks, start: t0, end: t1 };
  }, [loaded, session, channel, from, to, useNotch, mains, quality, useFilter, kind, order, cutoff, lowCut, highCut, zeroPhase, useSmooth, smoothMethod, smoothWindow, polyorder, usePeaks, prominence]);

  const spectra = useMemo(() => {
    if (!computed || tab !== "spectrum" || computed.raw.length < 16) return null;
    const seg = Math.min(segment, computed.raw.length);
    const make = (x: Float64Array) => {
      const s = spectrumMethod === "welch" ? welch(x, computed.fs, { segmentLength: seg, overlap: Math.floor(seg / 2) }) : amplitudeSpectrum(x, computed.fs);
      const p = Float64Array.from(s.power, (v) => (decibels ? (spectrumMethod === "welch" ? 10 : 20) * Math.log10(Math.max(v, 1e-20)) : v));
      return { f: s.frequencies, p };
    };
    return { raw: make(computed.raw), processed: computed.processed ? make(computed.y) : null };
  }, [computed, tab, segment, spectrumMethod, decibels]);

  const response = useMemo(() => {
    if (!computed?.sos) return null;
    const freqs = Float64Array.from({ length: 400 }, (_, i) => (i / 399) * (computed.fs / 2));
    const mag = sosMagnitude(computed.sos, freqs, computed.fs);
    return { f: freqs, db: Float64Array.from(mag, (m) => 20 * Math.log10(Math.max(m, 1e-6))) };
  }, [computed]);

  const gram = useMemo(() => {
    if (!computed || tab !== "spectrogram") return null;
    const x = computed.y.length > 120_000 ? computed.y.subarray(0, 120_000) : computed.y;
    const seg = Math.min(256, Math.max(16, Math.floor(x.length / 8)));
    if (x.length < seg * 2) return null;
    const result = spectrogram(x, computed.fs, { segmentLength: seg, overlap: Math.floor(seg * 0.75), detrend: "constant" });
    return { frequencies: result.frequencies, times: result.times, frames: result.frames.map((f) => Float64Array.from(f, (v) => 10 * Math.log10(Math.max(v, 1e-20)))) };
  }, [computed, tab]);

  const config: LabConfig | null = computed && session
    ? {
        session: sessionKey,
        channel,
        sampleRateHz: computed.fs,
        notch: useNotch ? { frequencyHz: mains, quality } : null,
        filter: useFilter ? { kind, order, cutoffHz: cutoff, lowCutoffHz: lowCut, highCutoffHz: highCut, zeroPhase } : null,
        smooth: useSmooth ? { method: smoothMethod, windowSamples: smoothWindow, polyorder } : null,
        spectrum: { method: spectrumMethod, segmentSamples: segment },
      }
    : null;

  const timeSeries: PlotSeries[] = computed
    ? [
        { x: computed.t, y: computed.raw, color: computed.processed ? "#94a3b8" : "#0ea5e9", alpha: computed.processed ? 0.6 : 1, label: "original" },
        ...(computed.processed ? [{ x: computed.t, y: computed.y, color: "#0ea5e9", label: "processed" }] : []),
      ]
    : [];

  const cutGuides = useFilter ? (kind === "bandpass" || kind === "bandstop" ? [{ x: lowCut, label: `${lowCut} Hz` }, { x: highCut, label: `${highCut} Hz` }] : [{ x: cutoff, label: `${cutoff} Hz` }]) : [];
  const guides = [...cutGuides, ...(useNotch ? [{ x: mains, label: `${mains} Hz hum` }] : [])];

  const copy = () => {
    if (!config) return;
    void navigator.clipboard?.writeText(labPython(config)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  // The steps go onto the PrepFlow canvas, chained from this dataset, ready to run; nothing is computed until PrepFlow shows them.
  const sendToPrepFlow = () => {
    if (!datasetId || !config || !loaded) return;
    const added = addStepsToFlow({ datasetId, datasetName: loaded.name, steps: labPrepFlowSteps(config) });
    useDatasetStore.getState().setActive(datasetId);
    requestOpenView({ view: "prepflow" });
    close();
    if (added.refused.length > 0) toast.warning(`${added.nodeIds.length} of ${added.nodeIds.length + added.refused.length} steps were added to PrepFlow`, { description: added.refused.join(" ") });
    else toast.success(`${added.nodeIds.length} step${added.nodeIds.length === 1 ? "" : "s"} added to PrepFlow`, { description: "They start at this dataset and run on every session." });
  };

  return (
    <Dialog open={datasetId !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="flex h-[min(92dvh,860px)] max-w-6xl flex-col gap-3">
        <DialogHeader>
          <DialogTitle>Signal Lab{loaded ? ` · ${loaded.name}` : ""}</DialogTitle>
          <DialogDescription>Try a filter on a recording and see what it does to the signal and to the frequencies in it. The same steps run on every session in PrepFlow.</DialogDescription>
        </DialogHeader>
        {loading && <Callout tone="neutral">Loading the recording…</Callout>}
        {problem && <Callout tone="danger">{problem}</Callout>}
        {loaded && session && computed && (
          <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[290px_minmax(0,1fr)]">
            <div className="flex min-h-0 flex-col gap-2 overflow-y-auto pr-1">
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-[11.5px]"><span className="font-semibold">Session</span>
                  <select className={hubSelectClass} value={sessionKey} onChange={(e) => { setSessionKey(e.target.value); setFrom(0); setTo(1); }}>
                    {sessionNames.map((s) => <option key={s.name} value={s.name}>{s.name || "(unnamed)"} · {s.rows.toLocaleString()}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-[11.5px]"><span className="font-semibold">Channel</span>
                  <select className={hubSelectClass} value={channel} onChange={(e) => setChannel(e.target.value)}>{channels.map((c) => <option key={c} value={c}>{c}</option>)}</select>
                </label>
              </div>
              <div className="rounded-[10px] border border-border bg-card/40 p-2.5 text-[11.5px] leading-relaxed text-muted-foreground">
                {session.rows.length.toLocaleString()} samples · <b className="text-foreground">{computed.fs.toFixed(computed.fs >= 100 ? 0 : 1)} Hz</b> · {session.t[session.t.length - 1].toFixed(1)} s · timing {session.jitter < 0.05 ? "even" : <span className="text-hub-warn">uneven ({(session.jitter * 100).toFixed(0)}%)</span>}
              </div>
              <Section title="Part to look at">
                <label className="flex items-center gap-2 text-[11.5px]"><span className="w-10 text-muted-foreground">From</span><input className="flex-1" type="range" min={0} max={1} step={0.005} value={from} onChange={(e) => setFrom(Number(e.target.value))} /><span className="w-12 text-right font-mono">{(session.t[session.t.length - 1] * from).toFixed(1)}s</span></label>
                <label className="flex items-center gap-2 text-[11.5px]"><span className="w-10 text-muted-foreground">To</span><input className="flex-1" type="range" min={0} max={1} step={0.005} value={to} onChange={(e) => setTo(Number(e.target.value))} /><span className="w-12 text-right font-mono">{(session.t[session.t.length - 1] * to).toFixed(1)}s</span></label>
              </Section>
              <Section title="Remove mains hum (notch)" enabled={useNotch} onToggle={setUseNotch}>
                <label className="flex items-center justify-between text-[11.5px]"><span className="text-muted-foreground">Frequency</span><select className={hubSelectClass} value={mains} onChange={(e) => setMains(Number(e.target.value))}><option value={50}>50 Hz</option><option value={60}>60 Hz</option></select></label>
                <Num label="Sharpness (Q)" value={quality} onChange={setQuality} min={1} max={100} />
              </Section>
              <Section title="Filter" enabled={useFilter} onToggle={setUseFilter}>
                <label className="flex items-center justify-between text-[11.5px]"><span className="text-muted-foreground">Type</span>
                  <select className={hubSelectClass} value={kind} onChange={(e) => setKind(e.target.value as FilterKind)}><option value="lowpass">Low-pass</option><option value="highpass">High-pass</option><option value="bandpass">Band-pass</option><option value="bandstop">Band-stop</option></select>
                </label>
                {kind === "bandpass" || kind === "bandstop" ? (
                  <><Num label="Lower cutoff (Hz)" value={lowCut} onChange={setLowCut} min={0} step={0.5} /><Num label="Upper cutoff (Hz)" value={highCut} onChange={setHighCut} min={0} step={0.5} /></>
                ) : <Num label="Cutoff (Hz)" value={cutoff} onChange={setCutoff} min={0} step={0.5} />}
                <Num label="Order" value={order} onChange={setOrder} min={1} max={8} />
                <label className="flex items-center gap-2 text-[11.5px]"><input type="checkbox" checked={zeroPhase} onChange={(e) => setZeroPhase(e.target.checked)} /> Zero phase (forward and back)</label>
              </Section>
              <Section title="Smooth" enabled={useSmooth} onToggle={setUseSmooth}>
                <label className="flex items-center justify-between text-[11.5px]"><span className="text-muted-foreground">Method</span>
                  <select className={hubSelectClass} value={smoothMethod} onChange={(e) => setSmoothMethod(e.target.value as typeof smoothMethod)}><option value="moving_average">Moving average</option><option value="median">Median</option><option value="savgol">Savitzky–Golay</option></select>
                </label>
                <Num label="Window (samples)" value={smoothWindow} onChange={setSmoothWindow} min={3} max={1001} />
                {smoothMethod === "savgol" && <Num label="Polynomial order" value={polyorder} onChange={setPolyorder} min={0} max={8} />}
              </Section>
              <Section title="Mark peaks" enabled={usePeaks} onToggle={setUsePeaks}>
                <Num label="Least prominence" value={prominence} onChange={setProminence} min={0} step={0.1} />
              </Section>
            </div>

            <div className="flex min-h-0 flex-col gap-2">
              <Segmented<Tab> value={tab} onChange={setTab} options={[{ value: "time", label: "Signal" }, { value: "spectrum", label: "Frequencies" }, { value: "spectrogram", label: "Spectrogram" }, { value: "code", label: "SciPy code" }, { value: "prepflow", label: "Same in PrepFlow" }]} />
              {computed.errors.map((e) => <Callout key={e} tone="warn">{e}</Callout>)}
              {computed.note && <Callout tone="neutral">{computed.note}</Callout>}
              <div className="min-h-[260px] flex-1 rounded-[10px] border border-border bg-card/40 p-1">
                {tab === "time" && <LinePlot series={timeSeries} xDomain={[computed.t[0], computed.t[computed.t.length - 1]]} xLabel="s" yLabel={channel} dots={computed.peaks.map((p) => ({ x: computed.t[p.index], y: computed.y[p.index] }))} />}
                {tab === "spectrum" && spectra && (
                  <LinePlot
                    series={[
                      { x: spectra.raw.f, y: spectra.raw.p, color: spectra.processed ? "#94a3b8" : "#0ea5e9", alpha: spectra.processed ? 0.7 : 1, label: "original" },
                      ...(spectra.processed ? [{ x: spectra.processed.f, y: spectra.processed.p, color: "#0ea5e9", label: "processed" }] : []),
                    ]}
                    xLabel="Hz"
                    yLabel={`${spectrumMethod === "welch" ? "power" : "amplitude"}${decibels ? " (dB)" : ""}`}
                    guides={guides}
                  />
                )}
                {tab === "spectrogram" && (gram ? <Heatmap frames={gram.frames} frequencies={gram.frequencies} times={gram.times} /> : <div className="p-3 text-[12px] text-muted-foreground">The range is too short for a spectrogram. Widen it.</div>)}
                {tab === "code" && config && <pre className="h-full overflow-auto whitespace-pre p-3 font-mono text-[11.5px] leading-relaxed">{labPython(config)}</pre>}
                {tab === "prepflow" && config && (
                  <div className="flex h-full flex-col gap-2 overflow-auto p-3">
                    <p className="text-[12px] leading-relaxed text-muted-foreground">These PrepFlow steps do what the lab shows, to every session of <b>{loaded.name}</b>. <b>Add to PrepFlow</b> puts them on the canvas, one after the other, starting at this dataset with these settings. Each step writes its result over the channel, so they chain.</p>
                    <ol className="flex flex-col gap-2">
                      {labPrepFlowSteps(config).map((step, i) => (
                        <li key={i} className="rounded-lg border border-border bg-background/60 p-2.5">
                          <div className="text-[12.5px] font-semibold">{i + 1}. {step.summary}</div>
                          <div className="font-mono text-[10.5px] text-muted-foreground">{step.transformId}</div>
                          <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px]">{JSON.stringify(step.params, null, 1).replace(/[{}"]/g, "").replace(/,\n/g, "\n").trim()}</pre>
                        </li>
                      ))}
                    </ol>
                    <div><HubButton variant="gradient" onClick={sendToPrepFlow}>Add to PrepFlow</HubButton></div>
                  </div>
                )}
              </div>
              {tab === "spectrum" && (
                <div className="flex flex-wrap items-center gap-3 text-[11.5px]">
                  <Segmented value={spectrumMethod} onChange={setSpectrumMethod} size="sm" options={[{ value: "welch", label: "Welch (smooth)" }, { value: "amplitude", label: "Amplitude" }]} />
                  {spectrumMethod === "welch" && <label className="flex items-center gap-1.5">Window <select className={hubSelectClass} value={segment} onChange={(e) => setSegment(Number(e.target.value))}>{[64, 128, 256, 512, 1024, 2048, 4096].map((n) => <option key={n} value={n}>{n} samples</option>)}</select></label>}
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={decibels} onChange={(e) => setDecibels(e.target.checked)} /> Decibels</label>
                </div>
              )}
              {tab === "spectrum" && response && useFilter && (
                <div className="h-28 rounded-[10px] border border-border bg-card/40 p-1">
                  <LinePlot series={[{ x: response.f, y: response.db, color: "#f97316", label: "response" }]} yDomain={[-60, 5]} xLabel="Hz" yLabel="filter response (dB)" guides={cutGuides} />
                </div>
              )}
              {tab === "code" && <div><HubButton onClick={copy}><Copy className="h-3 w-3" />{copied ? "Copied" : "Copy the code"}</HubButton></div>}
              {tab === "time" && usePeaks && <div className="text-[11.5px] text-muted-foreground">{computed.peaks.length} peak{computed.peaks.length === 1 ? "" : "s"}{computed.peaks.length > 1 ? `, about ${(60 / ((computed.t[computed.peaks[computed.peaks.length - 1].index] - computed.t[computed.peaks[0].index]) / (computed.peaks.length - 1))).toFixed(0)} per minute` : ""}.</div>}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
