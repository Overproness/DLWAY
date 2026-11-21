# DLWAY trailer

A 44-second launch trailer: 1920×1080, 30 fps, with a 120 BPM soundtrack.

- `dlway-trailer.mp4` is the finished video with sound (high quality, 58 MB).
- `dlway-trailer-small.mp4` is the same video at 10 MB, for chat and email.
- `dlway-trailer-thumbnail.png` is a still of the end card, for YouTube or LinkedIn.
- `source/` holds everything needed to change it and render it again.

## How it is built

The whole trailer is one web page, `source/trailer.html`. Every frame is a pure
function of time, so the same page plays live in a browser and renders
frame-exact to video.

| File | What it holds |
| --- | --- |
| `core.js` | timeline engine: easing, keyframes, camera, sound cues |
| `ui.js` | logo, Studio window, cursor, chapter labels, flashes, wipes, grain |
| `scenes.js`, `scenes2.js`, `scenes3.js` | the scenes, in order (times are in the `scene(...)` calls) |
| `render.mjs` | drives headless Chrome, pipes frames to ffmpeg, exports `cues.json` |
| `music.py` | synthesises the soundtrack and places every sound effect from `cues.json` |

Scenes call `sfx('click', t)` where something happens on screen. The renderer
exports those cues and `music.py` turns them into sound, so moving an animation
moves its sound with it.

## Preview

Serve the folder and open the page (fonts do not load from `file://`):

```
cd source
python3 -m http.server 8123
# open http://localhost:8123/trailer.html
```

Click or press space to play (it plays `music.wav` if you copy it next to the
page), use ← → to jump a second, and , . to step a frame. Add `?t=24.5` to open
at a given time.

## Render

Needs Node 22+, Google Chrome, Python 3 with numpy and scipy, and ffmpeg (set
`FFMPEG=/path/to/ffmpeg` if it is not on PATH; `pip install imageio-ffmpeg`
ships one).

```
cd source
node render.mjs                                   # video -> ../build/video.mp4, cues -> ../build/cues.json
python3 music.py ../build/cues.json ../build/music.wav
ffmpeg -y -i ../build/video.mp4 -i ../build/music.wav -map 0:v -map 1:a \
  -c:v copy -c:a aac -b:a 256k -shortest -movflags +faststart ../dlway-trailer.mp4
```

Useful while editing:

```
node render.mjs --stills 8.5,24,42     # PNG stills of single frames
node render.mjs --from 23 --to 27      # render one section
```

A full render takes a few minutes. Chrome runs with `--no-sandbox` only when
started as root (as in WSL).

## Copy on screen

Claims are taken from `brand/dlway-copy.md` and the app: nothing to install,
no cloud GPU bill, your data stays with you, free to use at dlway.org, Desktop
IDE in development. The dataset in the demo is the public Telco Customer
Churn set (7,043 rows); the training numbers are consistent with each other
but illustrative.
