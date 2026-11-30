"use client";

// A static plot of lines against a number axis, for the labs: a signal against time, a spectrum against frequency, a filter's
// response against frequency. Dense lines are reduced to a minimum and maximum per pixel column (the same reduction as the live
// plot), so a million samples draw instantly. Moving the pointer reads off the values under it.

import { useEffect, useRef, useState } from "react";
import { CHANNEL_COLORS, decimate, formatTick, lowerBound, niceTicks, rangeOf } from "@/lib/dataHub/streaming/scopeMath";

export interface PlotSeries {
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  color?: string;
  width?: number;
  alpha?: number;
  label?: string;
}

export interface PlotMark {
  x: number;
  y?: number;
  label?: string;
}

export interface LinePlotProps {
  series: PlotSeries[];
  /** The part of the x axis to show; defaults to the data. */
  xDomain?: [number, number];
  yDomain?: [number, number];
  xLabel?: string;
  yLabel?: string;
  /** Vertical guide lines (a filter's cutoff, the mains frequency). */
  guides?: PlotMark[];
  /** Dots on the first series (peaks). */
  dots?: PlotMark[];
  className?: string;
}

const MARGIN = { left: 52, right: 10, top: 10, bottom: 28 };

export function LinePlot({ series, xDomain, yDomain, xLabel, yLabel, guides, dots, className }: LinePlotProps) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 600, height: 240 });
  const [hover, setHover] = useState<{ x: number; text: string } | null>(null);
  const layout = useRef({ x0: 0, plotW: 1, from: 0, to: 1 });

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const box = element.getBoundingClientRect();
      setSize({ width: Math.max(160, Math.floor(box.width)), height: Math.max(120, Math.floor(box.height)) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!element || !ctx) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    element.width = Math.floor(size.width * ratio);
    element.height = Math.floor(size.height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);
    const ink = getComputedStyle(element).color || "#888";
    const plotW = size.width - MARGIN.left - MARGIN.right;
    const plotH = size.height - MARGIN.top - MARGIN.bottom;
    const x0 = MARGIN.left;
    const y0 = MARGIN.top;

    let from = xDomain?.[0] ?? Infinity;
    let to = xDomain?.[1] ?? -Infinity;
    if (!xDomain) {
      for (const s of series) {
        if (s.x.length === 0) continue;
        from = Math.min(from, s.x[0]);
        to = Math.max(to, s.x[s.x.length - 1]);
      }
    }
    if (!Number.isFinite(from) || !(to > from)) {
      ctx.fillStyle = ink;
      ctx.globalAlpha = 0.5;
      ctx.font = "12px ui-monospace, monospace";
      ctx.fillText("Nothing to show", x0 + 8, y0 + 24);
      return;
    }
    const pixels = Math.max(1, Math.floor(plotW));
    const reduced = series.map((s) => decimate(s.x, s.y, from, to, pixels));
    const range = yDomain ? { lo: yDomain[0], hi: yDomain[1] } : rangeOf(reduced);
    if (!range) return;
    layout.current = { x0, plotW, from, to };
    const xOf = (v: number) => x0 + ((v - from) / (to - from)) * plotW;
    const yOf = (v: number) => y0 + plotH - ((v - range.lo) / (range.hi - range.lo)) * plotH;

    ctx.font = "10px ui-monospace, monospace";
    const yTicks = niceTicks(range.lo, range.hi, Math.max(2, Math.floor(plotH / 40)));
    const yStep = yTicks.length > 1 ? yTicks[1] - yTicks[0] : 1;
    ctx.fillStyle = ink;
    ctx.strokeStyle = ink;
    for (const tick of yTicks) {
      const y = yOf(tick);
      ctx.globalAlpha = 0.1;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x0 + plotW, y);
      ctx.stroke();
      ctx.globalAlpha = 0.6;
      ctx.fillText(formatTick(tick, yStep), 4, y + 3);
    }
    const xTicks = niceTicks(from, to, Math.max(2, Math.floor(plotW / 80)));
    const xStep = xTicks.length > 1 ? xTicks[1] - xTicks[0] : 1;
    for (const tick of xTicks) {
      const x = xOf(tick);
      ctx.globalAlpha = 0.1;
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y0 + plotH);
      ctx.stroke();
      ctx.globalAlpha = 0.6;
      ctx.fillText(formatTick(tick, xStep), x - 8, size.height - 14);
    }
    ctx.globalAlpha = 0.7;
    if (xLabel) ctx.fillText(xLabel, x0 + plotW - ctx.measureText(xLabel).width, size.height - 2);
    if (yLabel) ctx.fillText(yLabel, x0 + 4, y0 + 10);
    ctx.globalAlpha = 1;

    for (const guide of guides ?? []) {
      if (guide.x < from || guide.x > to) continue;
      const x = xOf(guide.x);
      ctx.strokeStyle = "#f97316";
      ctx.globalAlpha = 0.8;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y0 + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      if (guide.label) {
        ctx.fillStyle = "#f97316";
        ctx.fillText(guide.label, Math.min(x + 3, x0 + plotW - 60), y0 + 20);
      }
    }
    ctx.globalAlpha = 1;

    series.forEach((s, index) => {
      ctx.strokeStyle = s.color ?? CHANNEL_COLORS[index % CHANNEL_COLORS.length];
      ctx.lineWidth = s.width ?? 1.3;
      ctx.globalAlpha = s.alpha ?? 1;
      ctx.beginPath();
      const first = lowerBound(s.x, from);
      let count = 0;
      for (let i = first; i < s.x.length && s.x[i] <= to; i++) count++;
      if (count < pixels * 0.7) {
        let started = false;
        for (let i = Math.max(0, first - 1); i < s.x.length && s.x[Math.max(0, i - 1)] <= to; i++) {
          if (!Number.isFinite(s.y[i])) {
            started = false;
            continue;
          }
          const x = xOf(s.x[i]);
          const y = yOf(s.y[i]);
          if (!started) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
          started = true;
        }
      } else {
        const columns = reduced[index];
        for (let px = 0; px < pixels; px++) {
          if (!columns.has[px]) continue;
          const x = x0 + px + 0.5;
          ctx.moveTo(x, yOf(columns.min[px]));
          ctx.lineTo(x, yOf(columns.max[px]) - (columns.min[px] === columns.max[px] ? 0.5 : 0));
        }
      }
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;

    for (const dot of dots ?? []) {
      if (dot.x < from || dot.x > to || dot.y === undefined) continue;
      ctx.fillStyle = "#ef4444";
      ctx.beginPath();
      ctx.arc(xOf(dot.x), yOf(dot.y), 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [series, xDomain, yDomain, xLabel, yLabel, guides, dots, size]);

  const onMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const { x0, plotW, from, to } = layout.current;
    const px = event.clientX - box.left;
    if (px < x0 || px > x0 + plotW || series.length === 0) {
      setHover(null);
      return;
    }
    const x = from + ((px - x0) / plotW) * (to - from);
    const parts = series.map((s, i) => {
      const at = Math.min(s.x.length - 1, lowerBound(s.x, x));
      const v = s.y[at];
      return `${s.label ?? `series ${i + 1}`} ${Number.isFinite(v) ? Number(v.toPrecision(4)) : "–"}`;
    });
    setHover({ x: px, text: `${Number(x.toPrecision(5))}${xLabel ? ` ${xLabel}` : ""} · ${parts.join(" · ")}` });
  };

  return (
    <div className={`relative ${className ?? "h-full w-full"}`}>
      <canvas ref={canvas} className="h-full w-full text-foreground" onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label={yLabel ? `Plot of ${yLabel}` : "Plot"} />
      {hover && <div className="pointer-events-none absolute right-2 top-1 max-w-[80%] truncate rounded bg-background/85 px-1.5 py-[1px] font-mono text-[10.5px] text-foreground shadow">{hover.text}</div>}
    </div>
  );
}
