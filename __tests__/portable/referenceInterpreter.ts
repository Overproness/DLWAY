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

/** y[r] = W x[r] + b for each of `rows` rows of `inF` numbers; W is [outF, inF] (PyTorch's layout). */
function linearRows(x: ArrayLike<number>, rows: number, inF: number, W: ArrayLike<number>, b: ArrayLike<number> | null, outF: number, wOffset = 0, bOffset = 0): Float64Array {
  const y = new Float64Array(rows * outF);
  for (let r = 0; r < rows; r++)
    for (let o = 0; o < outF; o++) {
      let sum = b ? b[bOffset + o] : 0;
      for (let i = 0; i < inF; i++) sum += W[wOffset + o * inF + i] * x[r * inF + i];
      y[r * outF + o] = sum;
    }
  return y;
}

function softmaxRow(row: Float64Array): Float64Array {
  const top = Math.max(...row);
  const e = row.map((v) => Math.exp(v - top));
  const total = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / total);
}

/** Scaled dot-product attention of `heads` heads over already projected queries [T, dim] and keys and values [S, dim], read head by head. */
function attend(q: Float64Array, k: Float64Array, v: Float64Array, T: number, S: number, dim: number, heads: number): Float64Array {
  const size = dim / heads;
  const out = new Float64Array(T * dim);
  for (let h = 0; h < heads; h++)
    for (let t = 0; t < T; t++) {
      const scores = new Float64Array(S);
      for (let s = 0; s < S; s++) {
        let dot = 0;
        for (let i = 0; i < size; i++) dot += q[t * dim + h * size + i] * k[s * dim + h * size + i];
        scores[s] = dot / Math.sqrt(size);
      }
      const weights = softmaxRow(scores);
      for (let i = 0; i < size; i++) {
        let sum = 0;
        for (let s = 0; s < S; s++) sum += weights[s] * v[s * dim + h * size + i];
        out[t * dim + h * size + i] = sum;
      }
    }
  return out;
}

function layerNormRows(x: Float64Array, rows: number, dim: number, weight: ArrayLike<number>, bias: ArrayLike<number>, eps = 1e-5): Float64Array {
  const y = new Float64Array(x.length);
  for (let r = 0; r < rows; r++) {
    let mean = 0;
    for (let i = 0; i < dim; i++) mean += x[r * dim + i];
    mean /= dim;
    let variance = 0;
    for (let i = 0; i < dim; i++) variance += (x[r * dim + i] - mean) ** 2;
    variance /= dim;
    for (let i = 0; i < dim; i++) y[r * dim + i] = ((x[r * dim + i] - mean) / Math.sqrt(variance + eps)) * weight[i] + bias[i];
  }
  return y;
}

