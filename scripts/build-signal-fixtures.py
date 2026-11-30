"""Builds __tests__/fixtures/signal/reference.json: the outputs of NumPy / SciPy that lib/signal must match.

Run by hand (the output is committed, so the tests need no Python):

    python scripts/build-signal-fixtures.py

Versions are written into the file. Inputs are deterministic, and the file carries them, so the tests do not
need to reproduce any random numbers.
"""
import json
import pathlib
import sys

import numpy as np
import scipy
from scipy import signal, stats, ndimage

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "__tests__" / "fixtures" / "signal" / "reference.json"

rng = np.random.RandomState(12345)
FS = 100.0
n = 400
t = np.arange(n) / FS
# Two tones (3 Hz and 17 Hz), a slow drift, 50 Hz-ish hum aliased down by the 100 Hz rate is avoided: use 40 Hz instead.
x = 1.5 * np.sin(2 * np.pi * 3 * t) + 0.7 * np.sin(2 * np.pi * 17 * t + 0.4) + 0.3 * np.sin(2 * np.pi * 40 * t) + 0.02 * t + 0.1 * rng.randn(n)
x = np.round(x, 9)


def lst(a):
    return np.asarray(a, dtype=float).tolist()


def cplx(a):
    a = np.asarray(a)
    return {"re": lst(a.real), "im": lst(a.imag)}


out = {
    "versions": {"numpy": np.__version__, "scipy": scipy.__version__, "python": sys.version.split()[0]},
    "fs": FS,
    "x": lst(x),
}

# ── FFT: a power of two, a non power of two, an odd prime ─────────────────────────────────────────────
fft = {}
for m in (64, 100, 97, 7):
    seg = x[:m]
    fft[str(m)] = {"input": lst(seg), "rfft": cplx(np.fft.rfft(seg)), "fft": cplx(np.fft.fft(seg))}
cx = rng.randn(12) + 1j * rng.randn(12)
fft["complex12"] = {"input": cplx(cx), "fft": cplx(np.fft.fft(cx)), "ifft": cplx(np.fft.ifft(cx))}
out["fft"] = fft

# ── Windows ───────────────────────────────────────────────────────────────────────────────────────────
out["windows"] = {
    name: {"periodic": lst(signal.get_window(name, 16, fftbins=True)), "symmetric": lst(signal.get_window(name, 16, fftbins=False))}
    for name in ("hann", "hamming", "blackman")
}

# ── Butterworth: filtered output, zero-phase output and magnitude response ───────────────────────────
iir = []
freqs = np.linspace(0, FS / 2, 26)
for btype, wn, order in (
    ("lowpass", 10.0, 2),
    ("lowpass", 10.0, 3),
    ("lowpass", 25.0, 4),
    ("highpass", 5.0, 2),
    ("highpass", 5.0, 5),
    ("bandpass", [8.0, 25.0], 2),
    ("bandpass", [8.0, 25.0], 3),
    ("bandstop", [35.0, 45.0], 2),
    ("bandstop", [35.0, 45.0], 3),
):
    sos = signal.butter(order, wn, btype=btype, fs=FS, output="sos")
    w, h = signal.sosfreqz(sos, worN=freqs, fs=FS)
    iir.append({
        "btype": btype, "wn": wn if isinstance(wn, list) else [wn], "order": order,
        "sosfilt": lst(signal.sosfilt(sos, x)),
        "sosfiltfilt": lst(signal.sosfiltfilt(sos, x)),
        "freqs": lst(freqs), "magnitude": lst(np.abs(h)),
        "sections": int(sos.shape[0]),
    })
out["iir"] = iir

b, a = signal.iirnotch(40.0, 30.0, fs=FS)
out["notch"] = {"f0": 40.0, "q": 30.0, "b": lst(b), "a": lst(a), "filtfilt": lst(signal.filtfilt(b, a, x))}

# ── Smoothing ─────────────────────────────────────────────────────────────────────────────────────────
out["smooth"] = {
    "savgol_interp_11_3": lst(signal.savgol_filter(x, 11, 3)),
    "savgol_interp_21_2": lst(signal.savgol_filter(x, 21, 2)),
    "savgol_nearest_11_3": lst(signal.savgol_filter(x, 11, 3, mode="nearest")),
    "savgol_coeffs_7_2": lst(signal.savgol_coeffs(7, 2)),
    "median_nearest_5": lst(ndimage.median_filter(x, size=5, mode="nearest")),
    "median_nearest_9": lst(ndimage.median_filter(x, size=9, mode="nearest")),
}

