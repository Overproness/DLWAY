// The trailer, scene by scene. Times are seconds; at 120 BPM a beat is 0.5 s,
// so every cut and hit below sits on the beat grid.

const K = (p, z, o = {}) => Object.assign({ x: p.x, y: p.y, z, rx: 0, ry: 0, rz: 0 }, o);
const MID = { x: 960, y: 540 };

function camera(s, lt, t, keys, amp = 0.6, hits = []) {
  const c = kf(lt, keys);
  const d = drift(t, amp, s.start);
  const sh = shake(lt, hits);
  look(s, Object.assign({}, c, { ox: d.x + sh.x, oy: d.y + sh.y, rz: (c.rz || 0) + d.r }));
}
function moveIn(s, lt, { dx = 0, dy = 0, dur = 0.16, blur = 28, scale = 1 } = {}) {
  if (lt >= dur) return;
  const k = Ease.outCubic(clamp(lt / dur));
  s.root.style.transform = `translate(${dx * (1 - k)}px,${dy * (1 - k)}px) scale(${lerp(scale, 1, k)})`;
  s.root.style.filter = `blur(${(1 - k) * blur}px)`;
}
function moveOut(s, lt, start, { dx = 0, dy = 0, dur = 0.15, blur = 28, scale = 1 } = {}) {
  if (lt < start) return;
  const k = Ease.inCubic(prog(lt, start, start + dur));
  s.root.style.transform = `translate(${dx * k}px,${dy * k}px) scale(${lerp(1, scale, k)})`;
  s.root.style.filter = `blur(${k * blur}px)`;
}
function particles(parent, n, seed) {
  const r = mulberry32(seed);
  const ps = [];
  for (let i = 0; i < n; i++) {
    const size = 1.5 + r() * 3;
    const el = h('div', { class: 'abs', style: { width: size + 'px', height: size + 'px', borderRadius: '50%', background: r() < 0.5 ? '#c9b3ff' : '#f0b8ff' } });
    el.p = { x: r() * 1920, y: r() * 1080, sp: 20 + r() * 60, o: 0.15 + r() * 0.55, ph: r() * 6 };
    parent.append(el); ps.push(el);
  }
  return t => ps.forEach(el => {
    const { x, y, sp, o, ph } = el.p;
    el.style.transform = `translate(${x + Math.sin(t * 0.6 + ph) * 20}px,${((y - t * sp) % 1080 + 1080) % 1080}px)`;
    el.style.opacity = o * (0.6 + 0.4 * Math.sin(t * 2 + ph));
  });
}
function scrim(s) { s.over.prepend(h('div', { class: 'scrim' })); }

