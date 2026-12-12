// Timeline engine for the DLWAY trailer. Every frame is a pure function of t
// (seconds), so the page plays live in a browser and also renders frame-exact
// to video through render.mjs.

const W = 1920, H = 1080;
const BPM = 120, BEAT = 60 / BPM;
const DURATION = 46;

// Sound cues. Scenes register them while they build; render.mjs writes them to
// cues.json and music.py turns them into the soundtrack, so picture and sound
// can never drift apart.
const SFX = [];
function sfx(type, t, opts) { SFX.push(Object.assign({ type, t: Math.round(t * 1000) / 1000 }, opts || {})); }

// Screen flashes, also registered by scenes: [t, peak opacity, duration, colour].
const FLASHES = [];
function flash(t, peak = 0.7, dur = 0.35, color = '#fff') { FLASHES.push([t, peak, dur, color]); }

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, k) => a + (b - a) * k;
const prog = (t, a, b) => clamp((t - a) / (b - a));

const Ease = {
  linear: x => x,
  inQuad: x => x * x,
  outQuad: x => 1 - (1 - x) * (1 - x),
  inCubic: x => x * x * x,
  outCubic: x => 1 - Math.pow(1 - x, 3),
  inOutCubic: x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2,
  inOutQuart: x => x < .5 ? 8 * x ** 4 : 1 - Math.pow(-2 * x + 2, 4) / 2,
  outQuart: x => 1 - Math.pow(1 - x, 4),
  outQuint: x => 1 - Math.pow(1 - x, 5),
  inQuart: x => x ** 4,
  inExpo: x => x === 0 ? 0 : Math.pow(2, 10 * x - 10),
  outExpo: x => x === 1 ? 1 : 1 - Math.pow(2, -10 * x),
  inOutExpo: x => x === 0 ? 0 : x === 1 ? 1 : x < .5 ? Math.pow(2, 20 * x - 10) / 2 : (2 - Math.pow(2, -20 * x + 10)) / 2,
  outBack: x => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); },
  inOutSine: x => -(Math.cos(Math.PI * x) - 1) / 2,
};

// Damped spring from 0 to 1, s seconds after it starts.
function spring(s, f = 2.2, z = 0.45) {
  if (s <= 0) return 0;
  const w = 2 * Math.PI * f, wd = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * s) * (Math.cos(wd * s) + (z * w / wd) * Math.sin(wd * s));
}

// Keyframes: [[t, value], [t, value, ease], ...]. The ease on a key shapes the
// segment that ends at it. Values may be numbers, arrays or flat objects.
function kf(t, keys) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1, e = Ease.inOutCubic] = keys[i];
    if (t <= t1) {
      const [t0, v0] = keys[i - 1];
      const k = e(prog(t, t0, t1));
      if (typeof v0 === 'number') return lerp(v0, v1, k);
      if (Array.isArray(v0)) return v0.map((a, j) => lerp(a, v1[j], k));
      const o = {};
      for (const p in v0) o[p] = lerp(v0[p], v1[p] ?? v0[p], k);
      return o;
    }
  }
  return keys[keys.length - 1][1];
}

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261028);
const hash = n => mulberry32((n * 2654435761) >>> 0)();

// Small handheld drift so held shots never look frozen.
function drift(t, amp = 1, seed = 0) {
  return {
    x: amp * (Math.sin(t * 0.9 + seed) * 6 + Math.sin(t * 2.3 + seed * 2) * 2),
    y: amp * (Math.cos(t * 0.7 + seed) * 4 + Math.sin(t * 1.9 + seed * 3) * 1.5),
    r: amp * Math.sin(t * 0.5 + seed) * 0.25,
  };
}

// Decaying shake triggered at the given times.
function shake(t, hits, amp = 10, dur = 0.35) {
  let x = 0, y = 0;
  for (const h0 of hits) {
    const d = t - h0;
    if (d >= 0 && d < dur) {
      const k = Math.pow(1 - d / dur, 2) * amp;
      x += Math.sin(d * 90) * k; y += Math.cos(d * 70) * k * 0.7;
    }
  }
  return { x, y };
}

