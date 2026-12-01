// lib/signal against NumPy / SciPy: every number here was produced by scripts/build-signal-fixtures.py and committed, so the
// tests need no Python. A failure means DLWAY's result no longer agrees with the Python a student would write in class.
import { describe, it, expect } from "vitest";
import ref from "../fixtures/signal/reference.json";
import {
  fft, ifft, rfft, windowOf, butterworth, notch, sosfilt, sosfiltfilt, sosMagnitude, isStable,
  savitzkyGolay, savitzkyGolayCoefficients, medianFilter, welch, periodogram, spectrogram, findPeaks,
  hilbertEnvelope, resamplePoly, detrend, interpolateLinear, windowFeatures, percentileSorted,
  type Sos, type FilterKind,
} from "../../lib/signal";

const FS = ref.fs;
const x = ref.x;

/** Largest difference between two arrays, relative to the largest value in the reference (so a scale never hides an error). */
function maxError(actual: ArrayLike<number>, expected: ArrayLike<number>): number {
  expect(actual.length).toBe(expected.length);
  let scale = 0;
  for (let i = 0; i < expected.length; i++) scale = Math.max(scale, Math.abs(expected[i]));
  scale = scale || 1;
  let worst = 0;
  for (let i = 0; i < expected.length; i++) worst = Math.max(worst, Math.abs(actual[i] - expected[i]) / scale);
  return worst;
}

describe("FFT", () => {
  for (const key of ["64", "100", "97", "7"] as const) {
    it(`matches numpy.fft for a signal of ${key} samples`, () => {
      const entry = ref.fft[key];
      const full = fft(entry.input);
      expect(maxError(full.re, entry.fft.re)).toBeLessThan(1e-12);
      expect(maxError(full.im, entry.fft.im)).toBeLessThan(1e-12);
      const half = rfft(entry.input);
      expect(maxError(half.re, entry.rfft.re)).toBeLessThan(1e-12);
      expect(maxError(half.im, entry.rfft.im)).toBeLessThan(1e-12);
    });
  }

  it("transforms a complex signal and inverts it", () => {
    const entry = ref.fft.complex12;
    const forward = fft(entry.input.re, entry.input.im);
    expect(maxError(forward.re, entry.fft.re)).toBeLessThan(1e-12);
    expect(maxError(forward.im, entry.fft.im)).toBeLessThan(1e-12);
    // The reference "ifft" is numpy.fft.ifft of the input itself, and the transform of a transform comes back to the start.
    const inverse = ifft(entry.input.re, entry.input.im);
    expect(maxError(inverse.re, entry.ifft.re)).toBeLessThan(1e-12);
    expect(maxError(inverse.im, entry.ifft.im)).toBeLessThan(1e-12);
    const back = ifft(forward.re, forward.im);
    expect(maxError(back.re, entry.input.re)).toBeLessThan(1e-12);
    expect(maxError(back.im, entry.input.im)).toBeLessThan(1e-12);
  });

  it("handles one and two samples", () => {
    expect(Array.from(fft([3]).re)).toEqual([3]);
    const two = fft([1, 2]);
    expect(Array.from(two.re)).toEqual([3, -1]);
  });
});

describe("windows", () => {
  for (const name of ["hann", "hamming", "blackman"] as const) {
    it(`${name}, periodic and symmetric`, () => {
      expect(maxError(windowOf(name, 16), ref.windows[name].periodic)).toBeLessThan(1e-14);
      expect(maxError(windowOf(name, 16, true), ref.windows[name].symmetric)).toBeLessThan(1e-14);
    });
  }
});

describe("Butterworth filters", () => {
  for (const c of ref.iir) {
    const label = `${c.btype} ${c.wn.join("–")} Hz, order ${c.order}`;
    const sos = butterworth({ kind: c.btype as FilterKind, order: c.order, cutoffHz: c.wn.length === 2 ? [c.wn[0], c.wn[1]] : c.wn[0], sampleRate: FS });

    it(`${label}: one section per two poles`, () => {
      expect(sos.length).toBe(c.sections);
      expect(isStable(sos)).toBe(true);
    });
    it(`${label}: magnitude response matches sosfreqz`, () => {
      expect(maxError(sosMagnitude(sos, c.freqs, FS), c.magnitude)).toBeLessThan(1e-9);
    });
    it(`${label}: sosfilt matches`, () => {
      expect(maxError(sosfilt(sos, x).y, c.sosfilt)).toBeLessThan(1e-8);
    });
    it(`${label}: sosfiltfilt matches`, () => {
      expect(maxError(sosfiltfilt(sos, x), c.sosfiltfilt)).toBeLessThan(1e-8);
    });
  }

  it("refuses designs that cannot work, in plain words", () => {
    expect(() => butterworth({ kind: "lowpass", order: 2, cutoffHz: 60, sampleRate: 100 })).toThrow(/below 50 Hz/);
    expect(() => butterworth({ kind: "bandpass", order: 2, cutoffHz: [20, 10], sampleRate: 100 })).toThrow(/lower cutoff/);
    expect(() => butterworth({ kind: "lowpass", order: 0, cutoffHz: 10, sampleRate: 100 })).toThrow(/order/);
  });

  it("a signal too short for zero-phase filtering says how much it needs", () => {
    const sos = butterworth({ kind: "lowpass", order: 4, cutoffHz: 10, sampleRate: FS });
    expect(() => sosfiltfilt(sos, [1, 2, 3])).toThrow(/more than \d+ samples/);
  });
});

