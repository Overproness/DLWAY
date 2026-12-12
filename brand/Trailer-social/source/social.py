"""Vertical (9:16) and feed (4:5) cuts of the trailer, with big captions from the voiceover.

The 16:9 trailer sits in the middle of the frame with rounded corners and a glow, over a blurred,
darkened copy of itself. The logo is above it, the captions below, and the address at the bottom,
clear of the buttons and text that Reels, TikTok and Shorts lay over the lower part of the screen.

    ../build/tts/venv/bin/python social.py ../build/dlway-trailer-social-16x9.mp4 ../build

Writes dlway-trailer-social-9x16.mp4 and dlway-trailer-social-4x5.mp4 next to the input.
Needs ../build/captions.json from voice.py.
"""
import json
import os
import re
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "build", "dlway-trailer-social-16x9.mp4")
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.dirname(os.path.abspath(SRC))
BUILD = os.path.join(HERE, "..", "build")
FONTS = os.path.join(BUILD, "fonts")
LOGO = os.path.join(HERE, "..", "..", "extracted artwork", "dlway-logo-white.png")
FFMPEG = os.environ.get("FFMPEG", "ffmpeg")

# canvas, logo width and top, video width and top, caption top, caption size, address top
LAYOUTS = {
    "9x16": dict(w=1080, h=1920, logo_w=330, logo_y=250, vid_w=1000, vid_y=560, cap_y=1235, cap_size=76, url_y=1540, url_size=34),
    "4x5": dict(w=1080, h=1350, logo_w=250, logo_y=84, vid_w=1000, vid_y=200, cap_y=842, cap_size=66, url_y=1210, url_size=30),
}
PURPLE = "&HFF9BC4&"  # #C49BFF in ASS's blue-green-red order


def fonts():
    """Static weights of Instrument Sans as .ttf, which libass can read (the page uses a variable woff2)."""
    os.makedirs(FONTS, exist_ok=True)
    target = os.path.join(FONTS, "InstrumentSans-Bold.ttf")
    if os.path.exists(target):
        return
    from fontTools.ttLib import TTFont
    from fontTools.varLib import instancer

    for weight, name in [(700, "Bold"), (600, "SemiBold")]:
        font = instancer.instantiateVariableFont(TTFont(os.path.join(HERE, "fonts", "InstrumentSans.woff2")), {"wght": weight})
        font.flavor = None
        for rec in font["name"].names:
            if rec.nameID in (1, 4, 16):
                rec.string = f"Instrument Sans {name}"
            elif rec.nameID in (2, 17):
                rec.string = "Regular"
            elif rec.nameID == 6:
                rec.string = f"InstrumentSans-{name}"
        font.save(os.path.join(FONTS, f"InstrumentSans-{name}.ttf"))


def chunks(text, limit):
    """Split a line into caption-sized pieces, preferring to break after punctuation."""
    parts = [p.strip() for p in re.split(r"(?<=[,.?!])\s+", text) if p.strip()]
    out = []
    for p in parts:
        words, cur = p.split(), ""
        for w in words:
            if cur and len(cur) + 1 + len(w) > limit:
                out.append(cur)
                cur = w
            else:
                cur = f"{cur} {w}".strip()
        if cur:
            out.append(cur)
    # fold a dangling one-word piece back into the one before it
    merged = []
    for c in out:
        if merged and len(c.split()) == 1 and len(merged[-1]) + 1 + len(c) <= limit + 6:
            merged[-1] = f"{merged[-1]} {c}"
        else:
            merged.append(c)
    # and a lone word that ends in a comma ("Then,") forward into the next
    for k in range(len(merged) - 2, -1, -1):
        if len(merged[k].split()) == 1 and merged[k].endswith(","):
            merged[k:k + 2] = [f"{merged[k]} {merged[k + 1]}"]
    return merged


def stamp(t):
    cs = int(round(t * 100))
    return f"{cs // 360000}:{cs // 6000 % 60:02d}:{cs // 100 % 60:02d}.{cs % 100:02d}"


def ass(layout, captions, duration):
    L = LAYOUTS[layout]
    head = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {L['w']}
PlayResY: {L['h']}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,Instrument Sans Bold,{L['cap_size']},&H00FFFFFF,&H00FFFFFF,&H00100B0C,&H96000000,0,0,0,0,100,100,-1,0,1,0,4,8,80,80,{L['cap_y']},1
Style: Url,Instrument Sans SemiBold,{L['url_size']},&H00E6DCEB,&H00FFFFFF,&H00000000,&H64000000,0,0,0,0,100,100,6,0,1,0,2,8,40,40,{L['url_y']},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    events = [f"Dialogue: 0,{stamp(0.4)},{stamp(duration)},Url,,0,0,0,,{{\\fad(400,0)}}dlway.org"]
    limit = 26 if layout == "9x16" else 30
    for i, c in enumerate(captions):
        if c.get("on_screen"):
            continue  # the picture already says it
        pieces = chunks(c["text"], limit)
        span = c["end"] - c["start"]
        weights = [len(p) + 4 for p in pieces]
        t = c["start"]
        next_start = captions[i + 1]["start"] if i + 1 < len(captions) else duration
        for k, (p, wgt) in enumerate(zip(pieces, weights)):
            d = span * wgt / sum(weights)
            end = t + d if k < len(pieces) - 1 else min(c["end"] + 0.3, next_start - 0.02)
            words = p.split()
            # the last word of each caption in the brand purple, as the trailer's own titles do
            body = " ".join(words[:-1] + [f"{{\\c{PURPLE}}}{words[-1]}{{\\c&HFFFFFF&}}"]) if len(words) > 1 else p
            pop = "{\\fad(40,90)\\fscx84\\fscy84\\t(0,160,\\fscx100\\fscy100)}"
            events.append(f"Dialogue: 1,{stamp(t)},{stamp(end)},Cap,,0,0,0,,{pop}{body}")
            t += d
    return head + "\n".join(events) + "\n"


