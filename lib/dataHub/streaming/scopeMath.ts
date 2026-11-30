// The arithmetic of the live plot, with no canvas in it: reducing thousands of samples to one minimum and maximum per pixel column
// (so a kilohertz signal draws as fast as a slow one), choosing the vertical range, and choosing tick marks.

export interface Columns {
  /** The smallest and largest sample falling in each pixel column; only meaningful where `has` is 1. */
  min: Float64Array;
  max: Float64Array;
  has: Uint8Array;
}

/** The first index whose time is at or after `t` (times ascend). */
export function lowerBound(times: ArrayLike<number>, t: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** One minimum and maximum per pixel column over the window [from, to]. Missing samples (NaN) are skipped. */
export function decimate(times: ArrayLike<number>, values: ArrayLike<number>, from: number, to: number, pixels: number): Columns {
  const min = new Float64Array(pixels).fill(Infinity);
  const max = new Float64Array(pixels).fill(-Infinity);
  const has = new Uint8Array(pixels);
  if (pixels <= 0 || !(to > from)) return { min, max, has };
  const scale = pixels / (to - from);
  const n = Math.min(times.length, values.length);
  for (let i = lowerBound(times, from); i < n; i++) {
    const t = times[i];
    if (t > to) break;
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    let x = Math.floor((t - from) * scale);
    if (x >= pixels) x = pixels - 1;
    if (v < min[x]) min[x] = v;
    if (v > max[x]) max[x] = v;
    has[x] = 1;
  }
  return { min, max, has };
}

export interface Range {
  lo: number;
  hi: number;
}

/** The vertical range that holds every column, with a little room, never of zero height. */
export function rangeOf(columns: readonly Columns[]): Range | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of columns) {
    for (let x = 0; x < c.has.length; x++) {
      if (!c.has[x]) continue;
      if (c.min[x] < lo) lo = c.min[x];
      if (c.max[x] > hi) hi = c.max[x];
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  if (hi === lo) {
    const pad = Math.abs(hi) > 0 ? Math.abs(hi) * 0.05 : 1;
    return { lo: lo - pad, hi: hi + pad };
  }
  const pad = (hi - lo) * 0.06;
  return { lo: lo - pad, hi: hi + pad };
}

/** Tick values at 1, 2 or 5 times a power of ten, about `count` of them across [lo, hi]. */
export function niceTicks(lo: number, hi: number, count: number): number[] {
  const span = hi - lo;
  if (!(span > 0) || count < 1) return [];
  const rough = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalised = rough / magnitude;
  const step = (normalised < 1.5 ? 1 : normalised < 3.5 ? 2 : normalised < 7.5 ? 5 : 10) * magnitude;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(12)));
  return out;
}

/** A tick value as short text: "0.5", "120", "1.2k". */
export function formatTick(v: number, step: number): string {
  const abs = Math.abs(v);
  if (abs >= 10_000) return `${Number((v / 1000).toPrecision(3))}k`;
  const digits = step >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(step)));
  return v.toFixed(digits);
}

/** The seconds a window of the plot may show. */
export const WINDOW_CHOICES: readonly { seconds: number; label: string }[] = [
  { seconds: 2, label: "2 s" },
  { seconds: 5, label: "5 s" },
  { seconds: 10, label: "10 s" },
  { seconds: 30, label: "30 s" },
  { seconds: 60, label: "1 min" },
  { seconds: 300, label: "5 min" },
];

/** How many recent samples cover `seconds` at a measured rate, with room to spare. */
export function samplesFor(seconds: number, rateHz: number | null, rows: number): number {
  const rate = rateHz && rateHz > 0 ? rateHz : 200;
  return Math.min(rows, Math.min(600_000, Math.ceil(seconds * rate * 1.25) + 16));
}

/** Colours for the channels, readable on a light and a dark background. */
export const CHANNEL_COLORS: readonly string[] = ["#0ea5e9", "#ec4899", "#eab308", "#22c55e", "#8b5cf6", "#f97316", "#14b8a6", "#ef4444", "#64748b", "#84cc16"];