describe("notch filter", () => {
  it("matches scipy.signal.iirnotch", () => {
    const sos = notch(ref.notch.f0, ref.notch.q, FS);
    const [b0, b1, b2, , a1, a2] = sos[0] as Sos;
    expect(maxError([b0, b1, b2], ref.notch.b)).toBeLessThan(1e-12);
    expect(maxError([1, a1, a2], ref.notch.a)).toBeLessThan(1e-12);
  });
  it("removes a tone at its own frequency and leaves a distant one", () => {
    const sos = notch(50, 30, 1000);
    const n = 2000;
    const tone = (f: number) => Float64Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * f * i) / 1000));
    const rms = (v: Float64Array) => Math.sqrt(v.slice(500).reduce((s, a) => s + a * a, 0) / (n - 500));
    expect(rms(sosfilt(sos, tone(50)).y)).toBeLessThan(0.02);
    expect(rms(sosfilt(sos, tone(5)).y)).toBeGreaterThan(0.69);
  });
});

describe("smoothing", () => {
  it("Savitzky–Golay coefficients and both edge modes match SciPy", () => {
    expect(maxError(savitzkyGolayCoefficients(7, 2), ref.smooth.savgol_coeffs_7_2)).toBeLessThan(1e-12);
    expect(maxError(savitzkyGolay(x, 11, 3, "interp"), ref.smooth.savgol_interp_11_3)).toBeLessThan(1e-9);
    expect(maxError(savitzkyGolay(x, 21, 2, "interp"), ref.smooth.savgol_interp_21_2)).toBeLessThan(1e-9);
    expect(maxError(savitzkyGolay(x, 11, 3, "nearest"), ref.smooth.savgol_nearest_11_3)).toBeLessThan(1e-9);
  });
  it("median filter matches scipy.ndimage with edges repeated", () => {
    expect(maxError(medianFilter(x, 5), ref.smooth.median_nearest_5)).toBe(0);
    expect(maxError(medianFilter(x, 9), ref.smooth.median_nearest_9)).toBe(0);
  });
});

describe("spectra", () => {
  it("welch: default hann window, constant detrend, density", () => {
    const r = welch(x, FS, { segmentLength: 64 });
    expect(maxError(r.frequencies, ref.welch_64.f)).toBeLessThan(1e-12);
    expect(maxError(r.power, ref.welch_64.p)).toBeLessThan(1e-9);
  });
  it("welch: hamming window, linear detrend, uneven overlap", () => {
    const r = welch(x, FS, { segmentLength: 100, overlap: 25, window: "hamming", detrend: "linear" });
    expect(maxError(r.power, ref.welch_100_hamming_linear.p)).toBeLessThan(1e-9);
  });
  it("welch: spectrum scaling", () => {
    expect(maxError(welch(x, FS, { segmentLength: 64, scaling: "spectrum" }).power, ref.welch_64_spectrum.p)).toBeLessThan(1e-9);
  });
  it("periodogram", () => {
    const r = periodogram(x, FS, { window: "hann", detrend: "constant" });
    expect(maxError(r.power, ref.periodogram_hann.p)).toBeLessThan(1e-9);
  });
  it("spectrogram frames and times", () => {
    const r = spectrogram(x, FS, { segmentLength: 64, overlap: 48, window: "hann", detrend: "none" });
    expect(maxError(r.times, ref.spectrogram.t)).toBeLessThan(1e-12);
    expect(r.frames.length).toBe(ref.spectrogram.t.length);
    // The reference is frequency × time.
    const transposed = ref.spectrogram.f.map((_, k) => r.frames.map((frame) => frame[k]));
    for (let k = 0; k < transposed.length; k++) expect(maxError(transposed[k], ref.spectrogram.sxx[k])).toBeLessThan(1e-9);
  });
  it("finds a tone at the right frequency", () => {
    const tone = Float64Array.from({ length: 500 }, (_, i) => Math.sin((2 * Math.PI * 12.5 * i) / 100));
    const r = welch(tone, 100, { segmentLength: 200 });
    let best = 0;
    for (let k = 1; k < r.power.length; k++) if (r.power[k] > r.power[best]) best = k;
    expect(r.frequencies[best]).toBeCloseTo(12.5, 1);
  });
});