def assets(layout):
    """Rounded mask, glow and border for the video, a darkening overlay and the sized logo."""
    L = LAYOUTS[layout]
    vw = L["vid_w"]
    vh = round(vw * 9 / 16 / 2) * 2
    r = 30
    d = os.path.join(BUILD, f"social-{layout}")
    os.makedirs(d, exist_ok=True)
    mask = Image.new("L", (vw, vh), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, vw - 1, vh - 1], r, fill=255)
    mask.save(os.path.join(d, "mask.png"))
    border = Image.new("RGBA", (vw, vh), (0, 0, 0, 0))
    ImageDraw.Draw(border).rounded_rectangle([0, 0, vw - 1, vh - 1], r, outline=(255, 255, 255, 34), width=2)
    border.save(os.path.join(d, "border.png"))
    pad = 140
    glow = Image.new("RGBA", (vw + 2 * pad, vh + 2 * pad), (0, 0, 0, 0))
    ImageDraw.Draw(glow).rounded_rectangle([pad, pad, pad + vw, pad + vh], r, fill=(140, 80, 250, 120))
    glow.filter(ImageFilter.GaussianBlur(55)).save(os.path.join(d, "glow.png"))
    # darken the blurred background, more at the top and bottom where the text sits
    edge = np.abs(np.arange(L["h"]) / L["h"] - 0.5) * 2
    rgba = np.zeros((L["h"], L["w"], 4), np.uint8)
    rgba[..., :3] = (12, 11, 16)
    rgba[..., 3] = (255 * (0.55 + 0.35 * edge ** 1.5)).astype(np.uint8)[:, None]
    Image.fromarray(rgba, "RGBA").save(os.path.join(d, "shade.png"))
    logo = Image.open(LOGO)
    logo = logo.resize((L["logo_w"], round(L["logo_w"] * logo.height / logo.width)), Image.LANCZOS)
    logo.save(os.path.join(d, "logo.png"))
    return d, vw, vh


def duration_of(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path], capture_output=True, text=True, check=True)
    return float(out.stdout.strip())


def render(layout, captions, duration):
    L = LAYOUTS[layout]
    d, vw, vh = assets(layout)
    sub = os.path.join(d, "captions.ass")
    open(sub, "w").write(ass(layout, captions, duration))
    out = os.path.join(OUT, f"dlway-trailer-social-{layout}.mp4")
    vx = (L["w"] - vw) // 2
    graph = (
        f"[0:v]scale=-2:{L['h']},crop={L['w']}:{L['h']},boxblur=40:2,eq=saturation=1.25[bg];"
        f"[bg][1:v]overlay=0:0[b1];"
        f"[b1][2:v]overlay={vx - 140}:{L['vid_y'] - 140}[b2];"
        f"[0:v]scale={vw}:{vh},format=rgba[v];[3:v]format=gray[m];[v][m]alphamerge[vr];"
        f"[b2][vr]overlay={vx}:{L['vid_y']}[b3];"
        f"[b3][4:v]overlay={vx}:{L['vid_y']}[b4];"
        f"[b4][5:v]overlay=(W-w)/2:{L['logo_y']}[b5];"
        f"[b5]subtitles=filename='{sub}':fontsdir='{FONTS}',format=yuv420p[out]"
    )
    cmd = [FFMPEG, "-y", "-v", "error", "-i", SRC]
    for name in ["shade", "glow", "mask", "border", "logo"]:
        cmd += ["-loop", "1", "-i", os.path.join(d, f"{name}.png")]
    cmd += ["-filter_complex", graph, "-map", "[out]", "-map", "0:a", "-t", f"{duration:.3f}", "-r", "30",
            "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-c:a", "copy", "-movflags", "+faststart", out]
    subprocess.run(cmd, check=True)
    print("wrote", out)


def main():
    fonts()
    captions = json.load(open(os.path.join(BUILD, "captions.json")))["captions"]
    duration = duration_of(SRC)
    only = sys.argv[sys.argv.index("--only") + 1].split(",") if "--only" in sys.argv else list(LAYOUTS)
    for layout in only:
        render(layout, captions, duration)


if __name__ == "__main__":
    main()
