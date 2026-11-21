// Shared pieces: the DLWAY logo, the Studio window, the cursor, chapter labels
// and the global effects layer (background, flashes, wipes, grain).

const LOGO = {
  D: 'M0 2.89 H37.39 C61.16 2.89 78 22.14 78 42.97 V58.82 C78 79.65 61.16 98.89 37.39 98.89 H0ZM16 17.39 V84.39 H37.2 C50.87 84.39 61.75 73.71 61.75 57.59 V44.19 C61.75 28.08 50.87 17.39 37.2 17.39Z',
  L: 'M101 2.89 L117.25 2.89 L117.25 84.39 L158.25 84.39 L158.25 98.89 L101 98.89Z',
  W: 'M145.8 2.89 L163.02 2.89 L189.84 64.21 L217.94 0 L246.03 64.21 L272.86 2.89 L290.06 2.89 L246.81 101.75 L217.94 35.75 L189.06 101.77Z',
  A: 'M266.19 98.89 L309.46 0 L352.72 98.89 L335.52 98.89 L309.46 39.32 L283.39 98.89 L279.23 98.89 L309.62 25.84 L276.09 98.89 L273.49 98.89 L303.88 25.84 L270.36 98.89Z',
  Y: 'M338.41 2.89 L355.62 2.89 L374.52 46.1 L393.43 2.89 L410.63 2.89 L382.75 66.63 L382.75 98.89 L366.5 98.89 L366.5 67.1Z',
};
const LOGO_VB = [410.64, 101.77];
const SYMBOL_D = 'M45.32 -3 L90.64 100 L67.7 100 L45.32 49.14 L22.94 100 L17.37 100 L51.38 18 L13.22 100 L9.72 100 L43.73 18 L5.57 100 L0 100 Z';
let gradId = 0;

function gradDef(stops, x2 = 1, y2 = 0) {
  const id = 'g' + (++gradId);
  const g = h('linearGradient', { id, x1: 0, y1: 0, x2, y2 });
  stops.forEach(([o, c]) => g.append(h('stop', { offset: o, 'stop-color': c })));
  return { id, el: h('defs', null, g) };
}

// Symbol (the striped Λ) as its own svg, sized by height.
function symbol(height, stops = [[0, '#9A6CFF'], [1, '#DE6EFE']]) {
  const g = gradDef(stops);
  const w = height * 96.64 / 109;
  return h('svg', { viewBox: '-3 -6 96.64 109', width: w, height, style: { display: 'block', overflow: 'visible' } }, g.el, h('path', { d: SYMBOL_D, fill: `url(#${g.id})` }));
}

// Wordmark with one path per letter so each can move on its own.
function wordmark(width) {
  const g = gradDef([[0, '#9A6CFF'], [1, '#DE6EFE']]);
  const height = width * LOGO_VB[1] / LOGO_VB[0];
  const svg = h('svg', { viewBox: `0 0 ${LOGO_VB[0]} ${LOGO_VB[1]}`, width, height, style: { display: 'block', overflow: 'visible' } }, g.el);
  const parts = {};
  for (const k of ['D', 'L', 'W', 'Y', 'A']) {
    const p = h('path', { d: LOGO[k], fill: k === 'A' ? `url(#${g.id})` : '#FCFBFF' });
    p.style.transformBox = 'fill-box';
    p.style.transformOrigin = 'center';
    svg.append(p);
    parts[k] = p;
  }
  return { svg, parts, width, height, unit: width / LOGO_VB[0] };
}
function partPose(p, { x = 0, y = 0, s = 1, o = 1, r = 0 }) {
  p.style.transform = `translate(${x}px,${y}px) rotate(${r}deg) scale(${s})`;
  p.style.opacity = o;
}

// ---- Studio window --------------------------------------------------------
// Window sits at (160, 90) in scene space; the content area starts at
// (224, 186) and is 1536 x 804.
const WIN = { x: 160, y: 90, w: 1600, h: 900 };
const CONTENT = { x: 224, y: 186, w: 1536, h: 804 };
const C = (cx, cy) => ({ x: CONTENT.x + cx, y: CONTENT.y + cy });
const NAV = [['projects', 'folder-kanban'], ['explorer', 'code'], ['copilot', 'sparkles'], ['model', 'boxes'], ['data', 'database'], ['prepflow', 'workflow'], ['pipelines', 'waypoints'], ['research', 'book-open'], ['dashboard', 'chart-column'], ['deploy', 'rocket'], ['finetune', 'brain-circuit']];