// =====================================================================
// 1. Cold open: the scattered stack (0 – 7.8)
// =====================================================================
scene('open', 0, 7.8, s => {
  const S = s.start;
  const lbl = (t, c = '#6f6c82', mt = 0) => h('div', { class: 'mono', style: { fontSize: '13px', color: c, marginTop: mt + 'px' } }, t);
  const row = (ic, a, b) => h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', height: '38px', borderBottom: '1px solid #24222f', fontSize: '15px', color: '#cfccdc' } }, icon(ic, 16, '#8d8a9c'), h('span', { style: { flex: 1 } }, a), h('span', { class: 'mono', style: { fontSize: '13px', color: '#6f6c82' } }, b));
  const BODY = {
    nb: () => [lbl('In [14]:'), h('div', { class: 'bar', style: { width: '78%' } }), h('div', { class: 'bar', style: { width: '52%' } }),
      lbl('In [15]:', '#6f6c82', 14), h('div', { class: 'bar', style: { width: '64%' } }), h('div', { class: 'bar', style: { width: '86%' } }),
      lbl("FileNotFoundError: 'data_v2.csv'", '#f87171', 12)],
    pipe: () => [h('svg', { width: 410, height: 200 },
      ...[[10, 75], [160, 20], [160, 130], [300, 75]].map(([x, y]) => h('rect', { x, y, width: 100, height: 46, rx: 8, fill: '#23212f', stroke: '#3d3a52' })),
      ...['M110 98 C135 98 135 43 160 43', 'M110 98 C135 98 135 153 160 153', 'M260 43 C280 43 280 98 300 98', 'M260 153 C280 153 280 98 300 98'].map(d => h('path', { d, stroke: '#4d4964', fill: 'none', 'stroke-width': 2 })))],
    dash: () => [h('svg', { width: 430, height: 230 },
      ...[60, 120, 90, 160, 130, 190, 150].map((v, i) => h('rect', { x: 20 + i * 56, y: 215 - v, width: 36, height: v, rx: 4, fill: i % 2 ? '#e9b949' : '#3fb8a8' })))],
    list: () => [row('download', 'telco-churn.csv', '977 KB'), row('download', 'telco-churn-v2.csv', '1.1 MB'), row('download', 'churn_clean_final.csv', '940 KB'), row('download', 'churn (1).csv', '977 KB')],
    hf: () => [row('box', 'bert-base-uncased', '440 MB'), row('box', 'distilbert-sst2', '268 MB'), row('box', 'tabular-churn-clf', '12 MB')],
    csv: () => [h('div', { class: 'mono', style: { fontSize: '13px', lineHeight: '26px', color: '#8f8ca0', whiteSpace: 'pre' } },
      'id,tenure,charges,churn\n7590,1,29.85,No\n5575,34,56.95,No\n3668,2,53.85,Yes\n7795,45,42.30,No\n9237,2,70.70,Yes\n9305,8,99.65,Yes')],
    bill: () => [h('div', { style: { fontSize: '44px', fontWeight: 650, color: '#f4f2fb' } }, '$2.48', h('span', { style: { fontSize: '20px', color: '#8d8a9c' } }, ' / hr')),
      h('div', { class: 'mono', style: { fontSize: '14px', color: '#8d8a9c', marginTop: '6px' } }, 'GPU instance · running 3h 12m'),
      h('div', { class: 'mono', style: { fontSize: '15px', color: '#fbbf24', marginTop: '18px' } }, '$7.94 so far this session')],
    dc: () => [h('div', { style: { display: 'flex', gap: '16px', alignItems: 'flex-start' } },
      h('div', { style: { width: '46px', height: '46px', borderRadius: '12px', background: 'rgba(248,113,113,.14)', display: 'grid', placeItems: 'center' } }, icon('wifi-off', 24, '#f87171')),
      h('div', null, h('div', { style: { fontSize: '22px', fontWeight: 650, color: '#fecaca' } }, 'Runtime disconnected'),
        h('div', { style: { fontSize: '15px', color: '#b3afc2', marginTop: '6px', lineHeight: '22px' } }, 'Your session timed out. Variables and outputs were lost.'),
        h('div', { style: { display: 'flex', gap: '10px', marginTop: '14px' } }, h('span', { class: 'btn ghost', style: { height: '30px', fontSize: '14px' } }, 'Reconnect'))))],
  };
  const SPECS = [
    { t: 0.05, x: 470, y: 290, w: 470, h: 290, z: -120, r: -6, title: 'analysis.ipynb', ic: 'notebook-pen', body: 'nb' },
    { t: 0.5, x: 1480, y: 270, w: 440, h: 260, z: -60, r: 5, title: 'pipeline_tool', ic: 'workflow', body: 'pipe' },
    { t: 1.0, x: 1450, y: 820, w: 460, h: 290, z: 0, r: -4, title: 'report_final_v2.pbix', ic: 'chart-column', body: 'dash' },
    { t: 1.5, x: 450, y: 820, w: 450, h: 230, z: -160, r: 4, title: 'Downloads', ic: 'download', body: 'list' },
    { t: 2.0, x: 960, y: 150, w: 430, h: 180, z: -280, r: -2, title: 'model hub · browser tab', ic: 'globe', body: 'hf' },
    { t: 2.5, x: 150, y: 560, w: 360, h: 250, z: -320, r: 8, title: 'export_v3_FINAL.csv', ic: 'file-spreadsheet', body: 'csv' },
    { t: 3.0, x: 1770, y: 560, w: 380, h: 220, z: -220, r: -7, title: 'Cloud GPU · billing', ic: 'cpu', body: 'bill' },
    { t: 5.0, x: 960, y: 880, w: 580, h: 180, z: 90, r: 2, title: 'Notebook runtime', ic: 'triangle-alert', body: 'dc' },
  ];
  const wins = SPECS.map(sp => {
    const el = h('div', { class: 'mw', style: { left: sp.x - sp.w / 2 + 'px', top: sp.y - sp.h / 2 + 'px', width: sp.w + 'px', height: sp.h + 'px' } },
      h('div', { class: 'mw-bar' }, h('div', { class: 'lights' }, h('i'), h('i'), h('i')), icon(sp.ic, 15, '#8d8a9c'), sp.title),
      h('div', { class: 'mw-body' }, BODY[sp.body]()));
    if (sp.body === 'dc') { el.style.borderColor = 'rgba(248,113,113,.55)'; el.style.boxShadow = '0 40px 90px rgba(0,0,0,.6), 0 0 60px rgba(248,113,113,.25)'; }
    s.cam.append(el);
    sfx(sp.body === 'dc' ? 'error' : 'pop', S + sp.t);
    return { el, sp };
  });

  const cap = h('div', { class: 'abs mono', style: { left: 0, right: 0, top: '70px', textAlign: 'center', fontSize: '20px', letterSpacing: '.32em', color: '#a2a1a6' } }, 'A TYPICAL ML WORKFLOW');
  const glowBack = h('div', { class: 'abs', style: { left: '160px', top: '330px', width: '1600px', height: '420px', background: 'radial-gradient(ellipse 50% 50% at 50% 50%, rgba(12,11,16,.95), rgba(12,11,16,.7) 55%, rgba(12,11,16,0) 100%)' } });
  const mkLine = (color) => h('div', { class: 'abs', style: { left: 0, right: 0, top: '466px', textAlign: 'center', fontSize: '128px', fontWeight: 650, letterSpacing: '-.04em', lineHeight: '150px', color, whiteSpace: 'nowrap' } });
  const lineR = mkLine('#ff2d6f'), lineB = mkLine('#2de2ff'), line = mkLine('#FCFBFF');
  lineR.style.mixBlendMode = lineB.style.mixBlendMode = 'screen';
  s.over.append(glowBack, cap, lineR, lineB, line);

  const LINES = [[1.0, 'Notebook', 'here.'], [2.0, 'Dashboards', 'there.'], [3.0, 'Data', 'everywhere.'], [4.0, 'GPUs', 'by the hour.'], [5.0, 'Session', 'expired.']];
  LINES.forEach(([t]) => sfx('slam', S + t));
  sfx('glitch', S + 5.0, { dur: 1.0 });
  sfx('suck', S + 6.0, { dur: 0.5 });
  sfx('riser', S + 6.0, { dur: 1.8 });
  sfx('ping', S + 6.5);
  flash(S + 6.5, 0.22, 0.25, '#e3d4ff');
  const slams = LINES.map(l => l[0]);
  let shown = -1;
  const setLine = i => {
    for (const el of [line, lineR, lineB]) {
      el.textContent = '';
      if (i < 0) continue;
      const [, a, b] = LINES[i];
      const last = i === 4;
      el.append(a + ' ', h('span', { class: el === line && !last ? 'grad' : '' }, b));
      if (el === line) el.style.color = last ? '#ff8a96' : '#FCFBFF';
    }
  };

  const dot = h('div', { class: 'abs', style: { left: '953px', top: '533px', width: '14px', height: '14px', borderRadius: '50%', background: '#fff', boxShadow: '0 0 40px 18px rgba(222,110,254,.8)' } });
  const q1 = words('What if it all', ''), q2 = words('lived in', '');
  const q2b = words('one tab?', 'grad');
  const qWrap = h('div', { class: 'abs', style: { left: 0, right: 0, top: '380px', textAlign: 'center', fontSize: '112px', fontWeight: 650, letterSpacing: '-.035em', lineHeight: '140px' } },
    h('div', null, q1), h('div', null, q2, ' ', q2b));
  s.over.append(dot, qWrap);

  return (lt, t) => {
    const collapse = Ease.inExpo(prog(lt, 6.0, 6.5));
    camera(s, lt, t, [[0, K(MID, 0.9, { ry: -7, rz: -1.2 })], [6.0, K(MID, 1.07, { ry: 5, rz: 1.2 }), Ease.linear]], 0.8, slams);
    const f = Math.floor(t * 30);
    const glitch = lt >= 5.0 && lt < 6.0;
    wins.forEach(({ el, sp }, i) => {
      const p = popIn(lt, sp.t, { from: 0.55, dy: 40 });
      let jx = 0, jy = 0;
      if (glitch && hash(f * 13 + i) > 0.55) { jx = (hash(f * 7 + i) - 0.5) * 30; jy = (hash(f * 3 + i) - 0.5) * 12; }
      const cx = lerp(0, 960 - sp.x, collapse), cy = lerp(0, 540 - sp.y, collapse);
      const sc = p.s * (1 - collapse * 0.97);
      el.style.transform = `translate3d(${cx + jx}px,${cy + jy + p.y}px,${sp.z * (1 - collapse)}px) rotate(${sp.r + collapse * (i % 2 ? 50 : -50)}deg) scale(${sc})`;
      el.style.opacity = lt < sp.t ? 0 : p.o * (1 - prog(lt, 6.4, 6.5));
      el.style.filter = collapse > 0.02 ? `blur(${collapse * 18}px)` : 'none';
    });
    pose(cap, Object.assign(riseIn(lt, 0.15, 0.6, 20), { o: clamp((lt - 0.15) / 0.3) * (1 - prog(lt, 0.85, 1.0)) }));

    let i = -1;
    for (let k = 0; k < LINES.length; k++) if (lt >= LINES[k][0]) i = k;
    if (lt >= 6.5) i = -1;
    if (i !== shown) { setLine(i); shown = i; }
    glowBack.style.opacity = i >= 0 ? 1 : 0;
    if (i >= 0) {
      const t0 = LINES[i][0];
      const k = Ease.outExpo(prog(lt, t0, t0 + 0.32));
      const sc = (1 + 0.2 * (1 - k)) * (1 - collapse * 0.9);
      pose(line, { s: sc, o: clamp((lt - t0) / 0.05) * (1 - prog(lt, 6.3, 6.45)), blur: (1 - Ease.outExpo(prog(lt, t0, t0 + 0.2))) * 16 + collapse * 10 });
      if (glitch) {
        const a = (hash(f * 5) - 0.5) * 36 * (1 - prog(lt, 5.6, 6.0)), b = (hash(f * 11) - 0.5) * 8;
        pose(lineR, { x: a, y: b, s: sc, o: 0.85 }); pose(lineB, { x: -a, y: -b, s: sc, o: 0.85 });
        line.style.clipPath = hash(f * 17) > 0.6 ? `inset(${hash(f) * 60}% 0 ${hash(f + 1) * 30}% 0)` : 'none';
      } else { lineR.style.opacity = lineB.style.opacity = 0; line.style.clipPath = 'none'; }
    }
    const dk = prog(lt, 6.42, 6.7);
    pose(dot, { s: dk < 0.3 ? lerp(0.2, 2.2, dk / 0.3) : lerp(2.2, 0, (dk - 0.3) / 0.7), o: dk > 0 && dk < 1 ? 1 : 0 });
    qWrap.style.opacity = lt >= 6.55 ? 1 - prog(lt, 7.62, 7.78) : 0;
    wordsIn(q1, lt, 6.55, 0.07);
    wordsIn(q2, lt, 7.0, 0.07);
    wordsIn(q2b, lt, 7.14, 0.07);
    pose(qWrap, { s: lerp(1, 1.06, prog(lt, 6.55, 7.8)) });
  };
});

