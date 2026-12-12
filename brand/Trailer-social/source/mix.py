"""Mixes the voiceover over the soundtrack: the music dips while the voice speaks, and the voice
is set a fixed distance above the dipped music so it always reads clearly.

    python3 mix.py ../build/music.wav ../build/vo.wav ../build/mix.wav

Loudness for the platforms (-14 LUFS) is set afterwards by ffmpeg's loudnorm (see README.md).
"""
import sys
import wave

import numpy as np

music_path, vo_path, out_path = (sys.argv[1:4] + ["../build/music.wav", "../build/vo.wav", "../build/mix.wav"][len(sys.argv) - 1:])[:3]
DUCK_DB = -9.0  # how far the music dips under the voice
VOICE_OVER_MUSIC_DB = 9.0  # voice level above the dipped music, measured while the voice speaks
MUSIC_RATIO = 3.0  # the music bus is compressed first, so no stage of it jumps out


def read(path):
    with wave.open(path) as w:
        sr, ch, n = w.getframerate(), w.getnchannels(), w.getnframes()
        x = np.frombuffer(w.readframes(n), "<i2").astype(np.float64) / 32768
    return sr, x.reshape(-1, ch)


def smooth(x, sr, attack, release):
    a, r = np.exp(-1 / (attack * sr)), np.exp(-1 / (release * sr))
    y = np.empty_like(x)
    cur = 0.0
    for i, v in enumerate(x):
        c = a if v > cur else r
        cur = c * cur + (1 - c) * v
        y[i] = cur
    return y


def level_out(x, sr, ratio, window=0.4):
    """Slow compressor on the music: loud stages come down towards the quiet ones."""
    mono = x.mean(axis=1)
    win = int(sr * 0.05)
    db = 10 * np.log10(np.convolve(mono ** 2, np.ones(win) / win, mode="same") + 1e-10)
    step = sr // 1000
    ctrl_db = smooth(db[::step], 1000, attack=0.08, release=window)
    thresh = np.percentile(ctrl_db[ctrl_db > -60], 40)
    reduce = -np.maximum(ctrl_db - thresh, 0) * (1 - 1 / ratio)
    g = 10 ** (np.interp(np.arange(len(mono)), np.arange(len(ctrl_db)) * step, reduce) / 20)
    return x * g[:, None]


sr, music = read(music_path)
sr2, vo = read(vo_path)
assert sr == sr2, "music and voice must have the same sample rate"
n = max(len(music), len(vo))
music = np.pad(music, ((0, n - len(music)), (0, 0)))
music = level_out(music, sr, MUSIC_RATIO)
vo = np.pad(vo, ((0, n - len(vo)), (0, 0)))[:, :2]

# where the voice is speaking, from its level in 20 ms windows
win = int(sr * 0.02)
level = np.sqrt(np.convolve(vo.mean(axis=1) ** 2, np.ones(win) / win, mode="same"))
active = (level > 0.01).astype(np.float64)
# work on a 1 kHz control signal, then stretch it back: much faster than per sample
step = sr // 1000
ctrl = smooth(active[::step], 1000, attack=0.04, release=0.35)
duck = np.interp(np.arange(n), np.arange(len(ctrl)) * step, ctrl)
gain = 10 ** (DUCK_DB * duck / 20)
music_ducked = music * gain[:, None]

speaking = active > 0.5
rms = lambda x: np.sqrt((x[speaking] ** 2).mean())
music_db = 20 * np.log10(rms(music_ducked))
vo_db = 20 * np.log10(rms(vo))
vo *= 10 ** ((music_db + VOICE_OVER_MUSIC_DB - vo_db) / 20)

mix = music_ducked + vo
mix = np.tanh(mix * 1.1) / np.tanh(1.1)  # soft limit
mix /= max(1.0, np.abs(mix).max() / 0.95)
print(f"music under voice {music_db:.1f} dBFS, voice set to {music_db + VOICE_OVER_MUSIC_DB:.1f} dBFS, peak {np.abs(mix).max():.2f}")

with wave.open(out_path, "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(sr)
    w.writeframes((mix * 32767).astype("<i2").tobytes())
print("wrote", out_path)
