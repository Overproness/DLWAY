// How the next trial's settings are chosen. Three samplers:
//   random  each setting drawn independently over its range
//   grid    every combination of a few values per setting, in a seeded shuffled order (so a grid cut short still covers the space)
//   tpe     Tree-structured Parzen Estimator, the Bayesian method Optuna and Hyperopt use by default: after some random trials, split what has been tried into
//           the better quarter-ish and the rest, model where each setting's good values lie and where its bad ones do, and pick the value that is most
//           likely under "good" compared with "bad". Each setting is modelled alone (the "independent" TPE).
//
// Every draw comes from a generator seeded by (seed, trial number), so the same seed and the same history always choose the same settings, however the
// trials were scheduled.

import { makeRandom, shuffleInPlace } from "../explain/random";
import { fit, gridCombinations, isActive } from "./space";
import type { CategoricalSpec, Direction, FloatSpec, IntSpec, ParamSpec, ParamValue, Params, SearchSpace, Trial, TuneMethod } from "./types";
import { isFinished } from "./types";

export type Random = () => number;

/** A generator for one trial: the same for the same (seed, trial number). */
export function randomFor(seed: number, trialNumber: number, salt = 0): Random {
  let h = Math.imul((Math.trunc(seed) >>> 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(trialNumber + 1, 0xc2b2ae35) ^ Math.imul(salt + 1, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  const rng = makeRandom((h ^ (h >>> 15)) >>> 0);
  // The first draws of a freshly seeded generator are correlated across neighbouring seeds; discard a few.
  for (let i = 0; i < 4; i++) rng();
  return rng;
}

// ---- drawing one setting uniformly -------------------------------------------------------------------------------------------------------

function drawUniform(spec: ParamSpec, random: Random): ParamValue {
  if (spec.kind === "categorical") return spec.choices[Math.min(spec.choices.length - 1, Math.floor(random() * spec.choices.length))];
  const lo = spec.kind === "int" ? spec.min - 0.5 : spec.min;
  const hi = spec.kind === "int" ? spec.max + 0.5 : spec.max;
  if (spec.log) {
    const a = Math.log(Math.max(lo, 1e-12));
    const b = Math.log(hi);
    return fit(spec, Math.exp(a + random() * (b - a)));
  }
  return fit(spec, lo + random() * (hi - lo));
}

export interface Sampler {
  readonly name: string;
  /** The settings for trial `number`, given what has been tried; null when the sampler has nothing left to try (a finished grid). A sampler that lives
   *  elsewhere (Optuna in Python) answers later. */
  suggest(number: number, history: readonly Trial[]): Params | null | Promise<Params | null>;
  /** Told of each trial when it finishes (in trial order), for a sampler that keeps its own record of them. */
  tell?(trial: Trial): void | Promise<void>;
  /** Called once when the search is over. */
  dispose?(): void | Promise<void>;
}

/** A sampler that answers at once (all the built-in ones). */
export interface SyncSampler extends Sampler {
  suggest(number: number, history: readonly Trial[]): Params | null;
}

export function randomSampler(space: SearchSpace, seed: number): SyncSampler {
  return {
    name: "random",
    suggest(number) {
      const random = randomFor(seed, number);
      const chosen: Params = {};
      for (const spec of space.params) if (isActive(spec, chosen)) chosen[spec.name] = drawUniform(spec, random);
      return chosen;
    },
  };
}

export function gridSampler(space: SearchSpace, seed: number, pointsPerSetting = 5): SyncSampler {
  let combinations: Params[] | null = null;
  return {
    name: "grid",
    suggest(number) {
      combinations ??= shuffleInPlace(gridCombinations(space, pointsPerSetting), makeRandom(seed ^ 0x51ed270b));
      return number < combinations.length ? combinations[number] : null;
    },
  };
}

/** How many trials a grid has: the number of combinations. */
export function gridSize(space: SearchSpace, pointsPerSetting = 5): number {
  return gridCombinations(space, pointsPerSetting).length;
}

// ---- TPE -----------------------------------------------------------------------------------------------------------------------------------

/** How many trials are chosen at random before the model takes over. */
export const TPE_STARTUP_TRIALS = 10;
const CANDIDATES = 24;

/** The number of trials called "good": a tenth of those so far, between one and twenty-five. */
export const goodCount = (finished: number): number => Math.min(Math.ceil(0.1 * finished), 25);

const SQRT2 = Math.SQRT2;

/** The normal distribution's cumulative function (Abramowitz and Stegun 7.1.26 for erf; accurate to about 1.5e-7). */
function normalCdf(x: number): number {
  const z = Math.abs(x) / SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-z * z);
  return 0.5 * (1 + (x >= 0 ? erf : -erf));
}

function gaussian(random: Random): number {
  let u = 0;
  while (u === 0) u = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

interface Mixture {
  mus: number[];
  sigmas: number[];
  weights: number[];
  lo: number;
  hi: number;
}

/** A mixture of normal distributions cut off at the range, one per observation and one broad one for the prior (the whole range). Each observation's
 *  width is its larger distance to a neighbour, so crowded regions get sharp peaks and sparse ones broad ones. */
function buildMixture(observations: readonly number[], lo: number, hi: number): Mixture {
  const sorted = [...observations].sort((a, b) => a - b);
  const range = hi - lo;
  const minSigma = range / Math.min(100, 1 + sorted.length + 1);
  const sigmas = sorted.map((mu, i) => {
    const left = i === 0 ? mu - lo : mu - sorted[i - 1];
    const right = i === sorted.length - 1 ? hi - mu : sorted[i + 1] - mu;
    return Math.min(range, Math.max(minSigma, left, right));
  });
  const mus = [...sorted, (lo + hi) / 2];
  sigmas.push(range);
  const weights = new Array<number>(mus.length).fill(1 / mus.length);
  return { mus, sigmas, weights, lo, hi };
}

function mixtureLogPdf(mixture: Mixture, x: number): number {
  let total = 0;
  for (let k = 0; k < mixture.mus.length; k++) {
    const s = mixture.sigmas[k];
    const z = (x - mixture.mus[k]) / s;
    const mass = normalCdf((mixture.hi - mixture.mus[k]) / s) - normalCdf((mixture.lo - mixture.mus[k]) / s);
    total += (mixture.weights[k] * Math.exp(-0.5 * z * z)) / (s * Math.sqrt(2 * Math.PI) * Math.max(mass, 1e-12));
  }
  return Math.log(Math.max(total, 1e-300));
}

function mixtureSample(mixture: Mixture, random: Random): number {
  let pick = random();
  let k = 0;
  while (k < mixture.weights.length - 1 && pick > mixture.weights[k]) {
    pick -= mixture.weights[k];
    k++;
  }
  for (let attempt = 0; attempt < 50; attempt++) {
    const x = mixture.mus[k] + mixture.sigmas[k] * gaussian(random);
    if (x >= mixture.lo && x <= mixture.hi) return x;
  }
  return mixture.lo + random() * (mixture.hi - mixture.lo);
}

/** The range a numeric setting is searched over, in the units it is modelled in (the logarithm for a logarithmic one; a whole number gets half a step
 *  of room on each side so its end values are as likely as the others). */
function modelRange(spec: IntSpec | FloatSpec): { lo: number; hi: number; toModel: (v: number) => number; fromModel: (m: number) => number } {
  const margin = spec.kind === "int" ? (spec.step ?? 1) / 2 : 0;
  const lo = spec.min - margin;
  const hi = spec.max + margin;
  if (spec.log) {
    const floor = Math.max(lo, 1e-12);
    return { lo: Math.log(floor), hi: Math.log(hi), toModel: (v) => Math.log(Math.max(v, floor)), fromModel: (m) => Math.exp(m) };
  }
  return { lo, hi, toModel: (v) => v, fromModel: (m) => m };
}

function chooseNumeric(spec: IntSpec | FloatSpec, good: number[], bad: number[], random: Random): number {
  const { lo, hi, toModel, fromModel } = modelRange(spec);
  const below = buildMixture(good.map(toModel), lo, hi);
  const above = buildMixture(bad.map(toModel), lo, hi);
  let best = 0;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < CANDIDATES; i++) {
    const m = mixtureSample(below, random);
    const score = mixtureLogPdf(below, m) - mixtureLogPdf(above, m);
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return fit(spec, fromModel(best));
}

function chooseCategory(spec: CategoricalSpec, good: ParamValue[], bad: ParamValue[], random: Random): ParamValue {
  const smoothing = 1;
  const weights = (observed: ParamValue[]): number[] => {
    const counts = spec.choices.map((c) => observed.filter((o) => o === c).length + smoothing / spec.choices.length);
    const total = counts.reduce((a, b) => a + b, 0);
    return counts.map((c) => c / total);
  };
  const pBelow = weights(good);
  const pAbove = weights(bad);
  let best = 0;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < CANDIDATES; i++) {
    // A candidate drawn from the "good" distribution; the best ratio wins.
    let pick = random();
    let k = 0;
    while (k < pBelow.length - 1 && pick > pBelow[k]) {
      pick -= pBelow[k];
      k++;
    }
    const score = Math.log(pBelow[k]) - Math.log(pAbove[k]);
    if (score > bestScore) {
      bestScore = score;
      best = k;
    }
  }
  return spec.choices[best];
}

export interface TpeOptions {
  direction: Direction;
  startupTrials?: number;
}

export function tpeSampler(space: SearchSpace, seed: number, options: TpeOptions): SyncSampler {
  const startup = options.startupTrials ?? TPE_STARTUP_TRIALS;
  const fallback = randomSampler(space, seed);
  return {
    name: "tpe",
    suggest(number, history) {
      const finished = history.filter(isFinished);
      if (finished.length < startup) return fallback.suggest(number, history);

      // Best first.
      const ranked = [...finished].sort((a, b) => (options.direction === "maximize" ? (b.value as number) - (a.value as number) : (a.value as number) - (b.value as number)) || a.number - b.number);
      const n = goodCount(finished.length);
      const goodTrials = ranked.slice(0, n);
      const badTrials = ranked.slice(n);

      const random = randomFor(seed, number, 1);
      const chosen: Params = {};
      for (const spec of space.params) {
        if (!isActive(spec, chosen)) continue;
        const goodValues = goodTrials.map((t) => t.params[spec.name]).filter((v) => v !== undefined);
        const badValues = badTrials.map((t) => t.params[spec.name]).filter((v) => v !== undefined);
        if (goodValues.length === 0) {
          chosen[spec.name] = drawUniform(spec, random);
        } else if (spec.kind === "categorical") {
          chosen[spec.name] = chooseCategory(spec, goodValues, badValues, random);
        } else {
          chosen[spec.name] = chooseNumeric(spec, goodValues as number[], badValues as number[], random);
        }
      }
      return chosen;
    },
  };
}

export function makeSampler(method: TuneMethod, space: SearchSpace, seed: number, direction: Direction): Sampler {
  if (method === "optuna") throw new Error("The Optuna sampler runs in Python and has to be supplied by the caller.");
  return method === "grid" ? gridSampler(space, seed) : method === "tpe" ? tpeSampler(space, seed, { direction }) : randomSampler(space, seed);
}