function appWindow(s, { active = 'data', crumb = 'Data Hub', url = 'dlway.org/studio', right = [] } = {}) {
  const addrText = h('span', null, url);
  const chrome = h('div', { class: 'chrome' },
    h('div', { class: 'lights' }, h('i'), h('i'), h('i')),
    h('div', { class: 'tab' }, symbol(14), 'DLWAY Studio'),
    h('div', { class: 'addr mono' }, icon('lock', 13, '#8d8a9c'), addrText));
  const navEls = {};
  const rail = h('div', { class: 'rail' }, h('div', { style: { margin: '2px 0 10px' } }, symbol(24)));
  for (const [id, ic] of NAV) { const el = h('div', { class: 'ri' + (id === active ? ' on' : '') }, icon(ic, 21)); navEls[id] = el; rail.append(el); }
  rail.append(h('div', { style: { flex: 1 } }), h('div', { class: 'ri', style: { marginBottom: '12px' } }, icon('settings', 21)));
  const head = h('div', { class: 'head' },
    icon('folder-kanban', 17, '#8d8a9c'), h('span', null, 'churn-model'), icon('chevron-right', 15, '#5d5a6e'), h('b', null, crumb),
    h('div', { class: 'sp' }),
    ...right,
    h('span', { class: 'chip' }, icon('hard-drive', 15), 'Saved on this device'));
  const content = h('div', { class: 'content' });
  const app = h('div', { class: 'app' }, rail, head, content);
  const win = h('div', { class: 'win' }, chrome, app);
  s.cam.append(win);
  return { win, chrome, addrText, rail, head, content, app, navEls };
}

// ---- cursor ---------------------------------------------------------------
function makeCursor(parent) {
  const svg = h('svg', { width: 30, height: 36, viewBox: '0 0 20 24' },
    h('path', { d: 'M1.5 1.5 L1.5 19.5 L6.2 15.3 L9.3 22.2 L12.4 20.8 L9.4 14.1 L15.6 14.1 Z', fill: '#fff', stroke: '#141218', 'stroke-width': 1.4, 'stroke-linejoin': 'round' }));
  const rip = h('div', { class: 'ripple' });
  const el = h('div', { class: 'cursor' }, rip, svg);
  parent.append(el);
  return {
    el,
    // path: [[t, x, y, ease?], ...]; clicks: times; downs: [start, end] drags
    update(lt, path, { clicks = [], downs = [], vis = [0, 999] } = {}) {
      const [x, y] = kf(lt, path.map(([t, px, py, e]) => [t, [px, py], e || Ease.inOutCubic]));
      let s = 1;
      for (const c of clicks) if (lt > c - 0.05 && lt < c + 0.12) s = 0.8;
      for (const [a, b] of downs) if (lt >= a && lt <= b) s = 0.84;
      let rp = -1;
      for (const c of clicks.concat(downs.map(d => d[0]))) if (lt >= c && lt - c < 0.5) rp = lt - c;
      const fade = clamp((lt - vis[0]) / 0.15) * clamp((vis[1] - lt) / 0.15);
      el.style.opacity = fade;
      el.style.transform = `translate(${x}px,${y}px)`;
      svg.style.transform = `scale(${s})`;
      if (rp >= 0) { const k = Ease.outCubic(rp / 0.5); rip.style.opacity = (1 - k) * 0.9; rip.style.transform = `scale(${0.3 + k * 1.5})`; }
      else rip.style.opacity = 0;
      return { x, y };
    },
  };
}

// ---- chapter label --------------------------------------------------------
function chapter(s, num, title, sub) {
  const t1 = h('div', { class: 'chap-title' }, title);
  const t2 = h('div', { class: 'chap-sub' }, sub);
  const n = h('div', { class: 'chap-num mono grad' }, num);
  const rule = h('div', { class: 'chap-rule' });
  const el = h('div', { class: 'chap' }, n, rule, h('div', null, h('div', { class: 'chap-mask' }, t1), h('div', { class: 'chap-mask' }, t2)));
  s.over.append(el);
  return (lt, a, b) => {
    const out = Ease.inCubic(prog(lt, b - 0.25, b));
    el.style.opacity = lt < a || lt > b ? 0 : 1 - out;
    rule.style.transform = `scaleY(${Ease.outExpo(prog(lt, a, a + 0.4))})`;
    pose(n, { x: (1 - Ease.outExpo(prog(lt, a, a + 0.5))) * -30, o: clamp((lt - a) / 0.2) });
    t1.style.transform = `translateY(${(1 - Ease.outExpo(prog(lt, a + 0.05, a + 0.6))) * 110}%)`;
    t2.style.transform = `translateY(${(1 - Ease.outExpo(prog(lt, a + 0.15, a + 0.7))) * 120}%)`;
    el.style.transform = `translateX(${-out * 40}px)`;
  };
}

// ---- small chart helpers --------------------------------------------------
function polyPoints(pts) { return pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' '); }
// Visible prefix of a polyline up to fraction k of its points (fractional).
function prefix(pts, k) {
  const n = (pts.length - 1) * clamp(k);
  const i = Math.floor(n), f = n - i;
  const out = pts.slice(0, i + 1);
  if (i < pts.length - 1 && f > 0) out.push([lerp(pts[i][0], pts[i + 1][0], f), lerp(pts[i][1], pts[i + 1][1], f)]);
  return out;
}