describe("peaks", () => {
  const y = ref.peaks.signal;
  for (const c of ref.peaks.cases) {
    it(`find_peaks(${JSON.stringify(c.kwargs)})`, () => {
      const found = findPeaks(y, c.kwargs as { height?: number; distance?: number; prominence?: number });
      expect(found.map((p) => p.index)).toEqual(c.peaks);
      if ("prominences" in c) {
        expect(maxError(found.map((p) => p.prominence), c.prominences!)).toBeLessThan(1e-12);
        expect(found.map((p) => p.leftBase)).toEqual(c.left_bases);
        expect(found.map((p) => p.rightBase)).toEqual(c.right_bases);
        expect(maxError(found.map((p) => p.width), c.widths!)).toBeLessThan(1e-9);
        expect(maxError(found.map((p) => p.leftIp), c.left_ips!)).toBeLessThan(1e-9);
        expect(maxError(found.map((p) => p.rightIp), c.right_ips!)).toBeLessThan(1e-9);
      }
    });
  }
  it("a minimum width", () => {
    expect(findPeaks(y, { width: 6 }).map((p) => p.index)).toEqual(ref.peaks.width_cases.min_width.peaks);
  });
  it("a flat top is one peak, at its middle", () => {
    expect(findPeaks([0, 1, 2, 2, 2, 1, 0]).map((p) => p.index)).toEqual([3]);
  });
});

describe("envelope, trend and resampling", () => {
  it("Hilbert envelope, even and odd lengths", () => {
    expect(maxError(hilbertEnvelope(ref.hilbert.input), ref.hilbert.envelope)).toBeLessThan(1e-9);
    expect(maxError(hilbertEnvelope(ref.hilbert.input_odd), ref.hilbert.envelope_odd)).toBeLessThan(1e-9);
  });
  it("detrend", () => {
    expect(maxError(detrend(x, "linear"), ref.detrend.linear)).toBeLessThan(1e-9);
    expect(maxError(detrend(x, "constant"), ref.detrend.constant)).toBeLessThan(1e-12);
  });
  it("resample_poly by 3/2, 1/4 and 2/5", () => {
    expect(maxError(resamplePoly(x.slice(0, 120), 3, 2), ref.resample_poly.up3_down2)).toBeLessThan(1e-9);
    expect(maxError(resamplePoly(x.slice(0, 120), 1, 4), ref.resample_poly.up1_down4)).toBeLessThan(1e-9);
    expect(maxError(resamplePoly(x.slice(0, 121), 2, 5), ref.resample_poly.up2_down5)).toBeLessThan(1e-9);
  });
  it("interpolates onto a regular grid like numpy.interp", () => {
    expect(maxError(interpolateLinear(ref.interp.t, ref.interp.v, ref.interp.grid), ref.interp.linear)).toBeLessThan(1e-12);
  });
});

describe("window features", () => {
  const w = ref.stats.window;
  it("match NumPy and SciPy", () => {
    const f = windowFeatures(w, ["mean", "std", "min", "max", "rms", "median", "iqr", "skew", "kurtosis", "zero_crossings", "mean_abs_change", "slope"], { sampleRateHz: FS });
    expect(f.mean).toBeCloseTo(ref.stats.mean, 12);
    expect(f.std).toBeCloseTo(ref.stats.std, 12);
    expect(f.min).toBe(ref.stats.min);
    expect(f.max).toBe(ref.stats.max);
    expect(f.rms).toBeCloseTo(ref.stats.rms, 12);
    expect(f.median).toBeCloseTo(ref.stats.median, 12);
    expect(f.iqr).toBeCloseTo(ref.stats.iqr, 12);
    expect(f.skew).toBeCloseTo(ref.stats.skew, 10);
    expect(f.kurtosis).toBeCloseTo(ref.stats.kurtosis, 10);
    expect(f.zero_crossings).toBe(ref.stats.zero_crossings);
    expect(f.mean_abs_change).toBeCloseTo(ref.stats.mean_abs_change, 12);
    expect(f.slope).toBeCloseTo(ref.stats.slope, 10);
  });
  it("percentiles interpolate linearly", () => {
    const sorted = Float64Array.from(w).sort();
    expect(percentileSorted(sorted, 5)).toBeCloseTo(ref.stats.p_5, 12);
    expect(percentileSorted(sorted, 95)).toBeCloseTo(ref.stats.p_95, 12);
  });
  it("read the dominant frequency of a clean tone", () => {
    const tone = Float64Array.from({ length: 200 }, (_, i) => 2 * Math.sin((2 * Math.PI * 7 * i) / 100));
    const f = windowFeatures(tone, ["dominant_frequency", "spectral_centroid", "spectral_entropy"], { sampleRateHz: 100 });
    expect(f.dominant_frequency).toBeCloseTo(7, 1);
    expect(f.spectral_centroid).toBeGreaterThan(5);
    expect(f.spectral_centroid).toBeLessThan(9);
    expect(f.spectral_entropy).toBeLessThan(0.5);
  });
  it("band power names its columns and finds the energy", () => {
    const tone = Float64Array.from({ length: 200 }, (_, i) => Math.sin((2 * Math.PI * 7 * i) / 100));
    const f = windowFeatures(tone, [], { sampleRateHz: 100, bands: [[5, 9], [20, 30]] });
    expect(f["power_5_9"]).toBeGreaterThan(50 * f["power_20_30"]);
  });
  it("a window with no spread does not produce NaN skewness", () => {
    expect(windowFeatures([2, 2, 2, 2], ["skew", "kurtosis", "std"], { sampleRateHz: 10 })).toEqual({ skew: 0, kurtosis: 0, std: 0 });
  });
});
