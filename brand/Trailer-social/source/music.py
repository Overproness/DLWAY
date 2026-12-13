"""Soundtrack for the DLWAY trailer, synthesised from scratch.

120 BPM in A minor. The arrangement (intro pulse, drop at 8 s, groove, montage
build, second drop at 36 s, final hit at 40 s, end bed to 47 s) is fixed here; every sound
effect comes from cues.json, which render.mjs exports from the page, so hits
land on the exact frames the picture uses.

    python music.py ../build/cues.json ../build/music.wav
"""
import json
import sys
import wave

import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt, sosfilt_zi

SR = 48000
BEAT = 0.5
rng = np.random.default_rng(7)

cues_path = sys.argv[1] if len(sys.argv) > 1 else "../build/cues.json"
out_path = sys.argv[2] if len(sys.argv) > 2 else "../build/music.wav"
meta = json.load(open(cues_path))
DUR = float(meta["duration"])
CUES = meta["cues"]
N = int((DUR + 0.5) * SR)

# three stereo buses: dry, ducked (sidechained to the kick), reverb send
dry = np.zeros((N, 2))
duck = np.zeros((N, 2))
send = np.zeros((N, 2))


def add(sig, t, gain=1.0, pan=0.0, bus="dry", verb=0.0):
    """Mix a mono or stereo signal in at time t (seconds)."""
    i = int(round(t * SR))
    if i >= N:
        return
    if i < 0:
        sig = sig[-i:]
        i = 0
    sig = sig[: N - i]
    if sig.ndim == 1:
        a = np.pi / 4 * (pan + 1)
        st = np.stack([sig * np.cos(a), sig * np.sin(a)], axis=1) * np.sqrt(2)
    else:
        st = sig
    target = dry if bus == "dry" else duck
    target[i:i + len(st)] += st * gain
    if verb:
        send[i:i + len(st)] += st * gain * verb


# ---- building blocks --------------------------------------------------------
def T(dur):
    return np.arange(int(dur * SR)) / SR


def mtof(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def filt(x, fc, btype="lowpass", order=2):
    if btype == "bandpass":
        lo, hi = fc
        sos = butter(order, [max(20, lo), min(SR / 2 - 100, hi)], "bandpass", fs=SR, output="sos")
    else:
        sos = butter(order, min(max(fc, 20), SR / 2 - 100), btype, fs=SR, output="sos")
    return sosfilt(sos, x, axis=0)


def sweep(x, fc_at, btype="lowpass", bw=0.6, block=256):
    """Time-varying filter; fc_at(t) gives the cutoff (or centre) at t."""
    y = np.zeros_like(x)
    zi = None
    for s in range(0, len(x), block):
        fc = float(fc_at(s / SR))
        if btype == "bandpass":
            sos = butter(1, [max(30, fc / (1 + bw)), min(SR / 2 - 200, fc * (1 + bw))], "bandpass", fs=SR, output="sos")
        else:
            sos = butter(2, min(max(fc, 30), SR / 2 - 200), btype, fs=SR, output="sos")
        if zi is None:
            zi = sosfilt_zi(sos) * 0
        y[s:s + block], zi = sosfilt(sos, x[s:s + block], zi=zi)
    return y


def saw(freq, dur, phase=0.0):
    """Band-limited (polyBLEP) sawtooth; freq may be a scalar or an array."""
    n = int(dur * SR)
    f = np.broadcast_to(np.asarray(freq, float), (n,)).copy()
    dt = f / SR
    ph = (phase + np.cumsum(dt)) % 1.0
    s = 2 * ph - 1
    m = ph < dt
    x = ph[m] / dt[m]
    s[m] -= x + x - x * x - 1
    m = ph > 1 - dt
    x = (ph[m] - 1) / dt[m]
    s[m] -= x * x + x + x + 1
    return s


def sine(freq, dur, phase=0.0):
    n = int(dur * SR)
    f = np.broadcast_to(np.asarray(freq, float), (n,))
    return np.sin(2 * np.pi * np.cumsum(f) / SR + phase)


def env(dur, a=0.005, d=0.1, s=0.0, r=0.05, hold=None):
    """ADSR; hold is how long the key is down (defaults to dur - r)."""
    t = T(dur)
    hold = dur - r if hold is None else hold
    e = np.interp(t, [0, a, a + d, max(a + d, hold), max(a + d, hold) + r], [0, 1, s, s, 0])
    return e


def expdec(dur, rate):
    return np.exp(-T(dur) * rate)


def noise(dur):
    return rng.standard_normal(int(dur * SR))


# ---- drums ----------------------------------------------------------------
def kick(dur=0.5, f0=160, f1=46, decay=8.5):
    t = T(dur)
    f = f1 + (f0 - f1) * np.exp(-t * 30)
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * decay)
    click = filt(noise(dur), 3000, "highpass") * np.exp(-t * 300) * 0.35
    return np.tanh((body + click) * 1.6)