// ---- global layers --------------------------------------------------------
(function globalLayers() {
  const bg = document.getElementById('bg');
  const b1 = h('div', { class: 'blob', style: { width: '1100px', height: '900px', background: 'radial-gradient(circle, rgba(98,52,234,.55), transparent 65%)' } });
  const b2 = h('div', { class: 'blob', style: { width: '1000px', height: '800px', background: 'radial-gradient(circle, rgba(185,47,227,.38), transparent 65%)' } });
  const grid = h('div', { class: 'abs', style: { inset: '0', backgroundImage: 'linear-gradient(rgba(255,255,255,.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.035) 1px, transparent 1px)', backgroundSize: '80px 80px', maskImage: 'radial-gradient(ellipse 60% 60% at 50% 50%, #000, transparent)', WebkitMaskImage: 'radial-gradient(ellipse 60% 60% at 50% 50%, #000, transparent)' } });
  bg.append(b1, b2, grid);

  const fx = document.getElementById('fx');
  // Λ-stripe wipe: one wide band led by two thin strands, swept on a diagonal.
  const wipe = h('div', { class: 'abs', style: { left: 0, top: '-300px', width: '3220px', height: '1680px', display: 'none' } },
    h('div', { class: 'abs', style: { left: '0px', top: 0, width: '3000px', height: '100%', background: 'linear-gradient(90deg, #0C0B10 0%, #0C0B10 30%, #6234EA 70%, #B84AEB 100%)' } }),
    h('div', { class: 'abs', style: { left: '3050px', top: 0, width: '60px', height: '100%', background: '#B84AEB' } }),
    h('div', { class: 'abs', style: { left: '3160px', top: 0, width: '60px', height: '100%', background: '#DE6EFE' } }));
  fx.append(wipe);
  // speed streaks for fast-forward
  const streaks = h('div', { class: 'abs', style: { inset: 0, display: 'none' } });
  const lines = [];
  for (let i = 0; i < 26; i++) {
    const l = h('div', { class: 'abs', style: { height: (1 + rnd() * 2.5).toFixed(1) + 'px', borderRadius: '2px', background: 'linear-gradient(90deg, transparent, rgba(222,110,254,.75), transparent)' } });
    l.seed = { y: rnd() * 1080, w: 200 + rnd() * 600, sp: 2600 + rnd() * 3000, ph: rnd() };
    lines.push(l); streaks.append(l);
  }
  fx.append(streaks);

  const flashEl = document.getElementById('flash');
  const grain = document.getElementById('grain');
  const gctx = grain.getContext('2d');
  const img = gctx.createImageData(960, 540);

  GLOBAL.push(t => {
    // background blobs drift slowly
    pose(b1, { x: 200 + Math.sin(t * 0.21) * 220, y: -200 + Math.cos(t * 0.17) * 120 });
    pose(b2, { x: 900 + Math.cos(t * 0.19) * 240, y: 400 + Math.sin(t * 0.23) * 140 });

    // wipes
    let wk = -1;
    for (const w0 of WIPES) if (t >= w0 - 0.3 && t < w0 + 0.3) wk = (t - (w0 - 0.3)) / 0.6;
    if (wk >= 0) {
      wipe.style.display = 'block';
      const x = lerp(-3700, 2620, Ease.inOutSine(wk));
      wipe.style.transform = `translateX(${x}px) skewX(-23.75deg)`;
    } else wipe.style.display = 'none';

    // streaks
    let sk = 0;
    for (const [a, b] of STREAKS) if (t >= a && t < b) sk = Math.min(prog(t, a, a + 0.2), 1 - prog(t, b - 0.2, b));
    streaks.style.display = sk > 0 ? 'block' : 'none';
    if (sk > 0) lines.forEach(l => {
      const { y, w, sp, ph } = l.seed;
      const x = ((t * sp + ph * 4000) % 4000) - 1000;
      l.style.transform = `translate(${1920 - x}px,${y}px)`;
      l.style.width = w + 'px';
      l.style.opacity = sk;
    });

    // flashes
    let fo = 0, fc = '#fff';
    for (const [t0, peak, dur, color] of FLASHES) {
      const d = t - t0;
      if (d >= -0.02 && d < dur) { const k = peak * Math.pow(1 - clamp(d / dur), 2); if (k > fo) { fo = k; fc = color; } }
    }
    flashEl.style.opacity = fo;
    flashEl.style.background = fc;

    // film grain, seeded by frame so renders are repeatable
    const r = mulberry32(Math.floor(t * 30) + 1);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) { const v = r() * 255; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
    gctx.putImageData(img, 0, 0);
  });
})();
const WIPES = [];
const STREAKS = [];