// ---- DOM helpers --------------------------------------------------------
const SVG_TAGS = new Set(['svg', 'path', 'rect', 'circle', 'line', 'polyline', 'polygon', 'g', 'defs', 'linearGradient', 'radialGradient', 'stop', 'text', 'clipPath', 'mask', 'ellipse']);
function h(tag, props, ...kids) {
  const el = SVG_TAGS.has(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const k in props || {}) {
    const v = props[k];
    if (v == null) continue;
    if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'class') el.setAttribute('class', v);
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v);
  }
  for (const c of kids.flat(3)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const box = (x, y, w, hh, style = {}, cls = '') => h('div', { class: 'abs ' + cls, style: Object.assign({ left: x + 'px', top: y + 'px', width: w == null ? null : w + 'px', height: hh == null ? null : hh + 'px' }, style) });

function icon(name, size = 20, color = 'currentColor', sw = 2) {
  const s = h('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: color, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', style: { display: 'block', flex: 'none' } });
  for (const [tag, attrs] of ICONS[name]) s.append(h(tag, attrs));
  return s;
}

// transform/opacity/blur in one call
function pose(el, p) {
  const { x = 0, y = 0, s = 1, sx = 1, sy = 1, r = 0, o = 1, blur = 0, rx = 0, ry = 0 } = p;
  el.style.transform = `translate(${x}px,${y}px) rotateX(${rx}deg) rotateY(${ry}deg) rotate(${r}deg) scale(${s * sx},${s * sy})`;
  el.style.opacity = o;
  el.style.filter = blur > 0.1 ? `blur(${blur.toFixed(2)}px)` : 'none';
}
function show(el, on) { el.style.visibility = on ? 'visible' : 'hidden'; }

// ---- motion presets -------------------------------------------------------
function popIn(lt, t0, { from = 0.6, dy = 24, f = 2.6, z = 0.5 } = {}) {
  const k = spring(lt - t0, f, z);
  return { s: lerp(from, 1, k), y: lerp(dy, 0, k), o: clamp((lt - t0) / 0.1) };
}
function riseIn(lt, t0, dur = 0.5, dy = 40, blur = 10) {
  const k = Ease.outExpo(prog(lt, t0, t0 + dur));
  return { y: (1 - k) * dy, o: clamp((lt - t0) / (dur * 0.35)), blur: (1 - k) * blur };
}

// Split text into masked words that rise into place one after another.
function words(text, cls = '') {
  const wrap = h('span');
  const items = [];
  text.split(' ').forEach((w, i, arr) => {
    const inner = h('span', { class: 'word ' + cls }, w);
    const m = h('span', { class: 'wmask' }, inner);
    wrap.append(m);
    if (i < arr.length - 1) wrap.append(' ');
    items.push(inner);
  });
  wrap.items = items;
  return wrap;
}
function wordsIn(wrap, lt, t0, stagger = 0.06, dur = 0.55) {
  wrap.items.forEach((el, i) => {
    const k = Ease.outExpo(prog(lt, t0 + i * stagger, t0 + i * stagger + dur));
    el.style.transform = `translateY(${(1 - k) * 110}%)`;
  });
}

// Text that types itself; returns the number of visible characters.
function typeText(el, text, lt, t0, cps, caret) {
  const n = clamp(Math.floor((lt - t0) * cps), 0, text.length);
  el.textContent = text.slice(0, n);
  if (caret) el.append(caret);
  return n;
}
function typeSfx(text, t0, cps) { for (let i = 1; i <= text.length; i++) if (text[i - 1] !== ' ') sfx('type', t0 + i / cps - 0.01); }

// Count up with thousands separators.
function fmt(n, dec = 0) { return n.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }); }

// ---- scene registry -------------------------------------------------------
const SCENES = [];
const GLOBAL = [];
function scene(id, start, end, build) {
  const root = h('div', { class: 'scene', id: 's-' + id });
  const cam = h('div', { class: 'cam' });
  const over = h('div', { class: 'over' });
  root.append(cam, over);
  document.getElementById('scenes').append(root);
  const s = { id, start, end, root, cam, over };
  s.update = build(s) || (() => {});
  SCENES.push(s);
  return s;
}

// Camera: puts point (x, y) of the scene at the centre of the frame.
function look(s, c) {
  const { x = 960, y = 540, z = 1, rx = 0, ry = 0, rz = 0, ox = 0, oy = 0 } = c;
  s.cam.style.transform = `translate(${960 + ox}px,${540 + oy}px) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg) scale(${z}) translate(${-x}px,${-y}px)`;
}

let FRAME_T = 0;
function seek(t) {
  FRAME_T = t;
  for (const s of SCENES) {
    const on = t >= s.start && t < s.end;
    s.root.style.display = on ? 'block' : 'none';
    if (on) {
      s.root.style.transform = '';
      s.root.style.filter = 'none';
      s.root.style.opacity = 1;
      s.root.style.clipPath = 'none';
      s.over.style.display = '';
      s.update(t - s.start, t);
    }
  }
  for (const g of GLOBAL) g(t);
}