def clap(dur=0.35):
    t = T(dur)
    n = filt(noise(dur), (900, 2600), "bandpass")
    e = np.zeros_like(t)
    for k, o in enumerate([0, 0.011, 0.022]):
        e += (t >= o) * np.exp(-(t - o).clip(0) * 180) * (0.8 if k < 2 else 1.0)
    e += (t >= 0.03) * np.exp(-(t - 0.03).clip(0) * 14) * 0.5
    return n * e * 0.9


def snare(dur=0.25, tone=185):
    t = T(dur)
    n = filt(noise(dur), (1200, 7000), "bandpass") * np.exp(-t * 22)
    b = np.sin(2 * np.pi * tone * t) * np.exp(-t * 30) * 0.6
    return (n + b) * 0.8


def hat(dur=0.05, open_=False):
    t = T(dur)
    n = filt(noise(dur), 7500, "highpass")
    return n * np.exp(-t * (9 if open_ else 70))


def crash(dur=2.2):
    t = T(dur)
    metal = sum(np.sign(np.sin(2 * np.pi * f * t)) for f in [3150, 4230, 5370, 6810, 8130])
    n = filt(noise(dur) + metal * 0.15, 4500, "highpass")
    return n * np.exp(-t * 2.2) * 0.6


def tom(dur=0.4, f0=140, f1=60):
    t = T(dur)
    f = f1 + (f0 - f1) * np.exp(-t * 18)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 9)


# ---- tonal parts --------------------------------------------------------------
def supersaw(notes, dur, cutoff=2400, detune=(-0.18, -0.08, 0.0, 0.08, 0.18), a=0.02, r=0.3, hold=None):
    """Stereo detuned-saw chord."""
    n = int(dur * SR)
    out = np.zeros((n, 2))
    for m in notes:
        for k, d in enumerate(detune):
            v = saw(mtof(m + d), dur, rng.random())
            side = (k / (len(detune) - 1)) * 2 - 1
            out[:, 0] += v * (1 - side) / 2
            out[:, 1] += v * (1 + side) / 2
    out /= len(notes) * len(detune) / 2.2
    out = filt(out, cutoff)
    return out * env(dur, a=a, d=0.2, s=0.85, r=r, hold=hold)[:, None]


def pluck(m, dur=0.22, bright=4600, decay=14):
    t = T(dur)
    x = saw(mtof(m), dur) * 0.6 + saw(mtof(m + 12.05), dur) * 0.25
    x = sweep(x, lambda tt: 300 + bright * np.exp(-tt * 18), block=128)
    return x * np.exp(-t * decay)


def bass_note(m, dur):
    t = T(dur)
    x = saw(mtof(m), dur) * 0.7 + np.sin(2 * np.pi * mtof(m) * t) * 0.3
    x = sweep(x, lambda tt: 260 + 1500 * np.exp(-tt * 20), block=128)
    return np.tanh(x * 1.4) * env(dur, a=0.003, d=0.06, s=0.7, r=0.02)


# ---- effects ----------------------------------------------------------------
def whoosh(dur=0.55, up=True):
    n = noise(dur)
    lo, hi = (500, 5000) if up else (4000, 600)
    x = sweep(n, lambda tt: lo * (hi / lo) ** min(1, tt / dur), "bandpass", bw=0.8)
    e = np.sin(np.pi * np.clip(T(dur) / dur, 0, 1)) ** 2
    x *= e
    pan = np.linspace(-0.8, 0.8, len(x))
    a = np.pi / 4 * (pan + 1)
    return np.stack([x * np.cos(a), x * np.sin(a)], axis=1) * 1.6


