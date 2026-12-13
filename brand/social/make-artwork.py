"""Profile images, banners and post images for the DLWAY social accounts.

Each picture is laid out as a small HTML page in the brand's type and colours, then photographed by headless Chrome
at its exact size. Every claim on them is one the website or the code already makes (see ../social-media-plan.md).

    python3 make-artwork.py            # writes the PNGs into ./artwork

Needs Google Chrome (set CHROME to use another binary).
"""
import base64
import os
import subprocess
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
BRAND = os.path.dirname(HERE)
OUT = os.path.join(HERE, "artwork")
CHROME = os.environ.get("CHROME", "google-chrome")


def b64(path):
    return base64.b64encode(open(path, "rb").read()).decode()


FONT_SANS = b64(os.path.join(BRAND, "Trailer-social", "source", "fonts", "InstrumentSans.woff2"))
FONT_MONO = b64(os.path.join(BRAND, "Trailer-social", "source", "fonts", "JetBrainsMono.woff2"))
LOGO = open(os.path.join(BRAND, "extracted artwork", "dlway-logo-white.svg")).read()
SYMBOL = open(os.path.join(BRAND, "extracted artwork", "dlway-symbol.svg")).read()
SYMBOL_WHITE = open(os.path.join(BRAND, "extracted artwork", "dlway-symbol-white.svg")).read()

# Small line icons (Lucide shapes, ISC licence, as the trailer uses).
ICONS = {
    "globe": '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    "download": '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
    "lock": '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    "github": '<path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/>',
    "database": '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/>',
    "workflow": '<rect width="8" height="8" x="3" y="3" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect width="8" height="8" x="13" y="13" rx="2"/>',
    "boxes": '<path d="M2.97 12.92A2 2 0 0 0 2 14.63v3.24a2 2 0 0 0 .97 1.71l3 1.8a2 2 0 0 0 2.06 0L12 19v-5.5l-5-3-4.03 2.42Z"/><path d="m7 16.5-4.74-2.85"/><path d="m7 16.5 5-3"/><path d="M7 16.5v5.17"/><path d="M12 13.5V19l3.97 2.38a2 2 0 0 0 2.06 0l3-1.8a2 2 0 0 0 .97-1.71v-3.24a2 2 0 0 0-.97-1.71L17 10.5l-5 3Z"/><path d="m17 16.5-5-3"/><path d="m17 16.5 4.74-2.85"/><path d="M17 16.5v5.17"/><path d="M7.97 4.42A2 2 0 0 0 7 6.13v4.37l5 3 5-3V6.13a2 2 0 0 0-.97-1.71l-3-1.8a2 2 0 0 0-2.06 0l-3 1.8Z"/><path d="M12 8 7.26 5.15"/><path d="m12 8 4.74-2.85"/><path d="M12 13.5V8"/>',
    "activity": '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
    "chart": '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    "rocket": '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
    "check": '<path d="M20 6 9 17l-5-5"/>',
    "minus": '<path d="M5 12h14"/>',
}


def icon(name, size=28, color="#DE6EFE", width=2):
    return f'<svg viewBox="0 0 24 24" width="{size}" height="{size}" fill="none" stroke="{color}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round">{ICONS[name]}</svg>'


