"use client";

// The live plot of a recording: the last few seconds of every channel, drawn on a canvas about thirty times a second. The samples
// are read straight from the recording (no copy), reduced to a minimum and maximum per pixel column, so a kilohertz signal costs
// no more to draw than a slow one. Coloured bands behind the lines show which label was active.

import { useEffect, useRef } from "react";
import { getActiveRecording } from "@/lib/dataHub/streaming/recorderService";
import { CHANNEL_COLORS, decimate, formatTick, niceTicks, rangeOf, samplesFor, type Columns } from "@/lib/dataHub/streaming/scopeMath";

export interface ScopeProps {
  windowSeconds: number;
  layout: "overlay" | "stack";
  /** Channels not drawn. */
  hidden: ReadonlySet<string>;
  paused: boolean;
  className?: string;
}

const LABEL_COLORS = ["#38bdf8", "#f472b6", "#facc15", "#4ade80", "#a78bfa", "#fb923c", "#2dd4bf", "#f87171", "#94a3b8"];
const MARGIN = { left: 46, right: 8, top: 6, bottom: 20 };

/** The channels the plot shows: everything the board printed except its own clock. */
export function plottedChannels(channels: readonly string[], clock: string | undefined, hidden: ReadonlySet<string>): string[] {
  return channels.filter((c) => c !== clock && !hidden.has(c));
}