const activationOf = (kind: string, v: number): number => {
  switch (kind) {
    case "relu": return Math.max(0, v);
    case "gelu": return 0.5 * v * (1 + erf(v / Math.SQRT2));
    case "silu": return v / (1 + Math.exp(-v));
    case "sigmoid": return 1 / (1 + Math.exp(-v));
    case "tanh": return Math.tanh(v);
    case "mish": return v * Math.tanh(Math.log1p(Math.exp(v)));
    default: return v;
  }
};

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
      case "depthwiseconv2d":
      case "separableconv2d": {
        // One kernel for each channel; a separable convolution then mixes the channels with a 1×1 convolution of its own.
        const [inC, inH, inW] = x.shape;
        const [kh, kw] = op.params.kernel;
        const [sh, sw] = op.params.stride;
        const [top, left, bottom, right] = op.params.padding.pads;
        const outH = Math.floor((inH + top + bottom - kh) / sh) + 1;
        const outW = Math.floor((inW + left + right - kw) / sw) + 1;
        const separable = op.kind === "separableconv2d";
        const D = get(separable ? `${op.id}.depthwise.weight` : `${op.id}.weight`);
        const spatial = new Float64Array(inC * outH * outW);
        for (let k = 0; k < inC; k++)
          for (let oy = 0; oy < outH; oy++)
            for (let ox = 0; ox < outW; ox++) {
              let sum = 0;
              for (let ky = 0; ky < kh; ky++)
                for (let kx = 0; kx < kw; kx++) {
                  const iy = oy * sh + ky - top;
                  const ix = ox * sw + kx - left;
                  if (iy < 0 || iy >= inH || ix < 0 || ix >= inW) continue;
                  sum += D[(k * kh + ky) * kw + kx] * x.data[(k * inH + iy) * inW + ix];
                }
              spatial[(k * outH + oy) * outW + ox] = sum;
            }
        if (!separable) {
          const b = op.params.bias ? get(`${op.id}.bias`) : null;
          if (b) for (let k = 0; k < inC; k++) for (let i = 0; i < outH * outW; i++) spatial[k * outH * outW + i] += b[k];
          out = { shape: [inC, outH, outW], data: spatial };
          break;
        }
        const P = get(`${op.id}.pointwise.weight`);
        const b = op.params.bias ? get(`${op.id}.pointwise.bias`) : null;
        const outC = op.params.filters;
        const y = new Float64Array(outC * outH * outW);
        for (let o = 0; o < outC; o++)
          for (let i = 0; i < outH * outW; i++) {
            let sum = b ? b[o] : 0;
            for (let k = 0; k < inC; k++) sum += P[o * inC + k] * spatial[k * outH * outW + i];
            y[o * outH * outW + i] = sum;
          }
        out = { shape: [outC, outH, outW], data: y };
        break;
      }
      case "convtranspose2d": {
        // Each input cell lays a copy of the kernel, scaled by its value, on the output at its stride; the crop and the extra cells are then applied.
        const [inC, inH, inW] = x.shape;
        const [kh, kw] = op.params.kernel;
        const [sh, sw] = op.params.stride;
        const [top, left, bottom, right] = op.params.crop.pads;
        const fullH = (inH - 1) * sh + kh;
        const fullW = (inW - 1) * sw + kw;
        const outC = op.params.filters;
        const W = get(`${op.id}.weight`);
        const b = op.params.bias ? get(`${op.id}.bias`) : null;
        const full = new Float64Array(outC * fullH * fullW);
        for (let i = 0; i < inC; i++)
          for (let iy = 0; iy < inH; iy++)
            for (let ix = 0; ix < inW; ix++) {
              const v = x.data[(i * inH + iy) * inW + ix];
              for (let o = 0; o < outC; o++)
                for (let ky = 0; ky < kh; ky++)
                  for (let kx = 0; kx < kw; kx++) full[(o * fullH + iy * sh + ky) * fullW + ix * sw + kx] += W[((i * outC + o) * kh + ky) * kw + kx] * v;
            }
        const outH = fullH - top - bottom + op.params.outputPadding[0];
        const outW = fullW - left - right + op.params.outputPadding[1];
        const y = new Float64Array(outC * outH * outW);
        for (let o = 0; o < outC; o++)
          for (let oy = 0; oy < outH; oy++)
            for (let ox = 0; ox < outW; ox++) {
              const fy = oy + top;
              const fx = ox + left;
              y[(o * outH + oy) * outW + ox] = (fy < fullH && fx < fullW ? full[(o * fullH + fy) * fullW + fx] : 0) + (b ? b[o] : 0);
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
      case "globalmaxpool2d": {
        const [c, h, w] = x.shape;
        out = { shape: [c], data: Float64Array.from({ length: c }, (_, k) => Math.max(...x.data.slice(k * h * w, (k + 1) * h * w))) };
        break;
      }
      case "embedding": {
        // A vector of ids, read from numbers: each id picks a row of the table.
        const table = get(`${op.id}.weight`);
        const { vocab, dim } = op.params;
        const y = new Float64Array(x.data.length * dim);
        x.data.forEach((id, step) => {
          const row = Math.trunc(id);
          if (row < 0 || row >= vocab) throw new Error(`token id ${id} is not in a vocabulary of ${vocab}`);
          for (let d = 0; d < dim; d++) y[step * dim + d] = table[row * dim + d];
        });
        out = { shape: [x.shape[0], dim], data: y };
        break;
      }
      case "conv1d": {
        const [steps, inC] = x.shape;
        const [before, after] = op.params.padding.pads;
        const { kernel, stride, filters } = op.params;
        const outSteps = Math.floor((steps + before + after - kernel) / stride) + 1;
        const W = get(`${op.id}.weight`); // [filters, in, kernel]
        const b = op.params.bias ? get(`${op.id}.bias`) : null;
        const y = new Float64Array(outSteps * filters);
        for (let t = 0; t < outSteps; t++)
          for (let o = 0; o < filters; o++) {
            let sum = b ? b[o] : 0;
            for (let i = 0; i < inC; i++)
              for (let k = 0; k < kernel; k++) {
                const at = t * stride + k - before;
                if (at < 0 || at >= steps) continue;
                sum += W[(o * inC + i) * kernel + k] * x.data[at * inC + i];
              }
            y[t * filters + o] = sum;
          }
        out = { shape: [outSteps, filters], data: y };
        break;
      }
      case "maxpool1d":
      case "avgpool1d": {
        const [steps, channels] = x.shape;
        const { kernel, stride } = op.params;
        const outSteps = Math.floor((steps - kernel) / stride) + 1;
        const y = new Float64Array(outSteps * channels);
        for (let t = 0; t < outSteps; t++)
          for (let k = 0; k < channels; k++) {
            let best = -Infinity;
            let sum = 0;
            for (let j = 0; j < kernel; j++) {
              const v = x.data[(t * stride + j) * channels + k];
              best = Math.max(best, v);
              sum += v;
            }
            y[t * channels + k] = op.kind === "maxpool1d" ? best : sum / kernel;
          }
        out = { shape: [outSteps, channels], data: y };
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
      case "spatialdropout1d":
      case "alphadropout":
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
      case "multiply":
        out = { shape: x.shape, data: x.data.map((v, i) => inputs.reduce((product, other, n) => (n === 0 ? v : product * other.data[i]), 1)) };
        break;
      case "average":
        out = { shape: x.shape, data: x.data.map((v, i) => inputs.reduce((sum, other, n) => (n === 0 ? v : sum + other.data[i]), 0) / inputs.length) };
        break;
      case "subtract":
        out = { shape: x.shape, data: x.data.map((v, i) => v - inputs[1].data[i]) };
        break;
      case "mish":
        out = map(x, (v) => activationOf("mish", v));
        break;
      case "groupnorm":
      case "instancenorm": {
        // Channels are the first axis of a feature map, the last of a sequence, the only one of a vector.
        const rank = x.shape.length;
        const channels = rank === 3 ? x.shape[0] : x.shape[rank - 1];
        const per = rank === 3 ? x.shape[1] * x.shape[2] : rank === 2 ? x.shape[0] : 1;
        const at = (k: number, i: number) => (rank === 3 ? k * per + i : rank === 2 ? i * channels + k : k);
        const groups = op.kind === "groupnorm" ? op.params.groups : channels;
        const w = get(`${op.id}.weight`);
        const b = get(`${op.id}.bias`);
        const size = channels / groups;
        const y = new Float64Array(x.data.length);
        for (let g = 0; g < groups; g++) {
          let mean = 0;
          for (let k = g * size; k < (g + 1) * size; k++) for (let i = 0; i < per; i++) mean += x.data[at(k, i)];
          mean /= size * per;
          let variance = 0;
          for (let k = g * size; k < (g + 1) * size; k++) for (let i = 0; i < per; i++) variance += (x.data[at(k, i)] - mean) ** 2;
          variance /= size * per;
          for (let k = g * size; k < (g + 1) * size; k++) for (let i = 0; i < per; i++) y[at(k, i)] = ((x.data[at(k, i)] - mean) / Math.sqrt(variance + op.params.epsilon)) * w[k] + b[k];
        }
        out = { shape: x.shape, data: y };
        break;
      }
      case "rmsnorm": {
        const rank = x.shape.length;
        const channels = rank === 3 ? x.shape[0] : x.shape[rank - 1];
        const per = x.data.length / channels;
        const w = get(`${op.id}.weight`);
        const at = (k: number, i: number) => (rank === 3 ? k * per + i : i * channels + k);
        const y = new Float64Array(x.data.length);
        for (let i = 0; i < per; i++) {
          let square = 0;
          for (let k = 0; k < channels; k++) square += x.data[at(k, i)] ** 2;
          const scale = 1 / Math.sqrt(square / channels + op.params.epsilon);
          for (let k = 0; k < channels; k++) y[at(k, i)] = x.data[at(k, i)] * scale * w[k];
        }
        out = { shape: x.shape, data: y };
        break;
      }
      case "adaptiveavgpool2d": {
        const [c, h, w] = x.shape;
        const [oh, ow] = op.params.output;
        const y = new Float64Array(c * oh * ow);
        for (let k = 0; k < c; k++)
          for (let i = 0; i < oh; i++)
            for (let j = 0; j < ow; j++) {
              const y0 = Math.floor((i * h) / oh), y1 = Math.ceil(((i + 1) * h) / oh);
              const x0 = Math.floor((j * w) / ow), x1 = Math.ceil(((j + 1) * w) / ow);
              let sum = 0;
              for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) sum += x.data[(k * h + yy) * w + xx];
              y[(k * oh + i) * ow + j] = sum / ((y1 - y0) * (x1 - x0));
            }
        out = { shape: [c, oh, ow], data: y };
        break;
      }
      case "permute": {
        const [steps, features] = x.shape;
        const swap = op.params.dims[0] === 2;
        out = swap
          ? { shape: [features, steps], data: Float64Array.from({ length: x.data.length }, (_, n) => x.data[(n % steps) * features + Math.floor(n / steps)]) }
          : x;
        break;
      }
      case "repeatvector":
        out = { shape: [op.params.n, x.shape[0]], data: Float64Array.from({ length: op.params.n * x.data.length }, (_, n) => x.data[n % x.data.length]) };
        break;
      case "timedense": {
        const [steps, features] = x.shape;
        out = { shape: [steps, op.params.units], data: linearRows(x.data, steps, features, get(`${op.id}.weight`), op.params.bias ? get(`${op.id}.bias`) : null, op.params.units) };
        break;
      }
      case "convtranspose1d": {
        const [steps, inC] = x.shape;
        const { filters, kernel, stride, outputPadding } = op.params;
        const [before, after] = op.params.crop.pads;
        const W = get(`${op.id}.weight`);
        const b = op.params.bias ? get(`${op.id}.bias`) : null;
        const fullLength = (steps - 1) * stride + kernel;
        const full = new Float64Array(fullLength * filters);
        for (let i = 0; i < steps; i++)
          for (let ci = 0; ci < inC; ci++)
            for (let o = 0; o < filters; o++)
              for (let kk = 0; kk < kernel; kk++) full[(i * stride + kk) * filters + o] += x.data[i * inC + ci] * W[(ci * filters + o) * kernel + kk];
        const outLength = fullLength - before - after + outputPadding;
        const y = new Float64Array(outLength * filters);
        for (let t = 0; t < outLength; t++) for (let o = 0; o < filters; o++) y[t * filters + o] = (t + before < fullLength ? full[(t + before) * filters + o] : 0) + (b ? b[o] : 0);
        out = { shape: [outLength, filters], data: y };
        break;
      }
      case "attention":
      case "crossattention": {
        const memory = op.kind === "crossattention" ? inputs[1] : x;
        const [T, features] = x.shape;
        const [S, memoryFeatures] = memory.shape;
        const { heads, dim } = op.params;
        const size = dim / heads;
        // Each head has projections of its own; the per-head results sit side by side, as the browser joins them.
        const q = new Float64Array(T * dim);
        const k = new Float64Array(S * dim);
        const v = new Float64Array(S * dim);
        for (let h = 0; h < heads; h++) {
          const project = (letter: string, source: Value, inF: number, rows: number, into: Float64Array) => {
            const y = linearRows(source.data, rows, inF, get(`${op.id}.${letter}.${h}.weight`), get(`${op.id}.${letter}.${h}.bias`), size);
            for (let r = 0; r < rows; r++) for (let i = 0; i < size; i++) into[r * dim + h * size + i] = y[r * size + i];
          };
          project("q", x, features, T, q);
          project("k", memory, memoryFeatures, S, k);
          project("v", memory, memoryFeatures, S, v);
        }
        const joined = attend(q, k, v, T, S, dim, heads);
        out = { shape: [T, dim], data: linearRows(joined, T, dim, get(`${op.id}.out.weight`), get(`${op.id}.out.bias`), dim) };
        break;
      }
      case "positionalencoding": {
        const [steps, features] = x.shape;
        const y = Float64Array.from(x.data);
        for (let t = 0; t < steps; t++)
          for (let i = 0; i < features; i++) {
            const rate = Math.pow(10000, -(2 * Math.floor(i / 2)) / features);
            y[t * features + i] += i % 2 === 0 ? Math.sin(t * rate) : Math.cos(t * rate);
          }
        out = { shape: x.shape, data: y };
        break;
      }
      case "transformerencoder":
      case "transformerdecoder": {
        const { dModel: d, heads, layers, ff } = op.params;
        const decoder = op.kind === "transformerdecoder";
        const [T] = x.shape;
        const S = decoder ? inputs[1].shape[0] : T;
        const memory = decoder ? inputs[1].data : null;
        let h: Float64Array = Float64Array.from(x.data);
        // PyTorch's attention keeps the three projections in one [3d, d] matrix: queries, then keys, then values.
        const mha = (prefix: string, query: Float64Array, rowsQ: number, source: Float64Array, rowsS: number) => {
          const W = get(`${prefix}.in_proj_weight`);
          const B = get(`${prefix}.in_proj_bias`);
          const q = linearRows(query, rowsQ, d, W, B, d, 0, 0);
          const k = linearRows(source, rowsS, d, W, B, d, d * d, d);
          const v = linearRows(source, rowsS, d, W, B, d, 2 * d * d, 2 * d);
          return linearRows(attend(q, k, v, rowsQ, rowsS, d, heads), rowsQ, d, get(`${prefix}.out_proj.weight`), get(`${prefix}.out_proj.bias`), d);
        };
        const add = (a: Float64Array, b: Float64Array) => a.map((value, i) => value + b[i]);
        const norm = (prefix: string, value: Float64Array) => layerNormRows(value, T, d, get(`${prefix}.weight`), get(`${prefix}.bias`));
        for (let n = 0; n < layers; n++) {
          const at = `${op.id}.layers.${n}`;
          h = norm(`${at}.norm1`, add(h, mha(`${at}.self_attn`, h, T, h, T)));
          if (decoder) h = norm(`${at}.norm2`, add(h, mha(`${at}.multihead_attn`, h, T, memory!, S)));
          const hidden = linearRows(h, T, d, get(`${at}.linear1.weight`), get(`${at}.linear1.bias`), ff).map((v) => Math.max(0, v));
          const feed = linearRows(hidden, T, ff, get(`${at}.linear2.weight`), get(`${at}.linear2.bias`), d);
          h = norm(`${at}.norm${decoder ? 3 : 2}`, add(h, feed));
        }
        out = { shape: [T, d], data: h };
        break;
      }
      case "feedforward": {
        const features = x.shape[x.shape.length - 1];
        const rows = x.data.length / features;
        const hidden = linearRows(x.data, rows, features, get(`${op.id}.linear1.weight`), get(`${op.id}.linear1.bias`), op.params.ff).map((v) => activationOf(op.params.activation, v));
        out = { shape: [...x.shape.slice(0, -1), op.params.dModel], data: linearRows(hidden, rows, op.params.ff, get(`${op.id}.linear2.weight`), get(`${op.id}.linear2.bias`), op.params.dModel) };
        break;
      }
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