BASE_CSS = f"""
@font-face {{ font-family: 'Instrument Sans'; src: url(data:font/woff2;base64,{FONT_SANS}) format('woff2'); font-weight: 400 700; }}
@font-face {{ font-family: 'JetBrains Mono'; src: url(data:font/woff2;base64,{FONT_MONO}) format('woff2'); font-weight: 400 700; }}
* {{ box-sizing: border-box; margin: 0; }}
html, body {{ width: 100%; height: 100%; overflow: hidden; }}
body {{ background: #0C0B10; color: #FCFBFF; font-family: 'Instrument Sans', sans-serif; -webkit-font-smoothing: antialiased; position: relative; }}
.glow {{ position: absolute; inset: 0; background:
  radial-gradient(60% 70% at 78% 10%, rgba(124,72,249,.38), transparent 70%),
  radial-gradient(55% 60% at 8% 100%, rgba(222,110,254,.18), transparent 70%); }}
.sym {{ position: absolute; opacity: .12; }}
.sym svg, .fit svg {{ width: 100%; height: 100%; display: block; }}
.grad {{ background: linear-gradient(90deg, #9A6CFF, #DE6EFE); -webkit-background-clip: text; background-clip: text; color: transparent; }}
.mono {{ font-family: 'JetBrains Mono', monospace; }}
.logo svg {{ display: block; width: 100%; height: auto; }}
.pill {{ display: inline-flex; align-items: center; gap: 14px; padding: 2px; border-radius: 22px; background: linear-gradient(120deg, #9A6CFF, #DE6EFE); box-shadow: 0 0 50px rgba(184,74,235,.35); }}
.pill > div {{ display: flex; align-items: center; gap: 18px; padding: 18px 28px; border-radius: 20px; background: #121019; }}
.ic {{ width: 58px; height: 58px; border-radius: 15px; display: grid; place-items: center; background: rgba(154,108,255,.18); flex: none; }}
.t1 {{ font-size: 30px; font-weight: 700; white-space: nowrap; }}
.t2 {{ font-size: 21px; color: #bcb8cc; margin-top: 3px; white-space: nowrap; }}
.foot {{ font-family: 'JetBrains Mono', monospace; font-size: 18px; letter-spacing: .26em; color: #a2a1a6; text-transform: uppercase; }}
.card {{ background: rgba(27,25,38,.72); border: 1px solid #2c2a3a; border-radius: 22px; }}
"""


def page(width, height, body):
    return f"<!doctype html><html><head><meta charset='utf-8'><style>{BASE_CSS} html,body{{width:{width}px;height:{height}px}}</style></head><body>{body}</body></html>"


def both_ways(scale=1.0):
    return f"""<div style="display:flex; gap:{int(26*scale)}px; transform-origin:left top">
      <div class="pill"><div><div class="ic">{icon('globe', 32)}</div><div><div class="t1">dlway.org</div><div class="t2">Open it in your browser</div></div></div></div>
      <div class="pill"><div><div class="ic">{icon('download', 32)}</div><div><div class="t1">Windows · macOS · Linux</div><div class="t2">Download the desktop app</div></div></div></div>
    </div>"""


ART = {}

# ---- profiles -----------------------------------------------------------------------------------------------------------------------
ART["x-header-1500x500"] = (1500, 500, f"""
<div class="glow"></div>
<div class="sym" style="left:-60px; top:-60px; width:520px; height:600px">{SYMBOL}</div>
<div style="position:absolute; left:560px; top:110px; width:520px" class="logo">{LOGO}</div>
<div style="position:absolute; left:560px; top:262px; font-size:40px; font-weight:650; letter-spacing:-.02em">Data to deployed model.</div>
<div style="position:absolute; left:560px; top:316px; font-size:30px; font-weight:600" class="grad">In your browser, or on your desktop.</div>
<div style="position:absolute; left:560px; top:384px" class="foot">dlway.org <span style="color:#55526a">/</span> Windows · macOS · Linux</div>
""")

ART["x-avatar-400x400"] = (400, 400, f"""
<div style="position:absolute; inset:0; background: radial-gradient(70% 70% at 50% 35%, #2a1a5e, #0C0B10 75%)"></div>
<div class="fit" style="position:absolute; left:92px; top:80px; width:216px; height:244px">{SYMBOL}</div>
""")

ART["reddit-avatar-256x256"] = (256, 256, f"""
<div style="position:absolute; inset:0; background: radial-gradient(70% 70% at 50% 35%, #2a1a5e, #0C0B10 75%)"></div>
<div class="fit" style="position:absolute; left:60px; top:52px; width:136px; height:154px">{SYMBOL}</div>
""")