export function Scope({ windowSeconds, layout, hidden, paused, className }: ScopeProps) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const props = useRef({ windowSeconds, layout, hidden, paused });
  useEffect(() => {
    props.current = { windowSeconds, layout, hidden, paused };
  });
  const frozenEnd = useRef<number | null>(null);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let raf = 0;
    let last = 0;
    let width = 0;
    let height = 0;
    const ratio = () => Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      const box = element.getBoundingClientRect();
      width = Math.max(120, Math.floor(box.width));
      height = Math.max(100, Math.floor(box.height));
      element.width = Math.floor(width * ratio());
      element.height = Math.floor(height * ratio());
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - last < 33) return;
      last = now;
      const ctx = element.getContext("2d");
      if (!ctx) return;
      const { windowSeconds: seconds, layout: mode, hidden: off, paused: isPaused } = props.current;
      ctx.setTransform(ratio(), 0, 0, ratio(), 0, 0);
      ctx.clearRect(0, 0, width, height);
      const ink = getComputedStyle(element).color || "#888";
      const recording = getActiveRecording();
      if (!recording || recording.rowCount === 0) {
        ctx.fillStyle = ink;
        ctx.globalAlpha = 0.5;
        ctx.font = "12px ui-monospace, monospace";
        ctx.fillText("Waiting for the first samples…", MARGIN.left, height / 2);
        ctx.globalAlpha = 1;
        return;
      }
      const stats = recording.stats();
      const clock = recording.timeSource?.source === "device" ? recording.timeSource.deviceColumn : undefined;
      const names = plottedChannels(recording.channels, clock, off);
      const count = samplesFor(seconds, stats.sampleRateHz, recording.rowCount);
      const times = recording.tail(recording.channels[0], count).t;
      if (times.length === 0) return;
      if (!isPaused) frozenEnd.current = null;
      else if (frozenEnd.current === null) frozenEnd.current = times[times.length - 1];
      const end = isPaused && frozenEnd.current !== null ? frozenEnd.current : times[times.length - 1];
      const start = end - seconds;
      const plotW = width - MARGIN.left - MARGIN.right;
      const plotH = height - MARGIN.top - MARGIN.bottom;
      const x0 = MARGIN.left;
      const y0 = MARGIN.top;
      const xOf = (t: number) => x0 + ((t - start) / seconds) * plotW;

      // Which label was active, as bands behind the lines.
      const labelIdx = recording.tailLabels(count);
      let from = 0;
      for (let i = 1; i <= labelIdx.length; i++) {
        if (i < labelIdx.length && labelIdx[i] === labelIdx[from]) continue;
        const label = labelIdx[from];
        if (label !== 0 && times[i - 1] >= start) {
          const left = Math.max(x0, xOf(times[from]));
          const right = Math.min(x0 + plotW, xOf(times[Math.min(i, times.length - 1)]));
          if (right > left) {
            ctx.fillStyle = LABEL_COLORS[(label - 1) % LABEL_COLORS.length];
            ctx.globalAlpha = 0.14;
            ctx.fillRect(left, y0, right - left, plotH);
            ctx.globalAlpha = 0.85;
            ctx.font = "10px ui-monospace, monospace";
            ctx.fillText(recording.labels[label] ?? "", left + 3, y0 + 10);
            ctx.globalAlpha = 1;
          }
        }
        from = i;
      }

      // Time axis: seconds back from now.
      ctx.strokeStyle = ink;
      ctx.fillStyle = ink;
      ctx.font = "10px ui-monospace, monospace";
      for (const tick of niceTicks(0, seconds, 6)) {
        const x = x0 + plotW - (tick / seconds) * plotW;
        ctx.globalAlpha = 0.1;
        ctx.beginPath();
        ctx.moveTo(x, y0);
        ctx.lineTo(x, y0 + plotH);
        ctx.stroke();
        ctx.globalAlpha = 0.55;
        ctx.fillText(tick === 0 ? "now" : `-${tick}s`, x - 10, height - 5);
      }
      ctx.globalAlpha = 1;

      const pixels = Math.max(1, Math.floor(plotW));
      const series = names.map((name) => {
        const tail = recording.tail(name, count);
        return { name, tail, columns: decimate(tail.t, tail.values, start, end, pixels) as Columns };
      });
      const lanes = mode === "stack" ? Math.max(1, series.length) : 1;
      const laneH = plotH / lanes;
      const sharedRange = mode === "overlay" ? rangeOf(series.map((s) => s.columns)) : null;

      series.forEach((s, index) => {
        const laneTop = y0 + (mode === "stack" ? index * laneH : 0);
        const range = mode === "stack" ? rangeOf([s.columns]) : sharedRange;
        if (!range) return;
        const yOf = (v: number) => laneTop + laneH - ((v - range.lo) / (range.hi - range.lo)) * laneH;
        // Grid and value labels for this lane.
        const ticks = niceTicks(range.lo, range.hi, Math.max(2, Math.floor(laneH / 38)));
        const step = ticks.length > 1 ? ticks[1] - ticks[0] : 1;
        ctx.fillStyle = ink;
        ctx.strokeStyle = ink;
        ctx.font = "10px ui-monospace, monospace";
        for (const tick of ticks) {
          const y = yOf(tick);
          if (y < laneTop || y > laneTop + laneH) continue;
          ctx.globalAlpha = 0.1;
          ctx.beginPath();
          ctx.moveTo(x0, y);
          ctx.lineTo(x0 + plotW, y);
          ctx.stroke();
          ctx.globalAlpha = 0.55;
          if (mode === "stack" || index === 0) ctx.fillText(formatTick(tick, step), 4, y + 3);
        }
        if (mode === "stack") {
          ctx.globalAlpha = 0.7;
          ctx.fillStyle = CHANNEL_COLORS[index % CHANNEL_COLORS.length];
          ctx.fillText(s.name, x0 + 4, laneTop + 11);
          if (index > 0) {
            ctx.strokeStyle = ink;
            ctx.globalAlpha = 0.25;
            ctx.beginPath();
            ctx.moveTo(x0, laneTop);
            ctx.lineTo(x0 + plotW, laneTop);
            ctx.stroke();
          }
        }
        ctx.globalAlpha = 1;
        ctx.strokeStyle = CHANNEL_COLORS[index % CHANNEL_COLORS.length];
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        const inWindow = s.tail.t.length - 0;
        if (inWindow < pixels / 2) {
          // Fewer samples than pixels: join the samples themselves.
          let started = false;
          for (let i = 0; i < s.tail.t.length; i++) {
            const t = s.tail.t[i];
            const v = s.tail.values[i];
            if (t < start - seconds * 0.02 || t > end || !Number.isFinite(v)) {
              started = false;
              continue;
            }
            const x = xOf(t);
            const y = yOf(v);
            if (!started) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
            started = true;
          }
        } else {
          for (let px = 0; px < pixels; px++) {
            if (!s.columns.has[px]) continue;
            const x = x0 + px + 0.5;
            ctx.moveTo(x, yOf(s.columns.min[px]));
            ctx.lineTo(x, yOf(s.columns.max[px]) - (s.columns.min[px] === s.columns.max[px] ? 0.5 : 0));
          }
        }
        ctx.stroke();
        ctx.lineWidth = 1;
      });
      if (series.length === 0) {
        ctx.fillStyle = ink;
        ctx.globalAlpha = 0.5;
        ctx.fillText("Every channel is hidden.", x0 + 8, y0 + 20);
        ctx.globalAlpha = 1;
      }
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, []);

  return <canvas ref={canvas} className={className ?? "h-full w-full text-foreground"} role="img" aria-label="Live plot of the recording" />;
}
