"use client";

// The live view of a recording: the plot, how healthy the stream is (the real sample rate, how even the timing is, lines that could
// not be read), the label buttons and the stop button. Pressing 1–9 labels every sample from then on, so a gesture is labelled as
// it is made.

import { useEffect, useRef, useState } from "react";
import { Pause, Play, Square, Trash2 } from "lucide-react";
import { getActiveRecording, useRecorder } from "@/lib/dataHub/streaming/recorderService";
import { CHANNEL_COLORS, WINDOW_CHOICES } from "@/lib/dataHub/streaming/scopeMath";
import { Callout, HubButton, Pill, Segmented, hubInputClass } from "@/components/studio/datahub/ui/hub";
import { LivePanel } from "./LivePanel";
import { Scope, plottedChannels } from "./Scope";
import { askConfirm } from "@/lib/askDialogs";

function clock(seconds: number): string {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "warn" | "danger" }) {
  return (
    <div className="min-w-[70px]">
      <div className="font-mono text-[9.5px] uppercase tracking-[0.1em] text-muted-foreground/80">{label}</div>
      <div className={`font-mono text-[13px] font-semibold ${tone === "warn" ? "text-hub-warn" : tone === "danger" ? "text-hub-danger" : ""}`}>{value}</div>
    </div>
  );
}

