// A plain-loop interpreter for the portable IR, in the canonical layout PyTorch uses: feature maps are [c, h, w], weights are `[out, in, kh, kw]` and `[out, in]`.
// It is the executable meaning of ir.json. The oracle test sets the same random weights in a real TF.js model and in this interpreter (through
// lib/portable/ir/weightLayout.ts) and requires the two to give the same answer, which is what holds the `parameters` table, the explicit padding
// and the flatten re-ordering to their definitions. It is slow and exists only for tests.

import type { Ir } from "@/lib/portable/schema";

export interface Value {
  shape: number[];
  data: Float64Array;
}

const size = (shape: readonly number[]) => shape.reduce((a, b) => a * b, 1);

function erf(x: number): number {
  // Abramowitz & Stegun 7.1.26, error below 1.5e-7: well inside the tolerance the tests compare with.
  const sign = x < 0 ? -1 : 1;
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  return sign * (1 - poly * Math.exp(-x * x));
}

const map = (value: Value, f: (x: number) => number): Value => ({ shape: value.shape, data: value.data.map(f) });

/** Reads a [h, w, c] sample, row-major, as a [c, h, w] value. */
export function fromNhwc(sample: ArrayLike<number>, [h, w, c]: number[]): Value {
  const data = new Float64Array(h * w * c);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < c; k++) data[(k * h + y) * w + x] = sample[(y * w + x) * c + k];
  return { shape: [c, h, w], data };
}

/** The inverse of `fromNhwc`. */
export function toNhwc(value: Value): Float64Array {
  const [c, h, w] = value.shape;
  const out = new Float64Array(value.data.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < c; k++) out[(y * w + x) * c + k] = value.data[(k * h + y) * w + x];
  return out;
}