# ── Spectra ───────────────────────────────────────────────────────────────────────────────────────────
f, p = signal.welch(x, fs=FS, nperseg=64)
out["welch_64"] = {"f": lst(f), "p": lst(p)}
f, p = signal.welch(x, fs=FS, nperseg=100, noverlap=25, window="hamming", detrend="linear")
out["welch_100_hamming_linear"] = {"f": lst(f), "p": lst(p)}
f, p = signal.welch(x, fs=FS, nperseg=64, scaling="spectrum")
out["welch_64_spectrum"] = {"f": lst(f), "p": lst(p)}
f, tt, sxx = signal.spectrogram(x, fs=FS, window="hann", nperseg=64, noverlap=48, detrend=False, scaling="density", mode="psd")
out["spectrogram"] = {"f": lst(f), "t": lst(tt), "sxx": [lst(r) for r in sxx]}
f, p = signal.periodogram(x, fs=FS, window="hann", detrend="constant")
out["periodogram_hann"] = {"f": lst(f), "p": lst(p)}

# ── Peaks: a plateau, ties, and the four filters ──────────────────────────────────────────────────────
y = np.round(np.sin(2 * np.pi * 2 * t) + 0.5 * np.sin(2 * np.pi * 9 * t) + 0.05 * rng.randn(n), 9)
y[100:104] = y[100:104].max() + 0.5  # a flat-topped peak
peaks = []
for kwargs in ({}, {"height": 0.5}, {"distance": 20}, {"prominence": 0.6}, {"height": 0.2, "distance": 10, "prominence": 0.3}):
    pk, props = signal.find_peaks(y, **kwargs)
    entry = {"kwargs": kwargs, "peaks": pk.tolist()}
    if "prominence" in kwargs or "height" in kwargs:
        prom = signal.peak_prominences(y, pk)
        wid = signal.peak_widths(y, pk, rel_height=0.5, prominence_data=prom)
        entry["prominences"] = lst(prom[0])
        entry["left_bases"] = prom[1].tolist()
        entry["right_bases"] = prom[2].tolist()
        entry["widths"] = lst(wid[0])
        entry["left_ips"] = lst(wid[2])
        entry["right_ips"] = lst(wid[3])
    peaks.append(entry)
out["peaks"] = {"signal": lst(y), "cases": peaks, "width_cases": {"min_width": {"kwargs": {"width": 6}, "peaks": signal.find_peaks(y, width=6)[0].tolist()}}}

# ── Envelope, detrend, resampling ─────────────────────────────────────────────────────────────────────
out["hilbert"] = {"input": lst(x[:100]), "envelope": lst(np.abs(signal.hilbert(x[:100]))), "input_odd": lst(x[:99]), "envelope_odd": lst(np.abs(signal.hilbert(x[:99])))}
out["detrend"] = {"linear": lst(signal.detrend(x, type="linear")), "constant": lst(signal.detrend(x, type="constant"))}
out["resample_poly"] = {
    "up3_down2": lst(signal.resample_poly(x[:120], 3, 2)),
    "up1_down4": lst(signal.resample_poly(x[:120], 1, 4)),
    "up2_down5": lst(signal.resample_poly(x[:121], 2, 5)),
}
tt = np.sort(rng.uniform(0, 3.99, 60))
vv = np.sin(2 * np.pi * tt)
grid = np.arange(0, 4, 0.05)
out["interp"] = {"t": lst(tt), "v": lst(vv), "grid": lst(grid), "linear": lst(np.interp(grid, tt, vv))}

# ── Window statistics ─────────────────────────────────────────────────────────────────────────────────
w = x[50:150]
out["stats"] = {
    "window": lst(w),
    "mean": float(np.mean(w)), "std": float(np.std(w)), "min": float(w.min()), "max": float(w.max()),
    "rms": float(np.sqrt(np.mean(w ** 2))), "median": float(np.median(w)),
    "iqr": float(np.percentile(w, 75) - np.percentile(w, 25)),
    "skew": float(stats.skew(w)), "kurtosis": float(stats.kurtosis(w)),
    "zero_crossings": int(np.sum(np.signbit(w[1:] - w.mean()) != np.signbit(w[:-1] - w.mean()))),
    "mean_abs_change": float(np.mean(np.abs(np.diff(w)))),
    "slope": float(np.polyfit(np.arange(len(w)), w, 1)[0]),
    "p_5": float(np.percentile(w, 5)), "p_95": float(np.percentile(w, 95)),
}

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
print(f"wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size / 1024:.0f} KB)")