export function RecorderScreen() {
  const { stats, labels, currentLabel, hint, badLines, sampleLines, formatFailure, deviceLabel, canWrite, phase, storage, message, boards, selectedBoard } = useRecorder();
  const [seconds, setSeconds] = useState(10);
  const [layout, setLayout] = useState<"overlay" | "stack">("stack");
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [markerText, setMarkerText] = useState("");
  const [command, setCommand] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const lastMark = useRef(0);

  // 1–9 choose a label, 0 clears it, M drops a marker. Typing in a box is left alone.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const recorder = useRecorder.getState();
      if (event.key >= "1" && event.key <= "9") {
        const name = recorder.labels[Number(event.key) - 1];
        if (name) {
          recorder.setLabel(name);
          event.preventDefault();
        }
      } else if (event.key === "0") {
        recorder.setLabel(null);
        event.preventDefault();
      } else if (event.key.toLowerCase() === "m") {
        recorder.mark(`marker ${++lastMark.current}`);
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!stats) return null;
  const recording = getActiveRecording();
  const clockChannel = recording?.timeSource?.source === "device" ? recording.timeSource.deviceColumn : undefined;
  const channels = plottedChannels(stats.channels, clockChannel, new Set());
  const rate = stats.sampleRateHz;
  const uneven = stats.jitter !== null && stats.jitter > 0.15;
  const saving = phase === "saving";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {boards.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Boards">
          {boards.map((board, i) => (
            <Pill key={board.name} active={i === selectedBoard} onClick={() => useRecorder.getState().selectBoard(i)} title={board.ended ?? board.deviceLabel}>
              <span className={`h-2 w-2 rounded-full ${board.ended ? "bg-hub-warn" : "bg-hub-danger"}`} />
              <b>{board.name}</b>
              <span className="font-mono text-[10.5px] text-muted-foreground">{board.ended ? "stopped · " : ""}{board.rows.toLocaleString()}{board.sampleRateHz ? ` · ${board.sampleRateHz >= 100 ? board.sampleRateHz.toFixed(0) : board.sampleRateHz.toFixed(1)} Hz` : ""}{board.parseErrors ? ` · ${board.parseErrors} unreadable` : ""}</span>
            </Pill>
          ))}
          <span className="text-[11px] text-muted-foreground">The plot and Send are about the board chosen here; a model keeps running on the board it was started on. Labels and markers go on all of them.</span>
        </div>
      )}
      {boards[selectedBoard]?.ended && <Callout tone="warn">{boards[selectedBoard].ended}</Callout>}
      <div className="flex flex-wrap items-end gap-x-5 gap-y-2 rounded-[10px] border border-border bg-card/55 px-3 py-2">
        <div className="min-w-0 flex-1 basis-56">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold"><span className="h-2 w-2 animate-pulse rounded-full bg-hub-danger" />Recording</div>
          <div className="truncate font-mono text-[10.5px] text-muted-foreground">{deviceLabel}</div>
        </div>
        <Stat label="Time" value={clock(stats.elapsedSeconds)} />
        <Stat label="Samples" value={stats.rows.toLocaleString()} />
        <Stat label="Rate" value={rate ? `${rate >= 100 ? rate.toFixed(0) : rate.toFixed(1)} Hz` : "–"} />
        <Stat label="Timing" value={stats.jitter === null ? "–" : uneven ? `uneven ${(stats.jitter * 100).toFixed(0)}%` : "even"} tone={uneven ? "warn" : undefined} />
        <Stat label="Gaps" value={String(stats.gaps)} tone={stats.gaps > 0 ? "warn" : undefined} />
        <Stat label="Unreadable" value={String(stats.parseErrors)} tone={stats.parseErrors > 0 ? "warn" : undefined} />
      </div>

      {storage && (
        <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-border bg-card/40 px-3 py-2 text-[12px]">
          <span><b>Written out:</b> {storage.writtenRows.toLocaleString()} of {stats.rows.toLocaleString()} samples in {storage.pieces} piece{storage.pieces === 1 ? "" : "s"}</span>
          <span className="text-muted-foreground">In the dataset: {storage.publishedRows.toLocaleString()} samples{storage.datasetId ? "" : " (it is made at the first publish)"}</span>
          <span className="flex-1" />
          <HubButton size="sm" busy={storage.busy} disabled={storage.busy || phase !== "recording"} onClick={() => void useRecorder.getState().publishNow()}>Publish now</HubButton>
        </div>
      )}
      {(storage || boards.length > 0) && message && <Callout tone="neutral">{message}</Callout>}

      {stats.phase === "detecting" && <Callout tone="neutral">Working out how the board prints its readings…{sampleLines.length > 0 && <span className="ml-2 font-mono text-[11px] text-muted-foreground">{sampleLines[sampleLines.length - 1]}</span>}</Callout>}
      {(stats.phase === "unreadable" || formatFailure) && <Callout tone="danger">{formatFailure ?? "The readings could not be read."}{sampleLines.length > 0 && <div className="mt-1 font-mono text-[11px] text-muted-foreground">{sampleLines.slice(-3).join("  |  ")}</div>}</Callout>}
      {uneven && stats.phase === "recording" && <Callout tone="warn">The samples arrive unevenly, which will blur a spectrum or a filter. If the sketch prints a clock (millis()), choose it as the time source; otherwise a fixed rate may suit better.</Callout>}

      <div className="flex flex-wrap items-center gap-2">
        <Segmented value={String(seconds)} onChange={(v) => setSeconds(Number(v))} size="sm" options={WINDOW_CHOICES.map((w) => ({ value: String(w.seconds), label: w.label }))} />
        <Segmented value={layout} onChange={setLayout} size="sm" options={[{ value: "stack", label: "One row per channel" }, { value: "overlay", label: "Overlaid" }]} />
        <HubButton size="sm" onClick={() => setPaused((p) => !p)}>{paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}{paused ? "Resume plot" : "Pause plot"}</HubButton>
        <span className="flex-1" />
        {channels.map((name, i) => (
          <Pill key={name} size="sm" active={!hidden.has(name)} onClick={() => setHidden((h) => { const next = new Set(h); if (next.has(name)) next.delete(name); else next.add(name); return next; })}>
            <span className="h-2 w-2 rounded-full" style={{ background: CHANNEL_COLORS[i % CHANNEL_COLORS.length] }} />{name}
          </Pill>
        ))}
      </div>

      <div className="min-h-[220px] flex-1 rounded-[10px] border border-border bg-card/40">
        <Scope windowSeconds={seconds} layout={layout} hidden={hidden} paused={paused} className="h-full min-h-[220px] w-full text-foreground" />
      </div>

      <div className="flex flex-col gap-2 rounded-[10px] border border-border bg-card/55 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11.5px] font-semibold">Label what is happening</span>
          {hint && <span className="rounded-full bg-primary/10 px-2 py-[1px] text-[11px] text-primary">The simulated board is now doing: <b>{hint}</b></span>}
          <span className="flex-1" />
          <span className="text-[11px] text-muted-foreground">{currentLabel ? <>Labelling as <b>{currentLabel}</b></> : "No label"}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {labels.map((name, i) => (
            <Pill key={name} active={currentLabel === name} onClick={() => useRecorder.getState().setLabel(currentLabel === name ? null : name)}>
              <kbd className="rounded border border-border px-1 font-mono text-[10px]">{i + 1}</kbd>{name}
            </Pill>
          ))}
          <Pill onClick={() => useRecorder.getState().setLabel(null)} active={currentLabel === null}><kbd className="rounded border border-border px-1 font-mono text-[10px]">0</kbd>none</Pill>
          {labels.length < 9 && (
            <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); useRecorder.getState().addLabel(newLabel); setNewLabel(""); }}>
              <input className={`${hubInputClass} !w-32 !py-[3px]`} value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="add a label" aria-label="New label" />
            </form>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); useRecorder.getState().mark(markerText || `marker ${++lastMark.current}`); setMarkerText(""); }}>
            <input className={`${hubInputClass} !w-44 !py-[3px]`} value={markerText} onChange={(e) => setMarkerText(e.target.value)} placeholder="Note a moment (M)" aria-label="Marker text" />
            <HubButton size="sm" type="submit">Mark</HubButton>
          </form>
          {canWrite && (
            <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); setSendError(null); void useRecorder.getState().send(command).catch((error) => setSendError(error instanceof Error ? error.message : String(error))); setCommand(""); }}>
              <input className={`${hubInputClass} !w-40 !py-[3px]`} value={command} onChange={(e) => setCommand(e.target.value)} placeholder="Send to the board" aria-label="Text to send to the board" />
              <HubButton size="sm" type="submit" disabled={!command}>Send</HubButton>
            </form>
          )}
          {sendError && <span className="text-[11px] text-hub-danger">{sendError}</span>}
        </div>
      </div>

      {badLines.length > 0 && (
        <details className="text-[11.5px] text-muted-foreground">
          <summary className="cursor-pointer">{stats.parseErrors} line{stats.parseErrors === 1 ? "" : "s"} or frame{stats.parseErrors === 1 ? "" : "s"} could not be read (left out of the recording)</summary>
          <ul className="mt-1 max-h-24 overflow-auto font-mono text-[10.5px]">{badLines.map((b, i) => <li key={i}>{b.line} <span className="text-hub-warn">— {b.reason}</span></li>)}</ul>
        </details>
      )}

      <LivePanel />

      <div className="flex flex-wrap items-center gap-2">
        <HubButton variant="gradient" size="lg" busy={saving} disabled={saving} onClick={() => void useRecorder.getState().stop()}><Square className="h-3.5 w-3.5" />Stop and save</HubButton>
        <HubButton size="lg" disabled={saving} onClick={() => { void askConfirm("Nothing of it will be saved.", { title: "Throw this recording away?", kind: "danger", okLabel: "Discard" }).then((ok) => { if (ok) void useRecorder.getState().discard(); }); }}><Trash2 className="h-3.5 w-3.5" />Discard</HubButton>
        <span className="text-[11.5px] text-muted-foreground">You can close this window; the recording goes on and a red button stays at the bottom left.</span>
      </div>
    </div>
  );
}