// =====================================================================
// 2. Logo reveal (7.8 – 11.1); the drop lands at 8.0
// =====================================================================
scene('logo', 7.8, 11.1, s => {
  const S = s.start, HIT = 0.2;
  const black = h('div', { class: 'abs', style: { inset: 0, background: '#000' } });
  const bigSym = h('div', { class: 'abs', style: { left: '1010px', top: '-160px', opacity: 0.12 } }, symbol(1500, [[0, '#6234EA'], [1, '#B92FE3']]));
  const glow = h('div', { class: 'abs', style: { left: '260px', top: '140px', width: '1400px', height: '700px', background: 'radial-gradient(ellipse 50% 50% at 50% 50%, rgba(124,72,249,.45), rgba(124,72,249,0) 70%)' } });
  const pl = h('div', { class: 'abs', style: { inset: 0 } });
  const tickP = particles(pl, 70, 3);
  const wm = wordmark(1100);
  const wmEl = h('div', { class: 'abs', style: { left: (960 - 550) + 'px', top: (490 - wm.height / 2) + 'px' } }, wm.svg);
  const ring = h('div', { class: 'abs', style: { left: '760px', top: '290px', width: '400px', height: '400px', borderRadius: '50%', border: '3px solid rgba(222,110,254,.9)', boxSizing: 'border-box' } });
  const intro = h('div', { class: 'abs mono', style: { left: 0, right: 0, top: '268px', textAlign: 'center', fontSize: '22px', letterSpacing: '.42em', color: '#a2a1a6' } }, 'INTRODUCING');
  const tag = words('Deep Learning, Your Way.');
  const tagEl = h('div', { class: 'abs', style: { left: 0, right: 0, top: '676px', textAlign: 'center', fontSize: '56px', fontWeight: 500, letterSpacing: '-.02em', color: '#e6e3f0' } }, tag);
  s.cam.append(bigSym, glow, pl, ring, wmEl, intro, tagEl);
  s.over.append(black);
  sfx('impact', S + HIT, { size: 1 });
  flash(S + HIT, 0.5, 0.3, '#efe6ff');
  sfx('whoosh', S + 0.75);
  sfx('shimmer', S + 1.45);
  sfx('zoom', S + 2.7, { dur: 0.5 });
  const ACX = -104.14; // Λ centre to wordmark centre, in logo units
  const focus = { x: 410 + 336 * wm.unit, y: 490 - wm.height / 2 + 82 * wm.unit };

  return (lt, t) => {
    black.style.opacity = lt < HIT ? 1 : 0;
    const zk = Ease.inExpo(prog(lt, 2.75, 3.3));
    const base = { x: lerp(960, focus.x, Ease.inOutCubic(prog(lt, 2.6, 3.1))), y: lerp(540, focus.y, Ease.inOutCubic(prog(lt, 2.6, 3.1))) };
    camera(s, lt, t, [[HIT, K(MID, 1.0)], [2.75, K(MID, 1.06)]], 0.5, [HIT]);
    if (lt > 2.6) look(s, { x: base.x, y: base.y, z: lerp(1.06, 32, zk) });
    s.root.style.filter = zk > 0.01 ? `blur(${zk * 10}px)` : 'none';

    const a = lt - HIT;
    // Λ: slams in big at centre, then flies to its slot as the letters arrive
    const slam = Ease.outExpo(prog(a, 0, 0.35));
    const fly = Ease.inOutExpo(prog(a, 0.55, 1.1));
    partPose(wm.parts.A, { x: lerp(ACX, 0, fly), s: lerp(lerp(3.6, 2.3, slam), 1, fly), o: a >= 0 ? 1 : 0 });
    const L = [['W', 0.78, 70], ['L', 0.86, 110], ['D', 0.94, 150], ['Y', 0.8, -80]];
    for (const [k, t0, dx] of L) {
      const e = Ease.outExpo(prog(a, t0, t0 + 0.55));
      partPose(wm.parts[k], { x: dx * (1 - e), o: clamp((a - t0) / 0.15) });
    }
    const gl = a < 0 ? 0 : lerp(70, 16, Ease.outCubic(prog(a, 0, 1.4)));
    wm.svg.style.filter = gl > 0 ? `drop-shadow(0 0 ${gl.toFixed(1)}px rgba(184,74,235,.85))` : 'none';
    const rk = prog(a, 0, 0.6);
    pose(ring, { s: lerp(0.4, 3.2, Ease.outCubic(rk)), o: rk > 0 && rk < 1 ? (1 - rk) * 0.9 : 0 });
    const beat = Math.max(0, 1 - ((lt + 0.0) % 0.5) / 0.5);
    glow.style.opacity = a < 0 ? 0 : 0.75 + 0.25 * beat;
    pose(bigSym, { y: -t * 6, s: 1 + a * 0.02, o: a < 0 ? 0 : 0.12 });
    tickP(t);
    pl.style.opacity = a < 0 ? 0 : 1;
    pose(intro, Object.assign(riseIn(a, 0.9, 0.6, 16), {}));
    if (a < 0.9) intro.style.opacity = 0;
    wordsIn(tag, a, 1.25, 0.09, 0.6);
  };
});

