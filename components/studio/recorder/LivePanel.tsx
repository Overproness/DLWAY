"use client";

// Run a trained model on the live signal, and optionally send its answers back to the board. The model's inputs are read off the model (see lib/dataHub/streaming/livePredictor.ts), so the
// only things to say are which model, which kind of input (the latest reading, or a window of the signal) and what to do with the answer.

import { useMemo, useState } from "react";
import { Play, Square } from "lucide-react";
import { getActiveProjectId } from "@/lib/project-store";
import { listLiveModels } from "@/lib/dataHub/streaming/liveModel";
import type { LiveSetup } from "@/lib/dataHub/streaming/livePredictor";
import { useRecorder } from "@/lib/dataHub/streaming/recorderService";
import { Callout, HubButton, Segmented, hubInputClass, hubSelectClass } from "@/components/studio/datahub/ui/hub";

type InputKind = "windows" | "latest";

export function LivePanel() {
  const live = useRecorder((s) => s.live);
  const canWrite = useRecorder((s) => s.canWrite);
  const phase = useRecorder((s) => s.phase);
  const projectId = getActiveProjectId();
  const models = useMemo(() => (projectId ? listLiveModels(projectId) : []), [projectId]);
  const [modelId, setModelId] = useState("");
  const [inputKind, setInputKind] = useState<InputKind>("windows");
  const [windowSeconds, setWindowSeconds] = useState(2);
  const [everySeconds, setEveryseconds] = useState(0.5);
  const [send, setSend] = useState(false);
  const [format, setFormat] = useState<"label" | "label-confidence" | "index">("label");
  const [onlyWhenChanged, setOnlyWhenChanged] = useState(true);
  const [minConfidence, setMinConfidence] = useState(0.6);

  const running = live !== null && live.status !== "stopped" && live.status !== "error";
  const chosen = models.find((m) => m.id === modelId);

  const start = () => {
    if (!modelId) return;
    const setup: LiveSetup = {
      input: inputKind === "windows" ? { kind: "windows", windowSeconds } : { kind: "latest" },
      everySeconds,
      sendBack: send ? { format, onlyWhenChanged, minConfidence } : null,
    };
    void useRecorder.getState().startLive(modelId, setup);
  };

  return (
    <details className="rounded-[10px] border border-border px-3 py-2" open={live !== null}>
      <summary className="cursor-pointer text-[12px] font-semibold">Run a model on the live signal{live?.latest?.label ? ` · ${live.latest.label}` : ""}</summary>
      <div className="mt-3 flex flex-col gap-3">
        {models.length === 0 ? (
          <Callout tone="neutral">No trained model in this project reads numbers yet. Train one in Model Builder on a table of readings or of window features, and it will be offered here.</Callout>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-[11.5px]">
                <span className="font-semibold">Model</span>
                <select className={hubSelectClass} value={modelId} disabled={running} onChange={(e) => setModelId(e.target.value)}>
                  <option value="">Choose a model…</option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
                {chosen && chosen.inputs.length > 0 && <span className="text-[10.5px] text-muted-foreground">Reads {chosen.inputs.slice(0, 6).join(", ")}{chosen.inputs.length > 6 ? ` and ${chosen.inputs.length - 6} more` : ""}.</span>}
              </label>
              <div className="flex flex-col gap-1 text-[11.5px]">
                <span className="font-semibold">What it is given</span>
                <Segmented<InputKind> value={inputKind} onChange={setInputKind} size="sm" options={[{ value: "windows", label: "A window of the signal" }, { value: "latest", label: "The latest reading" }]} />
              </div>
              {inputKind === "windows" && (
                <label className="flex flex-col gap-1 text-[11.5px]">
                  <span className="font-semibold">Window length (seconds)</span>
                  <input className={hubInputClass} type="number" min={0.1} step={0.5} value={windowSeconds} disabled={running} onChange={(e) => setWindowSeconds(Number(e.target.value))} />
                  <span className="text-[10.5px] text-muted-foreground">The one the model was trained with: its inputs (ax_mean, ax_std…) are what the Window features step made from windows of this length.</span>
                </label>
              )}
              <label className="flex flex-col gap-1 text-[11.5px]">
                <span className="font-semibold">Answer every (seconds)</span>
                <input className={hubInputClass} type="number" min={0.1} step={0.1} value={everySeconds} disabled={running} onChange={(e) => setEveryseconds(Number(e.target.value))} />
              </label>
            </div>

            <div className="flex flex-col gap-2 rounded-[10px] border border-border bg-card/40 p-2.5">
              <label className={`flex items-center gap-2 text-[12px] ${canWrite ? "" : "opacity-60"}`}>
                <input type="checkbox" checked={send && canWrite} disabled={running || !canWrite} onChange={(e) => setSend(e.target.checked)} />
                <b>Send the answer back to the board</b>
                {!canWrite && <span className="text-[11px] text-muted-foreground">(this board cannot be written to)</span>}
              </label>
              {send && canWrite && (
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="flex flex-col gap-1 text-[11.5px]">
                    <span className="font-semibold">Sent as</span>
                    <select className={hubSelectClass} value={format} disabled={running} onChange={(e) => setFormat(e.target.value as typeof format)}>
                      <option value="label">The label (shake)</option>
                      <option value="label-confidence">Label and confidence (shake,0.93)</option>
                      <option value="index">The class number (2)</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-[11.5px]">
                    <span className="font-semibold">Only when sure to at least</span>
                    <input className={hubInputClass} type="number" min={0} max={1} step={0.05} value={minConfidence} disabled={running} onChange={(e) => setMinConfidence(Number(e.target.value))} />
                  </label>
                  <label className="flex items-center gap-2 pt-5 text-[11.5px]">
                    <input type="checkbox" checked={onlyWhenChanged} disabled={running} onChange={(e) => setOnlyWhenChanged(e.target.checked)} />
                    Only when the answer changes
                  </label>
                  <p className="text-[10.5px] text-muted-foreground sm:col-span-3">One line of text ending in a newline is written to the port each time, so the sketch can read it with Serial.readStringUntil(&apos;\n&apos;).</p>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {running ? (
                <HubButton size="sm" onClick={() => useRecorder.getState().stopLive()}><Square className="h-3 w-3" />Stop the model</HubButton>
              ) : (
                <HubButton variant="gradient" size="sm" disabled={!modelId || phase !== "recording"} onClick={start}><Play className="h-3 w-3" />Run the model</HubButton>
              )}
              {phase !== "recording" && <span className="text-[11px] text-muted-foreground">It runs on a recording that is going on.</span>}
            </div>
          </>
        )}

        {live && (
          <div className="rounded-[10px] border border-border p-3" aria-live="polite">
            {live.status === "error" && <Callout tone="danger">{live.message}</Callout>}
            {live.status !== "error" && live.message && <div className="text-[11.5px] text-muted-foreground">{live.message}</div>}
            {live.latest && (
              <div className="mt-1 flex flex-col gap-2">
                <div className="flex items-baseline gap-3">
                  <span className="text-[22px] font-semibold leading-none">{live.latest.label ?? (live.latest.value === null ? "–" : Number(live.latest.value.toPrecision(5)))}</span>
                  {live.latest.confidence !== null && <span className="font-mono text-[12px] text-muted-foreground">{Math.round(live.latest.confidence * 100)}% sure</span>}
                </div>
                {live.latest.probabilities && (
                  <ul className="flex flex-col gap-1">
                    {live.latest.probabilities.map((p) => (
                      <li key={p.label} className="flex items-center gap-2 text-[11px]">
                        <span className="w-24 truncate">{p.label}</span>
                        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-border"><span className="block h-full rounded-full bg-hub-accent" style={{ width: `${Math.round(p.probability * 100)}%` }} /></span>
                        <span className="w-9 text-right font-mono text-muted-foreground">{Math.round(p.probability * 100)}%</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <div className="mt-2 font-mono text-[10.5px] text-muted-foreground">
              {live.predictions.toLocaleString()} answers{live.sent > 0 ? ` · ${live.sent.toLocaleString()} sent to the board (last: ${live.lastSent})` : ""}
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