def riser(dur, top=9000):
    n = noise(dur)
    x = sweep(n, lambda tt: 300 * (top / 300) ** (tt / dur), "bandpass", bw=0.5, block=512)
    t = T(dur)
    tone = saw(220 * 4 ** (t / dur), dur) * 0.12
    tone = filt(tone, 3000)
    return (x * 1.2 + tone) * (t / dur) ** 2


def impact(size=1.0):
    dur = 2.4
    t = T(dur)
    f = 30 + 70 * np.exp(-t * 6)
    sub = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 2.2)
    thud = filt(noise(dur), 500) * np.exp(-t * 14) * 2.5
    body = np.tanh((sub * 1.3 + thud) * 1.5)
    st = np.stack([body, body], axis=1)
    cr = crash(dur)
    st[:, 0] += cr * 0.55
    st[:, 1] += filt(noise(dur), 4500, "highpass") * np.exp(-t * 2.4) * 0.35
    return st * size


def bell(freq=1320, dur=1.4):
    t = T(dur)
    x = sum(a * np.sin(2 * np.pi * freq * r * t) * np.exp(-t * d) for r, a, d in [(1, 1, 3), (2.76, 0.5, 5), (5.4, 0.25, 8), (8.93, 0.1, 12)])
    return x * 0.5


def click(bright=1.0):
    t = T(0.03)
    x = np.sin(2 * np.pi * 2400 * t) * np.exp(-t * 400) + filt(noise(0.03), 3000, "highpass") * np.exp(-t * 600) * 0.6
    x += np.sin(2 * np.pi * 900 * t) * np.exp(-t * 250) * 0.6
    return x * bright


def keytap():
    t = T(0.04)
    f = 1800 + rng.random() * 1400
    return filt(noise(0.04), (f * 0.6, f * 1.6), "bandpass") * np.exp(-t * 160) * 1.4


def blip(f0=900, f1=1500, dur=0.09):
    t = T(dur)
    f = f0 + (f1 - f0) * (t / dur)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 30)


def pop(soft=False):
    t = T(0.08)
    f = 520 + 600 * np.exp(-t * 60)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 45)
    return x * (0.5 if soft else 1.0)


# ---- arrangement ---------------------------------------------------------------
CHORDS = {
    "Am": ([57, 60, 64, 71], 33),
    "F": ([53, 57, 60, 64], 29),
    "C": ([55, 60, 64, 67], 36),
    "G": ([55, 59, 62, 67], 31),
}