// =====================================================================
// 3. Browser + Data Hub (11.0 – 16.15)
// =====================================================================
scene('hub', 11.0, 16.15, s => {
  const S = s.start;
  const A = appWindow(s, { active: 'data', crumb: 'Data Hub', url: '' });
  const caret = h('span', { class: 'caret' });
  const loadBar = h('div', { class: 'abs', style: { left: 0, top: 0, height: '3px', background: 'linear-gradient(90deg,#9A6CFF,#DE6EFE)', boxShadow: '0 0 12px #B84AEB', zIndex: 5 } });
  A.app.append(loadBar);
  const ct = A.content;
  const title = box(40, 24, 900, null);
  title.append(h('div', { class: 'h1' }, 'Data Hub'), h('div', { class: 'cs', style: { fontSize: '16px', marginTop: '4px' } }, 'Bring data in from files, databases, Kaggle and Hugging Face'));
  const kBadge = (sz = 22) => h('span', { style: { width: sz + 'px', height: sz + 'px', borderRadius: '6px', background: '#20BEFF', color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: sz * 0.62 + 'px' } }, 'k');
  const hfBadge = (sz = 22) => h('span', { style: { width: sz + 'px', height: sz + 'px', borderRadius: '6px', background: '#FFD21E', color: '#3b2a00', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: sz * 0.42 + 'px' } }, 'HF');
  const tabs = box(40, 96, 1200, 34, { display: 'flex', gap: '10px' });
  tabs.append(h('span', { class: 'chip' }, icon('file-spreadsheet', 15), 'Files'), h('span', { class: 'chip' }, icon('database', 15), 'Databases'), h('span', { class: 'chip' }, icon('globe', 15), 'URL'),
    h('span', { class: 'chip pur' }, kBadge(18), 'Kaggle'), h('span', { class: 'chip pur' }, hfBadge(18), 'Hugging Face'));
  const qText = h('span', { style: { color: '#f1eff9' } });
  const search = box(40, 146, 1000, 60, { borderRadius: '12px', border: '1px solid #3a3550', background: '#121119', display: 'flex', alignItems: 'center', gap: '14px', padding: '0 18px', boxSizing: 'border-box', fontSize: '20px', boxShadow: '0 0 0 4px rgba(154,108,255,.12)' });
  const ph = h('span', { style: { color: '#5f5c70' } }, 'Search datasets on Kaggle and Hugging Face');
  search.append(icon('search', 22, '#9A6CFF'), qText, ph);
  const resCount = box(1066, 166, 300, 30, { fontSize: '16px', color: '#8d8a9c' }); resCount.textContent = '3 results';

  const CARDS = [
    { badge: kBadge(34), name: 'Telco Customer Churn', by: 'blastchar · Kaggle', chips: ['7,043 rows', '21 columns', 'CSV · 977 KB'], primary: true },
    { badge: hfBadge(34), name: 'telecom-churn', by: 'datasets · Hugging Face', chips: ['3,333 rows', '20 columns', 'Parquet'] },
    { badge: h('span', { style: { width: '34px', height: '34px', borderRadius: '8px', background: '#26233a', display: 'grid', placeItems: 'center' } }, icon('hard-drive', 19, '#c8b6ff')), name: 'churn_q3_export.xlsx', by: 'This device · 1.4 MB', chips: ['5,112 rows', '18 columns', 'Excel'] },
  ];
  const cards = CARDS.map((c, i) => {
    const el = box(40 + i * 493, 232, 470, 178, {}, 'card');
    const btnLbl = h('span', null, 'Import');
    const btnIc = h('span', null, icon('download', 16));
    const prog0 = h('div', { class: 'abs', style: { left: 0, top: 0, bottom: 0, width: '0%', background: 'rgba(255,255,255,.22)' } });
    const btn = h('div', { class: c.primary ? 'btn abs' : 'btn ghost abs', style: { right: '20px', bottom: '18px', width: '132px', overflow: 'hidden' } }, prog0, btnIc, btnLbl);
    el.append(
      h('div', { class: 'abs', style: { left: '22px', top: '22px', display: 'flex', gap: '14px', alignItems: 'center' } }, c.badge,
        h('div', null, h('div', { style: { fontSize: '21px', fontWeight: 650, color: '#f1eff9' } }, c.name), h('div', { class: 'mono', style: { fontSize: '14px', color: '#8d8a9c', marginTop: '3px' } }, c.by))),
      h('div', { class: 'abs', style: { left: '22px', top: '90px', display: 'flex', gap: '8px' } }, ...c.chips.map(x => h('span', { class: 'chip mono', style: { fontSize: '13px', height: '26px' } }, x))),
      btn);
    el.btn = btn; el.lbl = btnLbl; el.ic = btnIc; el.prog = prog0;
    return el;
  });

  // data grid
  const COLS = [['customerID', 'str', 170], ['gender', 'cat', 110], ['tenure', 'int', 100], ['Contract', 'cat', 190], ['PaymentMethod', 'cat', 290], ['MonthlyCharges', 'float', 180], ['TotalCharges', 'float', 160], ['Churn', 'bool', 100]];
  const ROWS = [
    ['7590-VHVEG', 'Female', '1', 'Month-to-month', 'Electronic check', '29.85', '29.85', 'No'],
    ['5575-GNVDE', 'Male', '34', 'One year', 'Mailed check', '56.95', '1889.50', 'No'],
    ['3668-QPYBK', 'Male', '2', 'Month-to-month', 'Mailed check', '53.85', '108.15', 'Yes'],
    ['7795-CFOCW', 'Male', '45', 'One year', 'Bank transfer (automatic)', '42.30', '1840.75', 'No'],
    ['9237-HQITU', 'Female', '2', 'Month-to-month', 'Electronic check', '70.70', '151.65', 'Yes'],
    ['9305-CDSKC', 'Female', '8', 'Month-to-month', 'Electronic check', '99.65', '820.50', 'Yes'],
  ];
  const table = box(40, 434, 1456, 350, { overflow: 'hidden' }, 'card');
  const rowsCount = h('span', null, '0');
  table.append(h('div', { class: 'abs', style: { left: '24px', top: '18px', right: '24px', display: 'flex', alignItems: 'center', gap: '10px' } },
    icon('file-spreadsheet', 19, '#c8b6ff'), h('span', { class: 'ct' }, 'telco_customer_churn.csv'), h('div', { style: { flex: 1 } }),
    h('span', { class: 'chip mono' }, rowsCount, ' rows'), h('span', { class: 'chip mono' }, '21 columns'), h('span', { class: 'chip pur' }, icon('zap', 15), 'DuckDB · in your browser')));
  let x = 24;
  const headRow = h('div', { class: 'abs', style: { left: 0, right: 0, top: '62px', height: '52px', borderTop: '1px solid #24222f', borderBottom: '1px solid #24222f', background: '#16151e' } });
  COLS.forEach(([n, ty, w]) => {
    headRow.append(h('div', { class: 'abs', style: { left: x + 'px', top: '8px', width: w + 'px' } }, h('div', { style: { fontSize: '15px', fontWeight: 600, color: '#e3e0ee' } }, n), h('div', { class: 'mono', style: { fontSize: '11.5px', color: ty === 'float' || ty === 'int' ? '#7dd3fc' : ty === 'bool' ? '#f0abfc' : '#a78bfa' } }, ty)));
    x += w;
  });
  table.append(headRow);
  const rowEls = ROWS.map((r, ri) => {
    const el = h('div', { class: 'abs', style: { left: 0, right: 0, top: 114 + ri * 39 + 'px', height: '39px', borderBottom: '1px solid #1f1d29' } });
    let cx = 24;
    r.forEach((v, ci) => {
      const w = COLS[ci][2];
      const isChurn = ci === 7;
      el.append(h('div', { class: 'abs mono', style: { left: cx + 'px', top: '9px', width: w + 'px', fontSize: '14.5px', color: isChurn ? (v === 'Yes' ? '#f0abfc' : '#7c7990') : ci === 0 ? '#9d9ab0' : '#d7d4e3' } }, v));
      cx += w;
    });
    table.append(el);
    return el;
  });
  ct.append(title, tabs, search, resCount, ...cards, table);

  const cursor = makeCursor(s.cam);
  const ADDR = 'dlway.org';
  typeSfx(ADDR, S + 0.3, 15);
  sfx('enter', S + 1.0);
  sfx('swell', S + 1.05);
  typeSfx('customer churn', S + 2.05, 18);
  [2.85, 2.95, 3.05].forEach(t0 => sfx('pop', S + t0, { soft: 1 }));
  sfx('click', S + 3.5);
  sfx('success', S + 3.85);
  sfx('cascade', S + 3.95);
  sfx('whoosh', S + 5.0);
  const chap = chapter(s, '01', 'Ingest', 'Files, databases, Kaggle and Hugging Face');
  scrim(s);
  const capEl = h('div', { class: 'abs', style: { left: 0, right: 0, top: '968px', textAlign: 'center', fontSize: '40px', fontWeight: 600, letterSpacing: '-.02em' } }, 'Open a browser tab. ', h('span', { class: 'grad' }, 'Nothing to install.'));
  s.over.append(capEl);
  const purple = h('div', { class: 'abs', style: { inset: 0, background: 'linear-gradient(120deg,#B84AEB,#DE6EFE)' } });
  s.over.append(purple);

  const q = C(560, 176), imp = C(40 + 470 - 20 - 66, 232 + 178 - 18 - 17);
  return (lt, t) => {
    purple.style.opacity = 1 - Ease.outCubic(prog(lt, 0, 0.35));
    camera(s, lt, t, [
      [0, K(MID, 1.55, { rx: 0 })],
      [0.7, K({ x: 960, y: 560 }, 0.9, { rx: 0 }), Ease.outExpo],
      [1.95, K({ x: 960, y: 560 }, 0.92)],
      [2.6, K({ x: q.x, y: q.y + 70 }, 1.6), Ease.inOutQuart],
      [2.95, K({ x: q.x - 40, y: q.y + 90 }, 1.62)],
      [3.45, K({ x: imp.x + 60, y: imp.y - 40 }, 1.55)],
      [3.8, K({ x: imp.x + 80, y: imp.y - 20 }, 1.55)],
      [4.35, K(C(760, 560), 1.12, { rx: 8 }), Ease.inOutQuart],
      [5.15, K(C(760, 540), 1.2, { rx: 4 })],
    ], 0.5);
    if (lt < 0.5) s.root.style.filter = `blur(${(1 - Ease.outCubic(lt / 0.5)) * 12}px)`;
    moveOut(s, lt, 5.0, { dx: -900 });

    // address bar
    if (lt < 1.0) typeText(A.addrText, ADDR, lt, 0.3, 15, caret);
    else A.addrText.textContent = 'dlway.org/studio';
    loadBar.style.width = Ease.outCubic(prog(lt, 1.0, 1.35)) * 100 + '%';
    loadBar.style.opacity = 1 - prog(lt, 1.35, 1.5);
    // studio loads
    [...A.rail.children].forEach((el, i) => pose(el, riseIn(lt, 1.08 + i * 0.022, 0.4, 14, 0)));
    pose(A.head, riseIn(lt, 1.12, 0.4, 10, 0));
    pose(title, riseIn(lt, 1.18, 0.5, 20, 0));
    pose(tabs, riseIn(lt, 1.24, 0.5, 20, 0));
    pose(search, riseIn(lt, 1.3, 0.5, 20, 0));
    pose(resCount, { o: lt > 2.85 ? 1 : 0 });
    const n = typeText(qText, 'customer churn', lt, 2.05, 18);
    if (lt > 1.3 && lt < 3.4 && Math.floor(lt * 3) % 2 === 0) qText.append(caret);
    ph.style.display = n > 0 || lt > 2.05 ? 'none' : '';
    cards.forEach((c, i) => {
      const p = popIn(lt, 2.85 + i * 0.1, { from: 0.85, dy: 30 });
      pose(c, Object.assign(p, { o: lt < 2.85 + i * 0.1 ? 0 : p.o }));
    });
    const c0 = cards[0];
    const pk = prog(lt, 3.5, 3.85);
    c0.prog.style.width = pk * 100 + '%';
    c0.prog.style.opacity = lt < 3.85 ? 1 : 0;
    c0.lbl.textContent = lt < 3.5 ? 'Import' : lt < 3.85 ? 'Importing' : 'Imported';
    if (lt >= 3.85 && !c0.done) { c0.ic.replaceChildren(icon('check', 16)); c0.done = true; }
    if (lt < 3.85 && c0.done) { c0.ic.replaceChildren(icon('download', 16)); c0.done = false; }
    c0.btn.style.background = lt >= 3.85 ? 'linear-gradient(120deg,#16a34a,#22c55e)' : '';
    c0.style.boxShadow = lt > 3.45 ? `0 0 0 2px rgba(154,108,255,${0.7 * (1 - prog(lt, 4.2, 4.6))})` : 'none';

    pose(table, Object.assign(riseIn(lt, 3.85, 0.5, 80, 6), { o: lt < 3.85 ? 0 : clamp((lt - 3.85) / 0.15) }));
    rowEls.forEach((r, i) => pose(r, Object.assign(riseIn(lt, 3.98 + i * 0.045, 0.35, 16, 0), { o: lt < 3.98 + i * 0.045 ? 0 : clamp((lt - 3.98 - i * 0.045) / 0.12) })));
    rowsCount.textContent = fmt(Math.round(7043 * Ease.outCubic(prog(lt, 3.95, 4.5))));

    cursor.update(lt, [[1.9, q.x - 260, q.y + 6], [2.95, q.x - 250, q.y + 10], [3.45, imp.x, imp.y, Ease.inOutQuart], [3.9, imp.x + 10, imp.y + 4], [4.5, imp.x + 380, imp.y + 160]], { clicks: [3.5], vis: [1.9, 4.6] });
    pose(capEl, Object.assign(riseIn(lt, 0.45, 0.6, 24), { o: clamp((lt - 0.45) / 0.2) * (1 - prog(lt, 1.85, 2.05)) }));
    chap(lt, 2.2, 5.0);
  };
});