ART["reddit-banner-1920x384"] = (1920, 384, f"""
<div class="glow"></div>
<div class="sym" style="left:1500px; top:-120px; width:520px; height:600px">{SYMBOL}</div>
<div style="position:absolute; left:0; right:0; top:104px; display:flex; flex-direction:column; align-items:center; gap:18px">
  <div style="width:420px" class="logo">{LOGO}</div>
  <div style="font-size:34px; font-weight:650; letter-spacing:-.02em">Data to deployed model. <span class="grad">In your browser, or on your desktop.</span></div>
</div>
""")

# ---- post images (16:9, 1600x900: fits X, LinkedIn and Reddit posts) ---------------------------------------------------------------
ART["post-1-launch-1600x900"] = (1600, 900, f"""
<div class="glow"></div>
<div class="sym" style="left:1060px; top:-120px; width:780px; height:880px">{SYMBOL}</div>
<div style="position:absolute; left:0; right:0; top:150px; display:flex; flex-direction:column; align-items:center">
  <div style="width:720px" class="logo">{LOGO}</div>
  <div style="margin-top:44px; font-size:60px; font-weight:650; letter-spacing:-.025em">Data to deployed model.</div>
  <div style="margin-top:12px; font-size:42px; font-weight:600" class="grad">In your browser, or on your desktop.</div>
  <div style="margin-top:58px">{both_ways()}</div>
</div>
<div style="position:absolute; left:0; right:0; bottom:58px; text-align:center" class="foot">Free for non-commercial use <span style="color:#55526a">/</span> Source on GitHub</div>
""")

STEPS = [("database", "Ingest", "Files, databases, Kaggle, Hugging Face"), ("workflow", "Prepare", "Clean and profile, no boilerplate"),
         ("boxes", "Build", "Visual canvas or code, kept in sync"), ("activity", "Train", "On your own CPU or GPU, watched live"),
         ("chart", "Visualize", "Dashboards without a separate BI tool"), ("rocket", "Ship", "Package for the browser or a server")]
steps_html = "".join(f"""<div class="card" style="padding:30px 30px 28px">
    <div style="display:flex; align-items:center; gap:16px"><div class="ic">{icon(ic, 30)}</div><div class="mono" style="font-size:20px; color:#8d8a9c">0{i + 1}</div></div>
    <div style="font-size:36px; font-weight:700; margin-top:22px">{name}</div>
    <div style="font-size:22px; color:#bcb8cc; margin-top:8px; line-height:1.35">{text}</div></div>""" for i, (ic, name, text) in enumerate(STEPS))
ART["post-2-workflow-1600x900"] = (1600, 900, f"""
<div class="glow"></div>
<div style="position:absolute; left:110px; top:84px; font-size:52px; font-weight:650; letter-spacing:-.02em">The whole ML workflow, <span class="grad">in one place.</span></div>
<div style="position:absolute; left:110px; right:110px; top:200px; display:grid; grid-template-columns:repeat(3, 1fr); gap:26px">{steps_html}</div>
<div style="position:absolute; left:110px; bottom:56px" class="foot">dlway.org <span style="color:#55526a">/</span> in your browser or on your desktop</div>
<div style="position:absolute; right:110px; bottom:48px; width:190px" class="logo">{LOGO}</div>
""")


def col(title, sub, rows):
    items = "".join(f"""<div style="display:flex; justify-content:space-between; gap:20px; padding:18px 0; border-top:1px solid #2c2a3a">
      <div style="font-size:24px; color:#bcb8cc">{a}</div><div class="mono" style="font-size:22px; color:#e9e7f2; text-align:right">{b}</div></div>""" for a, b in rows)
    return f"""<div class="card" style="padding:34px 36px 20px">
      <div style="font-size:34px; font-weight:700">{title}</div><div style="font-size:22px; color:#8d8a9c; margin:6px 0 18px">{sub}</div>{items}</div>"""


