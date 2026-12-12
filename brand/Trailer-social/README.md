# DLWAY trailer: social cut

A copy of `../Trailer` reworked for social media. The original in `../Trailer` is unchanged.

| File | For |
| --- | --- |
| `dlway-trailer-social-16x9.mp4` | YouTube, LinkedIn, X, the website (1920×1080) |
| `dlway-trailer-social-9x16.mp4` | Reels, TikTok, Shorts, Stories (1080×1920, captions burned in) |
| `dlway-trailer-social-4x5.mp4` | Instagram and LinkedIn feed posts (1080×1350, captions burned in) |
| `dlway-trailer-social.srt` | Captions for the 16:9 video, for platforms that take a caption file (YouTube, LinkedIn) |
| `dlway-trailer-social-thumbnail.jpg` | YouTube thumbnail (1280×720) |
| `dlway-trailer-social-cover-9x16.jpg` | Cover frame for Reels and TikTok |

Where and how to post them: `../social-media-plan.md`.

46 seconds, 30 fps, sound mastered to -14 LUFS (what YouTube, Instagram and TikTok play at).

## What is different from the original

- **Voiceover.** A spoken script timed to the picture (`source/voice.py`), voiced by Kokoro, a neural
  text-to-speech model that runs on this computer (Apache-2.0, so it may be used commercially). The voice
  is `af_heart`, at an unhurried 0.96× speed; others can be tried with `--voice` (for example `am_michael`,
  `bm_george`, `af_bella`).
- **More motion.** `source/energy.js` adds a zoom punch on every kick of the soundtrack, an impact zoom,
  blur and colour split on every cut, and a colour-split stutter through the montage. The scenes
  themselves are as they were.
- **Mix.** The music is levelled so no stage jumps out, dips 9 dB while the voice speaks, and the voice sits
  9 dB above it (`source/mix.py`). The cold open's slams are much softer than in the original.
- **End card.** It holds two seconds longer for "Free at dlway.org", and says the desktop app is out for
  Windows, macOS and Linux (the original said it was in development).
- **Vertical and feed versions** with large captions, made from the 16:9 video (`source/social.py`).

## Build

Needs what the original needs (Node 22+, Google Chrome, Python 3 with numpy and scipy, ffmpeg with libass)
plus the voice model:

```
cd build && mkdir -p tts && cd tts
python3 -m venv venv
./venv/bin/pip install kokoro-onnx soundfile scipy fonttools brotli pillow
B=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0
curl -LO $B/kokoro-v1.0.onnx -LO $B/voices-v1.0.bin
```

Then, from `source/`:

```
bash build.sh                  # everything, a few minutes
SKIP_RENDER=1 bash build.sh    # only sound, voice or captions changed: reuse the rendered picture
```

To change what is said, edit `LINES` in `source/voice.py`: each line has the moment it starts and the
moment it must be finished by. A line that runs long is spoken a little faster, up to 1.04× (past that it
sounds rushed, so the script prints `TOO LONG` and the line should be shortened).

Preview the picture live as in the original: `cd source && python3 -m http.server 8123`, then open
`http://localhost:8123/trailer.html`.
