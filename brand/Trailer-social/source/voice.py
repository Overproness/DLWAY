"""Voiceover for the DLWAY social trailer, spoken by Kokoro (a local neural voice, Apache-2.0).

Each line has the moment it starts and the moment it must be finished by, taken from when the
picture shows the same thing (see the scene() times in scenes*.js). A line that runs long is
spoken a little faster until it fits.

    ../build/tts/venv/bin/python voice.py ../build            # writes vo.wav, captions.json, captions.srt
    ../build/tts/venv/bin/python voice.py ../build --voice am_michael

Needs ../build/tts/kokoro-v1.0.onnx and voices-v1.0.bin (see README.md).
"""
import json
import os
import sys
import wave

import numpy as np
from scipy.signal import butter, resample_poly, sosfilt

OUT = sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith("--") else os.path.join(os.path.dirname(__file__), "..", "build")
VOICE = sys.argv[sys.argv.index("--voice") + 1] if "--voice" in sys.argv else "af_heart"
TTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "build", "tts")
SR = 48000
BASE_SPEED = 0.96  # unhurried: the first cut at 1.08 felt quick
MAX_SPEED = 1.04  # faster than this sounds rushed: shorten the line instead

# (start, must end by, text). Times are seconds on the trailer's timeline.
LINES = [
    (1.05, 3.95, "Notebooks here... dashboards there."),
    (4.05, 5.90, "GPUs by the hour."),
    (6.30, 7.92, "What if it all lived in one tab?"),
    (8.06, 9.16, "Meet DLWAY."),
    (9.24, 10.95, "Deep learning, your way."),
    (11.40, 15.90, "Open a browser tab, and bring in your data."),
    (16.30, 18.95, "Clean it, without the boilerplate."),
    (19.30, 22.90, "Drag in layers, or write the code."),
    (23.30, 26.90, "Train on your own GPU, and watch it learn."),
    (27.25, 29.95, "Turn the results into dashboards."),
    (30.20, 31.95, "Then, ship it."),
    (32.20, 33.95, "Stuck? Just ask."),
    (36.10, 39.85, "Nothing to install... and your data stays with you."),
    (40.50, 43.45, "Data to deployed model, in one browser tab."),
    (43.70, 45.60, "Free, at dlway dot org."),
]
# How the captions write a line, where it differs from what the voice is given.
CAPTION = {"Free, at dlway dot org.": "Free at dlway.org", "Notebooks here... dashboards there.": "Notebooks here, dashboards there.",
           "Nothing to install... and your data stays with you.": "Nothing to install, and your data stays with you."}
# Lines the picture already shows in words: the vertical and feed cuts do not caption these twice.
ON_SCREEN = {"GPUs by the hour.", "What if it all lived in one tab?", "Deep learning, your way.",
             "Nothing to install... and your data stays with you.", "Data to deployed model, in one browser tab.",
             "Free, at dlway dot org."}


def trim(x, sr, thresh=0.012, pad=0.02):
    """Cut the silence Kokoro leaves before and after a line."""
    env = np.convolve(np.abs(x), np.ones(int(sr * 0.01)) / int(sr * 0.01), mode="same")
    on = np.where(env > thresh)[0]
    if len(on) == 0:
        return x
    a = max(0, on[0] - int(pad * sr))
    b = min(len(x), on[-1] + int(pad * sr * 3))
    return x[a:b]


def compress(x, thresh_db=-20.0, ratio=3.0, attack=0.005, release=0.12):
    """Feed-forward RMS compressor, so every line sits at the same level."""
    level = np.sqrt(np.convolve(x ** 2, np.ones(int(SR * 0.01)) / int(SR * 0.01), mode="same") + 1e-12)
    db = 20 * np.log10(level)
    over = np.maximum(db - thresh_db, 0)
    target = -over * (1 - 1 / ratio)
    g = np.zeros_like(target)
    a, r = np.exp(-1 / (attack * SR)), np.exp(-1 / (release * SR))
    cur = 0.0
    for i, v in enumerate(target):
        c = a if v < cur else r
        cur = c * cur + (1 - c) * v
        g[i] = cur
    return x * 10 ** (g / 20)


def main():
    from kokoro_onnx import Kokoro

    kokoro = Kokoro(os.path.join(TTS, "kokoro-v1.0.onnx"), os.path.join(TTS, "voices-v1.0.bin"))
    total = LINES[-1][1] + 1.0
    track = np.zeros(int(total * SR))
    captions = []
    for start, end, text in LINES:
        speed = BASE_SPEED
        while True:
            samples, sr = kokoro.create(text, voice=VOICE, speed=speed, lang="en-us")
            clip = trim(np.asarray(samples, dtype=np.float64), sr)
            dur = len(clip) / sr
            if start + dur <= end or speed >= MAX_SPEED:
                break
            speed = round(speed + 0.02, 2)
        flag = "  TOO LONG" if start + dur > end else ""
        print(f"{start:6.2f}-{start + dur:6.2f} (slot to {end:5.2f}) speed {speed:.2f}  {text}{flag}")
        clip = resample_poly(clip, SR // 1000, sr // 1000)
        i = int(start * SR)
        track[i:i + len(clip)] += clip[: len(track) - i]
        captions.append({"start": round(start, 3), "end": round(start + dur, 3), "text": CAPTION.get(text, text), "on_screen": text in ON_SCREEN})

    # voice chain: rumble out, compression, a little presence, then peak to -3 dB
    track = sosfilt(butter(2, 90, "highpass", fs=SR, output="sos"), track)
    track = compress(track)
    track += sosfilt(butter(2, [2500, 6000], "bandpass", fs=SR, output="sos"), track) * 0.35
    track /= np.abs(track).max() / 0.7

    os.makedirs(OUT, exist_ok=True)
    pcm = (np.stack([track, track], axis=1) * 32767).astype("<i2")
    with wave.open(os.path.join(OUT, "vo.wav"), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    json.dump({"voice": VOICE, "captions": captions}, open(os.path.join(OUT, "captions.json"), "w"), indent=1)

    def stamp(t):
        ms = int(round(t * 1000))
        return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"

    with open(os.path.join(OUT, "captions.srt"), "w") as f:
        for n, c in enumerate(captions, 1):
            nxt = captions[n]["start"] - 0.02 if n < len(captions) else c["end"] + 0.15
            f.write(f"{n}\n{stamp(c['start'])} --> {stamp(min(c['end'] + 0.15, nxt))}\n{c['text']}\n\n")
    print("wrote vo.wav, captions.json, captions.srt to", os.path.abspath(OUT), "voice", VOICE)


if __name__ == "__main__":
    main()