ART["post-3-under-the-hood-1600x900"] = (1600, 900, f"""
<div class="glow"></div>
<div style="position:absolute; left:110px; top:80px; font-size:52px; font-weight:650; letter-spacing:-.02em">Under the hood</div>
<div style="position:absolute; left:110px; top:150px; font-size:28px; color:#bcb8cc">The same Studio, two ways to run it.</div>
<div style="position:absolute; left:110px; right:110px; top:230px; display:grid; grid-template-columns:1fr 1fr; gap:30px">
  {col("In the browser", "dlway.org: nothing to install", [("Python", "Pyodide"), ("SQL", "DuckDB-WASM"), ("Training", "TensorFlow.js, WebGPU"), ("Your data", "stays on your machine")])}
  {col("On the desktop", "Windows, macOS and Linux", [("Python", "your own environments"), ("SQL", "DuckDB, native"), ("Training", "+ PyTorch on NVIDIA GPUs"), ("Files", "large files from disk")])}
</div>
<div style="position:absolute; left:110px; bottom:56px" class="foot">Source on GitHub <span style="color:#55526a">/</span> github.com/Overproness</div>
""")

ART["post-4-privacy-1600x900"] = (1600, 900, f"""
<div class="glow"></div>
<div class="sym" style="left:1080px; top:120px; width:560px; height:640px">{SYMBOL}</div>
<div style="position:absolute; left:120px; top:150px"><div class="ic" style="width:96px; height:96px; border-radius:26px">{icon('lock', 52)}</div></div>
<div style="position:absolute; left:120px; top:290px; font-size:74px; font-weight:700; letter-spacing:-.03em; line-height:1.05">Your data stays<br><span class="grad">on your machine.</span></div>
<div style="position:absolute; left:120px; top:500px; display:flex; flex-direction:column; gap:20px; font-size:30px; color:#d6d3e4">
  <div style="display:flex; gap:16px; align-items:center">{icon('check', 30, '#4ade80', 2.6)} Python, SQL and training run on your own computer</div>
  <div style="display:flex; gap:16px; align-items:center">{icon('check', 30, '#4ade80', 2.6)} No cloud GPU bill, no notebook session timing out</div>
  <div style="display:flex; gap:16px; align-items:center">{icon('check', 30, '#4ade80', 2.6)} The AI copilot uses your own provider key</div>
</div>
<div style="position:absolute; left:120px; bottom:56px" class="foot">dlway.org <span style="color:#55526a">/</span> the code is public: read what it sends</div>
""")

ART["post-5-source-1600x900"] = (1600, 900, f"""
<div class="glow"></div>
<div style="position:absolute; left:120px; top:150px"><div class="ic" style="width:96px; height:96px; border-radius:26px">{icon('github', 52)}</div></div>
<div style="position:absolute; left:120px; top:290px; font-size:72px; font-weight:700; letter-spacing:-.03em; line-height:1.05">Every line of DLWAY<br><span class="grad">is on GitHub.</span></div>
<div style="position:absolute; left:120px; top:500px; font-size:30px; color:#d6d3e4; line-height:1.6">
  Read the code, check what it sends, build it yourself,<br>report a bug or send a pull request.</div>
<div style="position:absolute; left:120px; top:650px; display:flex; flex-direction:column; gap:12px" class="mono">
  <div style="font-size:28px">github.com/Overproness/DLWAY <span style="color:#8d8a9c">(web)</span></div>
  <div style="font-size:28px">github.com/Overproness/DLWAY-IDE <span style="color:#8d8a9c">(desktop)</span></div>
</div>
<div style="position:absolute; left:120px; bottom:56px" class="foot">Source-available <span style="color:#55526a">/</span> free for non-commercial use</div>
""")


def main():
    os.makedirs(OUT, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for name, (w, h, body) in ART.items():
            html = os.path.join(tmp, name + ".html")
            open(html, "w").write(page(w, h, body))
            out = os.path.join(OUT, name + ".png")
            subprocess.run([CHROME, "--headless", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", f"--window-size={w},{h}",
                            "--virtual-time-budget=3000", f"--screenshot={out}", "file://" + html], check=True, capture_output=True)
            print("wrote", out)


if __name__ == "__main__":
    main()