/** Runs one sample through the IR. `weights` are canonical tensors by parameter name. */
export function runIr(ir: Ir, weights: ReadonlyMap<string, ArrayLike<number>>, sample: ArrayLike<number>): Value {
  const get = (name: string) => {
    const w = weights.get(name);
    if (!w) throw new Error(`no weights for ${name}`);
    return w;
  };
  const values = new Map<string, Value>();
  values.set("input", ir.input.layout === "NHWC" ? fromNhwc(sample, ir.input.shape) : { shape: [...ir.input.shape], data: Float64Array.from(sample) });

  for (const op of ir.ops) {
    const inputs = op.inputs.map((id) => values.get(id)!);
    const x = inputs[0];
    let out: Value;
    switch (op.kind) {
      case "dense": {
        const W = get(`${op.id}.weight`);
        const b = op.params.bias ? get(`${op.id}.bias`) : null;
        const n = x.data.length;
        const y = new Float64Array(op.params.units);
        for (let o = 0; o < y.length; o++) {
          let sum = b ? b[o] : 0;
          for (let i = 0; i < n; i++) sum += W[o * n + i] * x.data[i];
          y[o] = sum;
        }
        out = { shape: [op.params.units], data: y };
        break;
      }
      case "conv2d": {
        const [inC, inH, inW] = x.shape;
        const [kh, kw] = op.params.kernel;
        const [sh, sw] = op.params.stride;
        const [top, left, bottom, right] = op.params.padding.pads;
        const outC = op.params.filters;
        const outH = Math.floor((inH + top + bottom - kh) / sh) + 1;
        const outW = Math.floor((inW + left + right - kw) / sw) + 1;
        const W = get(`${op.id}.weight`);
        const b = op.params.bias ? get(`${op.id}.bias`) : null;
        const y = new Float64Array(outC * outH * outW);
        for (let o = 0; o < outC; o++)
          for (let oy = 0; oy < outH; oy++)
            for (let ox = 0; ox < outW; ox++) {
              let sum = b ? b[o] : 0;
              for (let i = 0; i < inC; i++)
                for (let ky = 0; ky < kh; ky++)
                  for (let kx = 0; kx < kw; kx++) {
                    const iy = oy * sh + ky - top;
                    const ix = ox * sw + kx - left;
                    if (iy < 0 || iy >= inH || ix < 0 || ix >= inW) continue;
                    sum += W[((o * inC + i) * kh + ky) * kw + kx] * x.data[(i * inH + iy) * inW + ix];
                  }
              y[(o * outH + oy) * outW + ox] = sum;
            }
        out = { shape: [outC, outH, outW], data: y };
        break;
      }
      case "maxpool2d":
      case "avgpool2d": {
        const [c, inH, inW] = x.shape;
        const [kh, kw] = op.params.kernel;
        const [sh, sw] = op.params.stride;
        const [top, left, bottom, right] = op.params.padding.pads;
        const outH = Math.floor((inH + top + bottom - kh) / sh) + 1;
        const outW = Math.floor((inW + left + right - kw) / sw) + 1;
        const y = new Float64Array(c * outH * outW);
        for (let k = 0; k < c; k++)
          for (let oy = 0; oy < outH; oy++)
            for (let ox = 0; ox < outW; ox++) {
              let best = -Infinity;
              let sum = 0;
              let seen = 0;
              for (let ky = 0; ky < kh; ky++)
                for (let kx = 0; kx < kw; kx++) {
                  const iy = oy * sh + ky - top;
                  const ix = ox * sw + kx - left;
                  if (iy < 0 || iy >= inH || ix < 0 || ix >= inW) continue;
                  const v = x.data[(k * inH + iy) * inW + ix];
                  best = Math.max(best, v);
                  sum += v;
                  seen++;
                }
              y[(k * outH + oy) * outW + ox] = op.kind === "maxpool2d" ? best : sum / seen;
            }
        out = { shape: [c, outH, outW], data: y };
        break;
      }
      case "globalavgpool2d": {
        const [c, h, w] = x.shape;
        out = { shape: [c], data: Float64Array.from({ length: c }, (_, k) => x.data.slice(k * h * w, (k + 1) * h * w).reduce((a, b) => a + b, 0) / (h * w)) };
        break;
      }
      case "flatten":
        out = { shape: [x.data.length], data: x.data };
        break;
      case "reshape":
        out = { shape: [...op.params.shape], data: x.data };
        break;
      case "batchnorm": {
        const gamma = get(`${op.id}.weight`);
        const beta = get(`${op.id}.bias`);
        const mean = get(`${op.id}.running_mean`);
        const variance = get(`${op.id}.running_var`);
        const per = x.shape.length === 3 ? x.shape[1] * x.shape[2] : 1;
        out = { shape: x.shape, data: x.data.map((v, i) => { const k = Math.floor(i / per); return ((v - mean[k]) / Math.sqrt(variance[k] + op.params.epsilon)) * gamma[k] + beta[k]; }) };
        break;
      }
      case "layernorm": {
        const gamma = get(`${op.id}.weight`);
        const beta = get(`${op.id}.bias`);
        // Over the last axis of the IR's layout: the features of a vector or of each step of a sequence, or the channels at each position of a feature map.
        const channels = x.shape.length === 2 ? x.shape[1] : x.shape[0];
        const positions = x.data.length / channels;
        const y = new Float64Array(x.data.length);
        for (let p = 0; p < positions; p++) {
          const at = (k: number) => (x.shape.length === 3 ? k * positions + p : x.shape.length === 2 ? p * channels + k : k);
          let mean = 0;
          for (let k = 0; k < channels; k++) mean += x.data[at(k)];
          mean /= channels;
          let variance = 0;
          for (let k = 0; k < channels; k++) variance += (x.data[at(k)] - mean) ** 2;
          variance /= channels;
          for (let k = 0; k < channels; k++) y[at(k)] = ((x.data[at(k)] - mean) / Math.sqrt(variance + op.params.epsilon)) * gamma[k] + beta[k];
        }
        out = { shape: x.shape, data: y };
        break;
      }
      case "dropout":
        out = x;
        break;
      case "relu":
        out = map(x, (v) => Math.max(0, v));
        break;
      case "leaky_relu":
        out = map(x, (v) => (v >= 0 ? v : v * op.params.negativeSlope));
        break;
      case "gelu":
        out = map(x, (v) => (op.params.approximate === "tanh" ? 0.5 * v * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (v + 0.044715 * v ** 3))) : 0.5 * v * (1 + erf(v / Math.SQRT2))));
        break;
      case "silu":
        out = map(x, (v) => v / (1 + Math.exp(-v)));
        break;
      case "sigmoid":
        out = map(x, (v) => 1 / (1 + Math.exp(-v)));
        break;
      case "tanh":
        out = map(x, Math.tanh);
        break;
      case "softmax": {
        // Over the last axis of the IR's layout: the classes of a vector or step, or the channels at each position of a feature map.
        const channels = x.shape.length === 2 ? x.shape[1] : x.shape[0];
        const positions = x.data.length / channels;
        const y = new Float64Array(x.data.length);
        for (let p = 0; p < positions; p++) {
          const at = (k: number) => (x.shape.length === 3 ? k * positions + p : x.shape.length === 2 ? p * channels + k : k);
          let max = -Infinity;
          for (let k = 0; k < channels; k++) max = Math.max(max, x.data[at(k)]);
          let total = 0;
          for (let k = 0; k < channels; k++) total += Math.exp(x.data[at(k)] - max);
          for (let k = 0; k < channels; k++) y[at(k)] = Math.exp(x.data[at(k)] - max) / total;
        }
        out = { shape: x.shape, data: y };
        break;
      }
      case "lstm":
      case "gru":
      case "simple_rnn": {
        // TensorFlow.js's arithmetic from its documentation: weights [features, gates*units] and [units, gates*units], gates in the order i, f, c, o (LSTM) or z, r, h (GRU).
        const [steps, features] = x.shape;
        const units = op.params.units;
        const gates = op.kind === "lstm" ? 4 : op.kind === "gru" ? 3 : 1;
        const hard = (v: number) => Math.min(1, Math.max(0, 0.2 * v + 0.5));
        const read = (side: string, backwards: boolean) => {
          const K = get(`${op.id}.${side}kernel`);
          const R = get(`${op.id}.${side}recurrent_kernel`);
          const b = get(`${op.id}.${side}bias`);
          let h = new Array<number>(units).fill(0);
          let cell = new Array<number>(units).fill(0);
          const states: number[][] = [];
          for (let s = 0; s < steps; s++) {
            const t = backwards ? steps - 1 - s : s;
            const input = (g: number, u: number) => {
              let sum = b[g * units + u];
              for (let f = 0; f < features; f++) sum += x.data[t * features + f] * K[f * gates * units + g * units + u];
              return sum;
            };
            const recurrent = (state: number[], g: number, u: number) => state.reduce((sum, v, i) => sum + v * R[i * gates * units + g * units + u], 0);
            let next: number[];
            if (op.kind === "lstm") {
              const z = (g: number, u: number) => input(g, u) + recurrent(h, g, u);
              cell = cell.map((c, u) => hard(z(1, u)) * c + hard(z(0, u)) * Math.tanh(z(2, u)));
              next = cell.map((c, u) => hard(z(3, u)) * Math.tanh(c));
            } else if (op.kind === "gru") {
              const update = h.map((_, u) => hard(input(0, u) + recurrent(h, 0, u)));
              const reset = h.map((_, u) => hard(input(1, u) + recurrent(h, 1, u)));
              const gated = h.map((v, u) => v * reset[u]);
              next = h.map((v, u) => update[u] * v + (1 - update[u]) * Math.tanh(input(2, u) + recurrent(gated, 2, u)));
            } else next = h.map((_, u) => Math.tanh(input(0, u) + recurrent(h, 0, u)));
            h = next;
            states.push(h);
          }
          return backwards ? { states: [...states].reverse(), last: h } : { states, last: h };
        };
        const sides = op.params.bidirectional ? [read("forward_", false), read("backward_", true)] : [read("", false)];
        const width = units * sides.length;
        out = op.params.returnSequences
          ? { shape: [steps, width], data: Float64Array.from(Array.from({ length: steps }, (_, t) => sides.flatMap((side) => side.states[t])).flat()) }
          : { shape: [width], data: Float64Array.from(sides.flatMap((side) => side.last)) };
        break;
      }
      case "add":
        out = { shape: x.shape, data: x.data.map((v, i) => inputs.reduce((sum, other, n) => (n === 0 ? v : sum + other.data[i]), 0)) };
        break;
      case "concat": {
        // The IR's axis counts [h, w, c] for an image, while this interpreter stores [c, h, w]: the channel axis (2) is storage axis 0.
        const imageLike = x.shape.length === 3;
        const storageAxis = imageLike ? (op.params.axis === 2 ? 0 : op.params.axis + 1) : op.params.axis;
        if (storageAxis !== 0) throw new Error("the reference interpreter joins on the channel axis only");
        const data = new Float64Array(inputs.reduce((n, v) => n + v.data.length, 0));
        let at = 0;
        for (const v of inputs) {
          data.set(v.data, at);
          at += v.data.length;
        }
        out = { shape: [inputs.reduce((n, v) => n + v.shape[0], 0), ...x.shape.slice(1)], data };
        break;
      }
    }
    if (size(out.shape) !== out.data.length) throw new Error(`${op.id}: ${out.data.length} values for shape [${out.shape.join(", ")}]`);
    values.set(op.id, out);
  }
  return values.get(ir.output.id)!;
}