def chord_at(t):
    if t < 8:
        return "Am"
    if t < 10:
        return "Am"
    if t < 11:
        return "F"
    if t < 12:
        return "G"
    if t < 36:
        return ["Am", "F", "C", "G"][int((t - 12) // 2) % 4]
    if t < 40:
        return ["Am", "F"][int((t - 36) // 2) % 2]
    return "Am"


kicks = []


def kick_at(t, gain=0.75):
    kicks.append(t)
    add(kick(), t, gain)


# 1) intro pulse, 0 – 6: 16th-note bass under a dark pad, kick from bar 1
for i in range(int(6.0 / 0.125)):
    t = i * 0.125
    cut = 250 + 900 * (t / 6.0)
    x = saw(mtof(33), 0.11) * 0.6 + saw(mtof(45), 0.11) * 0.25
    x = filt(x, cut) * env(0.11, a=0.002, d=0.08, s=0.2, r=0.02)
    add(x, t, 0.4 * (0.6 + 0.4 * (i % 4 == 0)), pan=0.0)
pad = supersaw([45, 52, 57, 60, 64], 7.8, cutoff=1400, a=1.5, r=0.4)
add(pad, 0.0, 1.2, verb=0.4)
for b in range(2, 12):
    kick_at(b * BEAT, 0.34)
for i in range(int(6.0 / 0.25)):
    add(hat(), i * 0.25 + 0.125, 0.12 + 0.08 * (i / 24), pan=0.3)

# 2) glitch 5 – 6 and build 6 – 7.8, then silence before the drop
for i in range(8):
    t = 5.0 + i * 0.125
    m = [69, 72, 64, 75, 60, 67, 71, 62][i]
    sq = np.sign(sine(mtof(m + 12), 0.09)) * expdec(0.09, 25)
    add(np.round(sq * 4) / 4, t, 0.12, pan=(-1) ** i * 0.6)
for i, t in enumerate(np.concatenate([np.arange(6.0, 7.0, 0.25), np.arange(7.0, 7.5, 0.125), np.arange(7.5, 7.75, 0.0625)])):
    add(snare(), t, 0.15 + 0.3 * (t - 6.0) / 1.75, pan=0.1, verb=0.15)
for b in range(12, 15):
    kick_at(b * BEAT, 0.45)
kick_at(7.25, 0.45)
kick_at(7.5, 0.5)

# 3) logo, 8 – 12: wide chord, half-time pulse, typing bed
add(supersaw(CHORDS["Am"][0] + [45, 69], 2.2, cutoff=3600, a=0.005, r=0.8), 8.0, 0.85, verb=0.6)
add(supersaw(CHORDS["F"][0] + [41], 1.1, cutoff=2600, a=0.05, r=0.3), 10.0, 0.9, verb=0.5)
add(supersaw(CHORDS["G"][0] + [43], 1.0, cutoff=2600, a=0.05, r=0.2), 11.0, 0.9, verb=0.5)
add(sine(mtof(33), 3.0) * env(3.0, a=0.01, d=0.3, s=0.6, r=0.5), 8.0, 0.35)
for t in [9.0, 10.0, 10.5, 11.0, 11.5]:
    kick_at(t, 0.5)
for i in range(16):
    t = 9.0 + i * 0.125
    add(pluck([81, 84, 88, 93][i % 4], 0.18, bright=2400), t, 0.16, pan=(-1) ** i * 0.5, verb=0.5)
for i in range(16):
    add(hat(), 11.0 + i * 0.0625, 0.05 + 0.08 * i / 16, pan=0.3)

# 4) main groove, 12 – 34 (and the second drop, 36 – 40)
def groove(start, end, energy=1.0, open_from=None):
    t = start
    while t < end - 1e-6:
        beat = int(round((t - 12) / BEAT))
        kick_at(t)
        if beat % 2 == 1:
            add(clap(), t, 0.7 * energy, pan=0.0, verb=0.18)
        for k in range(4):
            add(hat(), t + k * 0.125, (0.1 if k % 2 == 0 else 0.2) * energy, pan=0.25)
        if open_from is not None and t >= open_from:
            add(hat(0.25, True), t + 0.25, 0.14 * energy, pan=-0.25)
        root = CHORDS[chord_at(t)][1]
        for k in (1, 2, 3):
            add(bass_note(root if k != 2 else root + 12, 0.11), t + k * 0.125, 0.36 * energy, bus="duck")
        t += BEAT


def pads(start, end, cutoff):
    t = start
    while t < end - 1e-6:
        notes, _ = CHORDS[chord_at(t)]
        d = min(2.0, end - t)
        add(supersaw(notes, d + 0.2, cutoff=cutoff, a=0.01, r=0.2, hold=d), t, 1.1, bus="duck", verb=0.25)
        t += 2.0


def arps(start, end, octave=0, gain=0.22):
    t = start
    i = 0
    while t < end - 1e-6:
        notes, _ = CHORDS[chord_at(t)]
        seq = notes + [n + 12 for n in notes]
        m = seq[[0, 2, 1, 3, 4, 6, 5, 7][i % 8]] + 12 + octave
        p = pluck(m, 0.2)
        add(p, t, gain, pan=0.35 * (-1) ** i, bus="duck", verb=0.3)
        add(p, t + 0.375, gain * 0.35, pan=-0.35 * (-1) ** i, bus="duck")
        t += 0.125
        i += 1


HOOK = [(0, 76), (0.5, 81), (1.0, 79), (1.25, 76), (1.75, 74), (2.0, 72), (2.5, 69), (3.0, 72), (3.25, 74), (3.5, 76)]


def hook(start, end, gain=0.3):
    t = start
    while t < end - 1e-6:
        for o, m in HOOK:
            if t + o < end:
                add(pluck(m, 0.3, bright=6500, decay=8), t + o, gain, pan=0.0, bus="duck", verb=0.35)
        t += 4.0


groove(12.0, 34.0, 1.0, open_from=16.0)
pads(12.0, 34.0, 3800)
arps(20.0, 24.3)
arps(24.3, 26.0, octave=12, gain=0.24)
arps(26.0, 34.0)
hook(28.0, 34.0, 0.28)
for t in np.arange(24.3, 26.0, 0.125):
    add(snare(0.12), t, 0.08 + 0.25 * (t - 24.3) / 1.7, pan=-0.1)

# 5) montage, 34 – 36: one hit per shot, rising roll, gap before the drop
for i in range(8):
    t = 34.0 + i * 0.25
    kick_at(t, 0.7)
    add(supersaw(CHORDS["Am"][0], 0.24, cutoff=2000 + 600 * i, a=0.003, r=0.05), t, 0.8, bus="duck")
for t in np.arange(34.0, 35.875, 0.0625):
    add(snare(0.1), t, 0.05 + 0.18 * (t - 34.0) / 1.875, pan=0.1)
add(sine(mtof(33) * np.linspace(1, 2, int(1.875 * SR)), 1.875) * 0.3, 34.0, 0.6)

# 6) second drop, 36 – 40
groove(36.0, 40.0, 0.95, open_from=36.0)
pads(36.0, 40.0, 4200)
arps(36.0, 40.0, gain=0.2)
hook(36.0, 40.0, 0.28)

# 7) final chord, 40 – 44
add(supersaw(CHORDS["Am"][0] + [45, 76], 4.0, cutoff=3400, a=0.005, r=2.0, hold=1.6), 40.0, 0.95, verb=0.7)
add(sine(mtof(33), 3.5) * env(3.5, a=0.005, d=0.4, s=0.5, r=1.5, hold=1.8), 40.0, 0.4)
kick_at(40.0, 0.8)
# social cut: the end card holds to 46 s, so a soft bed carries the last line of the voiceover
add(supersaw(CHORDS["Am"][0], 5.4, cutoff=1500, a=1.2, r=1.2, hold=3.4), 41.8, 0.75, verb=0.6)
add(sine(mtof(45), 5.2) * env(5.2, a=0.8, d=0.5, s=0.6, r=1.2, hold=3.2), 42.0, 0.22)
for i in range(8):
    add(pluck([81, 84, 88, 93][i % 4], 0.3, bright=3000, decay=10), 44.75 + i * 0.25, 0.08, pan=(-1) ** i * 0.5, verb=0.7)

# ---- sound effects from the picture's cue sheet ------------------------------
for c in CUES:
    t, ty = c["t"], c["type"]
    if ty == "pop":
        add(pop(c.get("soft")), t, 0.22, pan=rng.uniform(-0.5, 0.5), verb=0.1)
    elif ty == "error":
        add(np.sign(sine(np.linspace(620, 380, int(0.3 * SR)), 0.3)) * expdec(0.3, 9), t, 0.09, verb=0.2)
    elif ty == "slam":
        # social cut: much softer than the original, which thudded under the voice
        add(filt(tom(0.4, 140, 52), 900), t, 0.3)
        add(snare(0.2, 170), t, 0.14, verb=0.3)
        kicks.append(t)
    elif ty == "glitch":
        seg = noise(c.get("dur", 1.0))
        g = np.zeros_like(seg)
        for k in range(int(c.get("dur", 1.0) / 0.0625)):
            if rng.random() < 0.6:
                a = int(k * 0.0625 * SR)
                L = int(0.03 * SR)
                g[a:a + L] = np.round(seg[a:a + L] * 2) / 2
        add(filt(g, 6000), t, 0.07, pan=0.4)
    elif ty == "suck":
        add(crash(c.get("dur", 0.5))[::-1] * 1.3, t, 0.35)
    elif ty == "riser":
        add(riser(c.get("dur", 1.5)), t, 0.32, verb=0.2)
    elif ty == "ping":
        add(bell(1320), t, 0.18, verb=0.6)
    elif ty == "impact":
        add(impact(c.get("size", 1.0)), t, 0.55, verb=0.5)
    elif ty in ("whoosh", "swish"):
        w = whoosh(0.55 if ty == "whoosh" else 0.4)
        add(w, t - len(w) / SR * 0.55, 0.28 if ty == "whoosh" else 0.16, verb=0.2)
    elif ty == "wipe":
        w = whoosh(c.get("dur", 0.5) + 0.2)
        add(w, t, 0.3, verb=0.25)
        add(crash(1.6), t + 0.25, 0.15)
    elif ty == "zoom":
        d = c.get("dur", 0.4)
        add(riser(d + 0.1, top=12000), t, 0.3)
    elif ty in ("click", "enter"):
        add(click(1.3 if ty == "enter" else 1.0), t, 0.3, pan=0.15)
    elif ty == "type":
        add(keytap(), t, 0.11, pan=rng.uniform(-0.3, 0.3))
    elif ty == "typeburst":
        for k in np.arange(0, c.get("dur", 0.4), 0.032):
            add(keytap(), t + k, 0.08, pan=rng.uniform(-0.3, 0.3))
    elif ty == "snap":
        add(click(0.7), t, 0.35)
        add(tom(0.15, 260, 120), t, 0.35)
    elif ty == "tick":
        add(blip(1700, 2300, 0.07), t, 0.13, pan=0.2, verb=0.15)
    elif ty == "blip":
        add(blip(900, 1600, 0.12), t, 0.14, verb=0.25)
    elif ty == "success":
        add(blip(1318, 1318, 0.12), t, 0.12, verb=0.3)
        add(blip(1760, 1760, 0.2), t + 0.08, 0.12, verb=0.3)
    elif ty == "cascade":
        for k in range(8):
            add(blip(2400 - k * 150, 2300 - k * 150, 0.04), t + k * 0.035, 0.05, pan=rng.uniform(-0.6, 0.6))
    elif ty == "stream":
        for k in np.arange(0, c.get("dur", 0.7), 0.045):
            add(blip(2600, 2500, 0.03), t + k, 0.03, pan=rng.uniform(-0.5, 0.5))
    elif ty in ("swell", "shimmer"):
        for k, m in enumerate([81, 84, 88, 93, 96]):
            add(pluck(m, 0.25, bright=5000, decay=10), t + k * 0.06, 0.06, pan=(k / 2 - 1) * 0.5, verb=0.7)
    elif ty == "launch":
        add(whoosh(0.7), t, 0.35, verb=0.3)
        add(riser(0.5, top=6000), t, 0.15)
    elif ty == "start":
        tt = T(0.35)
        add(filt(saw(110 * 4 ** (tt / 0.35), 0.35), 2500) * (1 - tt / 0.35), t, 0.12)
    elif ty == "ramp":
        add(riser(c.get("dur", 1.7), top=11000), t, 0.32, verb=0.2)
    elif ty == "riser2":
        add(riser(c.get("dur", 1.0), top=7000), t, 0.18)
    elif ty == "hit":
        add(snare(0.2, 200 + 12 * c.get("i", 0)), t, 0.45, verb=0.25)
        add(filt(noise(0.15), 3000, "highpass") * expdec(0.15, 30), t, 0.2)

# ---- sidechain, reverb, master ------------------------------------------------
gain = np.ones(N)
L = int(0.32 * SR)
curve = 1 - 0.55 * np.exp(-np.arange(L) / SR / 0.075)
for k in kicks:
    i = int(round(k * SR))
    if i < N:
        seg = curve[: N - i]
        gain[i:i + len(seg)] = np.minimum(gain[i:i + len(seg)], seg)
mix = dry + duck * gain[:, None]

ir_t = T(2.6)
ir = np.stack([rng.standard_normal(len(ir_t)), rng.standard_normal(len(ir_t))], axis=1) * np.exp(-ir_t * 2.6)[:, None]
ir = filt(ir, 5500)
ir[: int(0.012 * SR)] = 0
ir /= np.sqrt((ir ** 2).sum())
wet = np.stack([fftconvolve(send[:, ch], ir[:, ch])[:N] for ch in range(2)], axis=1)
mix += filt(wet, 180, "highpass") * 0.9

mix = filt(mix, 28, "highpass")
mix += filt(mix, 3200, "highpass") * 0.7  # high shelf, about +4.5 dB of air and presence
# a breath of near-silence before each drop
for a, b in [(7.8, 8.0), (35.875, 36.0)]:
    g = np.ones(N)
    i0, i1 = int(a * SR), int(b * SR)
    g[i0:i1] = 0.08
    g[i0 - 240:i0] = np.linspace(1, 0.08, 240)
    mix *= g[:, None]
fade_t = np.arange(N) / SR
mix *= np.clip((DUR - fade_t) / 0.6, 0, 1)[:, None]
mix = np.tanh(mix * 1.15)
mix /= np.abs(mix).max() / 0.89
mix = mix[: int(DUR * SR)]
print(f"peak {np.abs(mix).max():.2f}  rms {20 * np.log10(np.sqrt((mix ** 2).mean())):.1f} dBFS")

pcm = (mix * 32767).astype("<i2")
with wave.open(out_path, "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm.tobytes())
print("wrote", out_path)
