"use client";

// A spectrogram as a picture: time across, frequency up, strength as colour. Drawn from the table of frames the spectrogram
// step makes (one array of strengths per moment), so the picture and the numbers cannot disagree.

import { useEffect, useRef } from "react";
import { formatTick, niceTicks } from "@/lib/dataHub/streaming/scopeMath";

const STOPS: [number, number, number][] = [[4, 3, 23], [57, 20, 102], [133, 33, 107], [196, 59, 76], [241, 120, 36], [250, 189, 47], [252, 255, 164]];

/** A colour for 0…1 along a dark-to-bright ramp (like matplotlib's inferno). */
export function ramp(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t)) * (STOPS.length - 1);
  const i = Math.min(STOPS.length - 2, Math.floor(x));
  const f = x - i;
  return [0, 1, 2].map((k) => Math.round(STOPS[i][k] + (STOPS[i + 1][k] - STOPS[i][k]) * f)) as [number, number, number];
}

export interface HeatmapProps {
  /** frames[i][k]: strength in decibels of moment i at frequency k. */
  frames: Float64Array[];
  frequencies: Float64Array;
  times: Float64Array;
  /** Decibels below the loudest that are shown; anything lower is the darkest colour. */
  rangeDb?: number;
  className?: string;
}

const MARGIN = { left: 52, right: 8, top: 8, bottom: 26 };

export function Heatmap({ frames, frequencies, times, rangeDb = 70, className }: HeatmapProps) {
  const canvas = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!element || !ctx) return;
    const draw = () => {
      const box = element.getBoundingClientRect();
      const width = Math.max(160, Math.floor(box.width));
      const height = Math.max(120, Math.floor(box.height));
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      element.width = Math.floor(width * ratio);
      element.height = Math.floor(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const ink = getComputedStyle(element).color || "#888";
      const plotW = width - MARGIN.left - MARGIN.right;
      const plotH = height - MARGIN.top - MARGIN.bottom;
      ctx.font = "10px ui-monospace, monospace";
      if (frames.length === 0 || frequencies.length < 2) {
        ctx.fillStyle = ink;
        ctx.globalAlpha = 0.5;
        ctx.fillText("Too few samples for a spectrogram", MARGIN.left + 8, MARGIN.top + 24);
        return;
      }
      let top = -Infinity;
      for (const frame of frames) for (let k = 0; k < frame.length; k++) if (frame[k] > top) top = frame[k];
      const image = new ImageData(frames.length, frequencies.length);
      for (let i = 0; i < frames.length; i++) {
        for (let k = 0; k < frequencies.length; k++) {
          // Row 0 of the picture is the highest frequency.
          const [r, g, b] = ramp((frames[i][k] - (top - rangeDb)) / rangeDb);
          const at = ((frequencies.length - 1 - k) * frames.length + i) * 4;
          image.data[at] = r;
          image.data[at + 1] = g;
          image.data[at + 2] = b;
          image.data[at + 3] = 255;
        }
      }
      const small = document.createElement("canvas");
      small.width = frames.length;
      small.height = frequencies.length;
      small.getContext("2d")!.putImageData(image, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(small, MARGIN.left, MARGIN.top, plotW, plotH);
      ctx.fillStyle = ink;
      ctx.strokeStyle = ink;
      const fMax = frequencies[frequencies.length - 1];
      const t0 = times[0];
      const t1 = times[times.length - 1];
      for (const tick of niceTicks(0, fMax, Math.max(2, Math.floor(plotH / 36)))) {
        const y = MARGIN.top + plotH - (tick / fMax) * plotH;
        ctx.globalAlpha = 0.7;
        ctx.fillText(formatTick(tick, fMax / 5), 4, y + 3);
      }
      const xTicks = niceTicks(t0, t1, Math.max(2, Math.floor(plotW / 80)));
      for (const tick of xTicks) {
        const x = MARGIN.left + ((tick - t0) / Math.max(1e-9, t1 - t0)) * plotW;
        ctx.globalAlpha = 0.7;
        ctx.fillText(formatTick(tick, xTicks.length > 1 ? xTicks[1] - xTicks[0] : 1), x - 6, height - 12);
      }
      ctx.globalAlpha = 0.7;
      ctx.fillText("Hz", 6, MARGIN.top + 8);
      ctx.fillText("seconds", width - 52, height - 1);
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [frames, frequencies, times, rangeDb]);

  return <canvas ref={canvas} className={className ?? "h-full w-full text-foreground"} role="img" aria-label="Spectrogram" />;
}
