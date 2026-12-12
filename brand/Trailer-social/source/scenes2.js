// Product tour, second half: PrepFlow, Model Builder, training, dashboards,
// deployment, Copilot, then the montage, the promises and the end card.

function nodeEl(x, y, ic, t, sub) {
  const el = box(x, y, null, null, {}, 'node');
  el.append(h('div', { class: 'nt' }, h('span', { class: 'ic' }, icon(ic, 16)), t), h('div', { class: 'ns' }, sub),
    h('div', { class: 'port', style: { left: '-6px' } }), h('div', { class: 'port', style: { right: '-6px' } }));
  return el;
}
function bez(p0, p1, p2, p3, u) {
  const v = 1 - u;
  return [v * v * v * p0[0] + 3 * v * v * u * p1[0] + 3 * v * u * u * p2[0] + u * u * u * p3[0], v * v * v * p0[1] + 3 * v * v * u * p1[1] + 3 * v * u * u * p2[1] + u * u * u * p3[1]];
}
function lnode({ x, y, color, t, p, sh }) {
  const pEl = h('span', { class: 'lp' }, p), shEl = h('span', { class: 'ls' }, sh);
  const el = box(x, y, null, null, {}, 'lnode');
  el.append(h('div', { class: 'stripe', style: { background: color } }), h('span', { class: 'lt' }, t), pEl, shEl);
  el.pEl = pEl; el.shEl = shEl;
  return el;
}
function codeLine(tokens) {
  const el = h('span');
  for (const tk of tokens) {
    if (typeof tk === 'string') el.append(tk);
    else { const sp = h('span', { class: tk[0] }, tk[1]); if (tk[2]) el[tk[2]] = sp; el.append(sp); }
  }
  return el;
}

// =====================================================================
// 4. PrepFlow (16.0 – 19.15)
// =====================================================================
scene('prep', 16.0, 19.15, s => {
  const S = s.start;
  const A = appWindow(s, { active: 'prepflow', crumb: 'PrepFlow', right: [h('span', { class: 'chip' }, icon('code', 15), 'pandas code')] });
  const ct = A.content;
  const pal = box(0, 0, 232, 804, { background: '#0f0e15', borderRight: '1px solid #211f2b' });
  pal.append(h('div', { class: 'abs ct', style: { left: '22px', top: '22px' } }, 'Steps'));
  const STEPS = [['wand-sparkles', 'Impute'], ['sliders-horizontal', 'Scale'], ['activity', 'Outliers'], ['hash', 'Encode'], ['filter', 'Filter rows'], ['layers', 'Split']];
  const palItems = STEPS.map(([ic, n], i) => {
    const el = box(18, 64 + i * 52, 196, 42, { borderRadius: '10px', border: '1px solid #262433', background: '#15141c', display: 'flex', alignItems: 'center', gap: '10px', padding: '0 12px', boxSizing: 'border-box', fontSize: '16px', color: '#d6d3e4' });
    el.append(icon(ic, 17, '#b69cff'), n); pal.append(el); return el;
  });
  const canvas = box(232, 0, 1304, 804, {}, 'dotgrid');
  const toolbar = box(1250, 18, 260, 36, { display: 'flex', justifyContent: 'flex-end', gap: '10px' });
  toolbar.append(h('span', { class: 'btn', style: { height: '34px' } }, icon('play', 15), 'Run flow'));
  const NODES = [
    [290, 330, 'database', 'telco_churn.csv', '7,043 × 21'],
    [540, 190, 'wand-sparkles', 'Impute missing', 'TotalCharges · median'],
    [790, 330, 'sliders-horizontal', 'Scale features', 'standard · 3 cols'],
    [1040, 190, 'activity', 'Detect outliers', 'isolation forest'],
    [1290, 330, 'hash', 'Encode', 'one-hot · 4 cols'],
  ];
  const nodes = NODES.map(([x, y, ic, t, sub]) => nodeEl(x, y, ic, t, sub));
  const edgeSvg = h('svg', { class: 'abs', width: 1536, height: 804, style: { left: 0, top: 0, overflow: 'visible' } });
  const edges = [];
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = NODES[i], [bx, by] = NODES[i + 1];
    const p0 = [ax + 210, ay + 43], p3 = [bx, by + 43], p1 = [p0[0] + 70, p0[1]], p2 = [p3[0] - 70, p3[1]];
    const path = h('path', { d: `M${p0} C${p1} ${p2} ${p3}`, stroke: '#8f73ff', 'stroke-width': 2.5, fill: 'none', pathLength: 1, 'stroke-dasharray': '1 1' });
    const dots = [0, 1].map(() => h('circle', { r: 4.5, fill: '#DE6EFE' }));
    edgeSvg.append(path, ...dots);
    edges.push({ path, dots, pts: [p0, p1, p2, p3] });
  }
  const glowRing = box(1040 - 8, 190 - 8, 226, 102, { borderRadius: '18px', border: '2px solid #DE6EFE', boxSizing: 'border-box' });
  ct.append(canvas, edgeSvg, pal, toolbar, ...nodes, glowRing);

  // inspector
  const ins = box(1536 - 500, 18, 482, 768, { background: '#121119', boxShadow: '-30px 0 80px rgba(0,0,0,.55)' }, 'card');
  ins.append(h('div', { class: 'abs', style: { left: '24px', top: '22px', display: 'flex', gap: '12px', alignItems: 'center' } },
    h('span', { style: { width: '38px', height: '38px', borderRadius: '10px', background: 'rgba(222,110,254,.15)', display: 'grid', placeItems: 'center' } }, icon('activity', 20, '#f0abfc')),
    h('div', null, h('div', { style: { fontSize: '21px', fontWeight: 650 } }, 'Detect outliers'), h('div', { class: 'cs mono', style: { fontSize: '13px' } }, 'isolation forest · contamination 1%'))));
  const STATS = [['70', 'rows flagged', '#f0abfc'], ['1.0%', 'of the data', '#e3e0ee'], ['6,973', 'rows kept', '#86efac']];
  const statEls = STATS.map(([v, l, c], i) => {
    const el = box(24 + i * 148, 88, 136, 78, { borderRadius: '12px', background: '#191823', border: '1px solid #282636', padding: '12px 14px', boxSizing: 'border-box' });
    el.append(h('div', { style: { fontSize: '27px', fontWeight: 700, color: c } }, v), h('div', { class: 'cs', style: { fontSize: '13px' } }, l));
    ins.append(el); return el;
  });
  ins.append(h('div', { class: 'abs cs', style: { left: '24px', top: '186px', fontSize: '14px' } }, 'tenure × MonthlyCharges'));
  const sc = h('svg', { class: 'abs', width: 434, height: 300, style: { left: '24px', top: '212px' } },
    h('line', { x1: 30, y1: 280, x2: 424, y2: 280, stroke: '#2b2938' }), h('line', { x1: 30, y1: 10, x2: 30, y2: 280, stroke: '#2b2938' }));
  const rr = mulberry32(11);
  const pts = [];
  for (let i = 0; i < 230; i++) {
    const ten = rr() * 72;
    const ch = rr() < 0.25 ? 19 + rr() * 7 : 42 + rr() * 50 + ten * 0.25;
    pts.push([30 + ten / 72 * 390, 280 - (ch - 15) / 110 * 262, false]);
  }
  for (let i = 0; i < 22; i++) {
    const edge = rr();
    const xx = edge < 0.5 ? 34 + rr() * 40 : 360 + rr() * 60;
    const yy = edge < 0.5 ? 20 + rr() * 50 : 240 + rr() * 35;
    pts.push([xx, yy, true]);
  }
  const dotEls = pts.map(([x, y, f], i) => { const c = h('circle', { cx: x, cy: y, r: f ? 5 : 3.2, fill: f ? '#f0abfc' : '#8b79d9', 'fill-opacity': f ? 1 : 0.55 }); if (f) c.setAttribute('stroke', '#fff'), c.setAttribute('stroke-width', 1); sc.append(c); return c; });
  ins.append(sc);
  ins.append(h('div', { class: 'abs', style: { left: '24px', right: '24px', top: '534px', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '15px', color: '#cfccdc' } },
    h('span', { class: 'mono' }, 'TotalCharges'), h('span', { class: 'cs' }, 'missing'), h('span', { class: 'mono', style: { color: '#fca5a5' } }, '11'),
    icon('arrow-right', 15, '#8d8a9c'), h('span', { class: 'mono', style: { color: '#86efac' } }, '0'), h('div', { style: { flex: 1 } }), h('span', { class: 'chip ok' }, icon('check', 14), 'Imputed')));
  ins.append(h('div', { class: 'abs', style: { left: '24px', right: '24px', top: '588px', height: '156px', borderRadius: '12px', background: '#0d0c12', border: '1px solid #24222f', padding: '14px 16px', boxSizing: 'border-box' } },
    h('div', { class: 'cs', style: { fontSize: '13px', marginBottom: '8px' } }, 'Generated pandas'),
    h('div', { class: 'code', style: { fontSize: '14.5px', lineHeight: '26px' } },
      codeLine(['iso = ', ['fn', 'IsolationForest'], '(contamination=', ['nu', '0.01'], ')']), '\n',
      codeLine(['mask = iso.', ['fn', 'fit_predict'], '(df[num]) == ', ['nu', '1']]), '\n',
      codeLine(['df = df[mask]']))));
  ct.append(ins);

  const cursor = makeCursor(s.cam);
  const grab = C(116, 189), drop = C(1040 + 105, 190 + 43);
  [0.1, 0.22, 0.34].forEach(t0 => sfx('pop', S + t0, { soft: 1 }));
  sfx('click', S + 0.78);
  sfx('snap', S + 1.5);
  sfx('pop', S + 1.75, { soft: 1 });
  sfx('swish', S + 1.95);
  sfx('cascade', S + 2.3);
  sfx('zoom', S + 2.95, { dur: 0.25 });
  const chap = chapter(s, '02', 'Prepare', 'Clean and profile, without the boilerplate');
  scrim(s);

  return (lt, t) => {
    camera(s, lt, t, [
      [0, K(C(700, 400), 1.0, { ry: -10 })],
      [0.6, K(C(430, 300), 1.28)],
      [1.5, K(C(980, 270), 1.32)],
      [1.95, K(C(768, 402), 1.02)],
      [2.4, K(C(1286, 400), 1.42), Ease.inOutQuart],
      [3.15, K(C(1286, 410), 1.5)],
    ], 0.5, [1.5]);
    moveIn(s, lt, { dx: 900 });
    moveOut(s, lt, 3.0, { scale: 1.45, blur: 24 });

    const cur = cursor.update(lt, [[0.2, grab.x + 220, grab.y + 200], [0.65, grab.x, grab.y, Ease.inOutQuart], [0.8, grab.x, grab.y], [1.5, drop.x, drop.y], [1.7, drop.x + 26, drop.y + 30], [2.2, drop.x + 140, drop.y + 320]], { downs: [[0.78, 1.5]], vis: [0.2, 2.25] });
    palItems[2].style.borderColor = lt > 0.6 && lt < 1.5 ? '#9A6CFF' : '#262433';
    const T = [0.1, 0.22, 0.34, 0.78, 1.75];
    nodes.forEach((n, i) => {
      if (i === 3) return;
      const p = popIn(lt, T[i], { from: 0.7, dy: 20 });
      pose(n, Object.assign(p, { o: lt < T[i] ? 0 : p.o }));
    });
    // the dragged node follows the cursor, then springs into place
    const n4 = nodes[3];
    if (lt < 0.78) n4.style.opacity = 0;
    else if (lt < 1.5) {
      const p = popIn(lt, 0.78, { from: 0.8, dy: 0 });
      pose(n4, { x: cur.x - CONTENT.x - 105 - 1040, y: cur.y - CONTENT.y - 43 - 190, s: p.s * 1.04, r: 4, o: p.o });
      n4.style.boxShadow = '0 30px 60px rgba(0,0,0,.6)';
    } else {
      const k = spring(lt - 1.5, 3, 0.4);
      pose(n4, { r: 4 * (1 - k), s: lerp(1.04, 1, k) });
      n4.style.boxShadow = '';
    }
    const gk = prog(lt, 1.5, 2.0);
    pose(glowRing, { s: lerp(1, 1.12, gk), o: gk > 0 && gk < 1 ? 1 - gk : 0 });
    const ET = [0.3, 0.42, 1.55, 1.85];
    edges.forEach((e, i) => {
      const k = Ease.outCubic(prog(lt, ET[i], ET[i] + 0.22));
      e.path.setAttribute('stroke-dashoffset', 1 - k);
      e.path.style.opacity = k > 0 ? 1 : 0;
      e.dots.forEach((d, j) => {
        const on = lt > 2.0;
        const u = ((lt * 0.9 + j * 0.5 + i * 0.13) % 1);
        const [x, y] = bez(...e.pts, u);
        d.setAttribute('cx', x); d.setAttribute('cy', y);
        d.style.opacity = on ? Math.sin(u * Math.PI) : 0;
      });
    });
    const ik = Ease.outExpo(prog(lt, 1.95, 2.45));
    pose(ins, { x: (1 - ik) * 560, o: lt < 1.95 ? 0 : 1 });
    statEls.forEach((el, i) => pose(el, Object.assign(popIn(lt, 2.15 + i * 0.07, { from: 0.8, dy: 10 }), {})));
    dotEls.forEach((d, i) => { const t0 = 2.25 + (i / dotEls.length) * 0.45; d.style.opacity = lt > t0 ? 1 : 0; });
    chap(lt, 0.35, 2.2);
  };
});

// =====================================================================
// 5. Model Builder: graph and code in sync (19.0 – 23.0)
// =====================================================================
scene('build', 19.0, 23.0, s => {
  const S = s.start;
  const A = appWindow(s, { active: 'model', crumb: 'Model Builder', right: [h('span', { class: 'chip pur' }, icon('cpu', 15), 'TensorFlow.js · WebGPU')] });
  const ct = A.content;
  const left = box(0, 0, 900, 804, {}, 'dotgrid');
  const rail = box(20, 20, 170, 360, {}, 'card');
  rail.append(h('div', { class: 'abs ct', style: { left: '16px', top: '16px', fontSize: '15px' } }, 'Layers'));
  const LAYERS = ['Dense', 'Conv2D', 'LSTM', 'Dropout', 'BatchNorm', 'Attention'];
  const railChips = LAYERS.map((n, i) => {
    const el = box(10, 52 + i * 48, 150, 40, { borderRadius: '9px', background: '#1a1924', border: '1px solid #2a2838', display: 'flex', alignItems: 'center', gap: '9px', padding: '0 11px', boxSizing: 'border-box', fontSize: '15px', color: '#dcd9e8' }, 'mono');
    el.append(icon('layers', 15, '#b69cff'), n); rail.append(el); return el;
  });
  const LN = [
    { x: 380, y: 60, color: '#38bdf8', t: 'Input', p: 'shape (19,)', sh: '(None, 19)' },
    { x: 380, y: 158, color: '#9A6CFF', t: 'Dense', p: '128 · relu', sh: '(None, 128)' },
    { x: 380, y: 256, color: '#64748b', t: 'Dropout', p: '0.2', sh: '(None, 128)' },
    { x: 380, y: 354, color: '#DE6EFE', t: 'Dense', p: '1 · sigmoid', sh: '(None, 1)' },
  ];
  const lnodes = LN.map(lnode);
  const added = lnode({ x: 380, y: 354, color: '#9A6CFF', t: 'Dense', p: '64 · relu', sh: '(None, 64)' });
  const slot = box(380, 354, 330, 66, { borderRadius: '12px', border: '2px dashed #9A6CFF', background: 'rgba(154,108,255,.08)', boxSizing: 'border-box' });
  const conns = [0, 1, 2, 3].map(() => box(544, 0, 2, 0, { background: 'linear-gradient(180deg,#5b4b8f,#8f73ff)' }));
  const paramsBox = box(380, 560, 330, 80);
  const paramsNum = h('span', null, '2,689');
  paramsBox.append(h('div', { class: 'cs' }, 'Trainable parameters'), h('div', { class: 'mono', style: { fontSize: '30px', fontWeight: 600, color: '#f1eff9', marginTop: '4px' } }, paramsNum));
  const sync = box(740, 384, 140, 40, { borderRadius: '20px', background: '#1b1830', border: '1px solid #4b3d85', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', fontSize: '15px', color: '#d5c6ff', zIndex: 3 });
  sync.append(icon('refresh-cw', 15, '#c8b6ff'), 'In sync');

  const pane = box(910, 0, 626, 804, { background: '#0e0d14', borderLeft: '1px solid #211f2b' });
  pane.append(h('div', { class: 'abs', style: { left: 0, right: 0, top: 0, height: '46px', borderBottom: '1px solid #211f2b', display: 'flex', alignItems: 'center', gap: '10px', padding: '0 16px' } },
    h('span', { class: 'chip', style: { background: '#16151e' } }, icon('file-code', 15, '#7dd3fc'), 'model.py'), h('span', { class: 'cs mono', style: { fontSize: '13px' } }, 'generated from the graph')));
  const CODE = [
    [['kw', 'import'], ' tensorflow ', ['kw', 'as'], ' tf'],
    [['kw', 'from'], ' tensorflow.keras ', ['kw', 'import'], ' layers'],
    [''],
    ['model = tf.keras.', ['fn', 'Sequential'], '(['],
    ['    layers.', ['fn', 'Input'], '(shape=(', ['nu', '19'], ',)),'],
    ['    layers.', ['fn', 'Dense'], '(', ['nu', '128', 'edit'], ', activation=', ['st', '"relu"'], '),'],
    ['    layers.', ['fn', 'Dropout'], '(', ['nu', '0.2'], '),'],
    ['    layers.', ['fn', 'Dense'], '(', ['nu', '1'], ', activation=', ['st', '"sigmoid"'], '),'],
    ['])'],
    ['model.', ['fn', 'compile'], '(optimizer=', ['st', '"adam"'], ','],
    ['              loss=', ['st', '"binary_crossentropy"'], ','],
    ['              metrics=[', ['st', '"accuracy"'], '])'],
  ];
  const CH = 10.2, LH = 30, TOP = 62, LEFT = 72;
  const lines = CODE.map((tk, i) => { const el = box(LEFT, TOP + i * LH, 560, LH, {}, 'code'); el.append(codeLine(tk)); pane.append(el); return el; });
  const editTok = lines[5].firstChild.edit;
  const NEWTXT = [['    layers.', ['fn', 'Dense'], '(', ['nu', '64'], ', activation=', ['st', '"relu"'], '),']];
  const newLine = box(LEFT, TOP + 7 * LH, 0, LH, { overflow: 'hidden' }, 'code');
  newLine.append(codeLine(NEWTXT[0]));
  const band = box(0, TOP + 7 * LH, 626, LH, { background: 'rgba(154,108,255,.16)', borderLeft: '3px solid #9A6CFF', boxSizing: 'border-box' });
  const gutter = [...Array(13)].map((_, i) => { const el = box(16, TOP + i * LH, 34, LH, { textAlign: 'right' }, 'code'); el.append(h('span', { class: 'ln', style: { width: '34px', margin: 0 } }, String(i + 1))); pane.append(el); return el; });
  const caret = h('span', { class: 'caret', style: { height: '20px' } });
  pane.prepend(band);
  pane.append(newLine);
  ct.append(left, rail, ...conns, slot, ...lnodes, added, paramsBox, pane, sync);

  const cursor = makeCursor(s.cam);
  const chip = C(105, 92), dropAt = C(545, 387), tok = C(910 + LEFT + 18.5 * CH, TOP + 5 * LH + 15);
  sfx('click', S + 0.6);
  sfx('snap', S + 1.45);
  sfx('typeburst', S + 1.55, { dur: 0.45 });
  sfx('blip', S + 1.55);
  sfx('click', S + 2.5); sfx('click', S + 2.6);
  [2.75, 2.82, 2.89].forEach(t0 => sfx('type', S + t0));
  sfx('blip', S + 3.15);
  sfx('wipe', S + 3.75, { dur: 0.5 });
  WIPES.push(23.0);
  const chap = chapter(s, '03', 'Build', 'Drag in layers or write code. Both stay in sync.');
  scrim(s);

  const countTo = (a, b, lt, t0) => fmt(Math.round(lerp(a, b, Ease.outCubic(prog(lt, t0, t0 + 0.35)))));
  return (lt, t) => {
    camera(s, lt, t, [
      [0, K(C(450, 300), 1.2)],
      [0.5, K(C(330, 250), 1.32)],
      [1.45, K(C(500, 320), 1.32)],
      [1.95, K(C(1150, 250), 1.48), Ease.inOutQuart],
      [2.45, K(C(1170, 240), 1.62)],
      [3.0, K(C(1170, 245), 1.66)],
      [3.45, K(MID, 1.0), Ease.inOutQuart],
      [4.0, K(MID, 1.04)],
    ], 0.5, [1.45]);
    moveIn(s, lt, { scale: 0.8, blur: 20, dur: 0.2 });

    const cur = cursor.update(lt, [[0.15, chip.x + 220, chip.y + 260], [0.5, chip.x, chip.y, Ease.inOutQuart], [0.6, chip.x, chip.y], [1.42, dropAt.x, dropAt.y], [1.6, dropAt.x + 20, dropAt.y + 24], [2.45, tok.x, tok.y + 4, Ease.inOutQuart], [3.0, tok.x + 6, tok.y + 8], [3.6, tok.x - 220, tok.y + 320]], { clicks: [2.5, 2.6], downs: [[0.6, 1.45]], vis: [0.15, 3.65] });
    railChips[0].style.borderColor = lt > 0.45 && lt < 1.45 ? '#9A6CFF' : '#2a2838';

    // graph: output slides down to make room, the new layer drops in
    const outY = lerp(354, 452, spring(lt - 0.95, 2.6, 0.55));
    lnodes[3].style.top = outY + 'px';
    pose(slot, { o: lt > 0.95 && lt < 1.45 ? 0.6 + 0.4 * Math.sin(lt * 20) : 0 });
    if (lt < 0.6) added.style.opacity = 0;
    else if (lt < 1.45) pose(added, { x: cur.x - CONTENT.x - 165 - 380, y: cur.y - CONTENT.y - 33 - 354, r: 3, s: 1.03, o: clamp((lt - 0.6) / 0.1) });
    else { const k = spring(lt - 1.45, 3, 0.45); pose(added, { r: 3 * (1 - k), s: lerp(1.03, 1, k) }); }
    added.style.boxShadow = lt > 1.45 && lt < 2.2 ? `0 0 0 2px rgba(222,110,254,${1 - prog(lt, 1.45, 2.2)})` : '0 14px 30px rgba(0,0,0,.45)';
    const order = lt >= 1.45 ? [lnodes[0], lnodes[1], lnodes[2], added, lnodes[3]] : [lnodes[0], lnodes[1], lnodes[2], lnodes[3]];
    conns.forEach((c, i) => {
      const a = order[i], b = order[i + 1];
      if (!b) { c.style.opacity = 0; return; }
      const y0 = parseFloat(a.style.top) + 66, y1 = parseFloat(b.style.top);
      c.style.opacity = 1; c.style.top = y0 + 'px'; c.style.height = Math.max(0, y1 - y0) + 'px';
    });
    const big = lt >= 3.15;
    lnodes[1].pEl.textContent = big ? '256 · relu' : '128 · relu';
    lnodes[1].shEl.textContent = big ? '(None, 256)' : '(None, 128)';
    lnodes[2].shEl.textContent = big ? '(None, 256)' : '(None, 128)';
    const pk = prog(lt, 3.15, 3.8);
    lnodes[1].style.boxShadow = pk > 0 && pk < 1 ? `0 0 0 2px rgba(222,110,254,${1 - pk}), 0 0 40px rgba(222,110,254,${0.5 * (1 - pk)})` : '0 14px 30px rgba(0,0,0,.45)';
    paramsNum.textContent = lt < 1.55 ? '2,689' : lt < 3.15 ? countTo(2689, 10881, lt, 1.55) : countTo(10881, 21633, lt, 3.15);

    // code: new line types in, later lines shift down
    const sh = Ease.outExpo(prog(lt, 1.5, 1.8)) * LH;
    lines.forEach((l, i) => { if (i >= 7) l.style.top = TOP + i * LH + sh + 'px'; });
    const nChars = clamp(Math.floor((lt - 1.55) * 88), 0, 40);
    newLine.style.width = nChars * CH + 'px';
    band.style.opacity = lt < 1.5 ? 0 : 1 - prog(lt, 3.3, 3.9);
    gutter[12].style.opacity = lt >= 1.5 ? 1 : 0;
    const typed = lt >= 2.75 ? '256'.slice(0, 1 + Math.floor((lt - 2.75) / 0.07)) : '128';
    editTok.textContent = typed;
    editTok.style.background = lt > 2.55 && lt < 2.75 ? 'rgba(154,108,255,.5)' : 'transparent';
    if (lt >= 2.75 && lt < 3.3) editTok.append(caret);
    for (const [t0] of [[1.55], [3.15]]) {
      const k = prog(lt, t0, t0 + 0.5);
      if (k > 0 && k < 1) { pose(sync, { s: 1 + 0.18 * Math.sin(k * Math.PI) }); sync.style.boxShadow = `0 0 ${40 * (1 - k)}px rgba(154,108,255,.8)`; break; }
      pose(sync, {}); sync.style.boxShadow = 'none';
    }
    chap(lt, 0.35, 3.75);
  };
});

// =====================================================================
// 6. Train on your own hardware, with a speed ramp (23.0 – 27.15)
// =====================================================================
scene('train', 23.0, 27.15, s => {
  const S = s.start;
  const A = appWindow(s, { active: 'model', crumb: 'Model Builder · Runs' });
  const ct = A.content;
  const r = mulberry32(5);
  const tr = [], va = [], acc = [];
  for (let e = 1; e <= 50; e++) {
    tr.push(0.40 + 0.30 * Math.exp(-(e - 1) / 7) + (r() - 0.5) * 0.012);
    va.push(0.43 + 0.24 * Math.exp(-(e - 1) / 6) + Math.max(0, e - 35) * 0.0035 + (r() - 0.5) * 0.016);
    acc.push(0.62 + 0.192 * (1 - Math.exp(-(e - 1) / 8)) + (r() - 0.5) * 0.008);
  }
  acc[49] = 0.812;
  const X = e => 70 + (e - 1) / 49 * 880, Y = v => 430 - (v - 0.35) / 0.4 * 350;
  const trP = tr.map((v, i) => [X(i + 1), Y(v)]), vaP = va.map((v, i) => [X(i + 1), Y(v)]);

  const top = box(30, 14, 1476, 44, { display: 'flex', alignItems: 'center', gap: '12px' });
  const status = h('span', { class: 'chip' }, 'Ready');
  top.append(h('span', { class: 'ct', style: { fontSize: '20px' } }, 'run-04'), status, h('span', { class: 'cs mono' }, 'adam · lr 0.001 · batch 64'));
  const trainBtn = box(1376, 16, 130, 40, {}, 'btn');
  trainBtn.append(icon('play', 16), 'Train');

  const loss = box(30, 76, 980, 470, {}, 'card');
  const svg = h('svg', { class: 'abs', width: 980, height: 470, style: { left: 0, top: 0 } });
  const gid = gradDef([[0, 'rgba(154,108,255,.35)'], [1, 'rgba(154,108,255,0)']], 0, 1);
  svg.append(gid.el);
  [0.4, 0.5, 0.6, 0.7].forEach(v => svg.append(h('line', { x1: 70, x2: 950, y1: Y(v), y2: Y(v), stroke: '#22202d' }), h('text', { x: 58, y: Y(v) + 4, fill: '#6f6c82', 'font-size': 12, 'text-anchor': 'end', 'font-family': 'JetBrains Mono' }, v.toFixed(1))));
  [1, 10, 20, 30, 40, 50].forEach(e => svg.append(h('text', { x: X(e), y: 452, fill: '#6f6c82', 'font-size': 12, 'text-anchor': 'middle', 'font-family': 'JetBrains Mono' }, String(e))));
  const area = h('polygon', { fill: `url(#${gid.id})` });
  const trL = h('polyline', { fill: 'none', stroke: '#9A6CFF', 'stroke-width': 3.5, 'stroke-linejoin': 'round' });
  const vaL = h('polyline', { fill: 'none', stroke: '#DE6EFE', 'stroke-width': 3, 'stroke-dasharray': '9 6', 'stroke-linejoin': 'round' });
  const headA = h('circle', { r: 7, fill: '#9A6CFF', stroke: '#fff', 'stroke-width': 2 }), headB = h('circle', { r: 6, fill: '#DE6EFE', stroke: '#fff', 'stroke-width': 2 });
  svg.append(area, trL, vaL, headA, headB);
  loss.append(svg, h('div', { class: 'abs ct', style: { left: '26px', top: '22px', fontSize: '20px' } }, 'Loss'),
    h('div', { class: 'abs', style: { right: '26px', top: '24px', display: 'flex', gap: '20px', fontSize: '15px', color: '#b7b3c9' } },
      h('span', null, h('span', { style: { display: 'inline-block', width: '22px', height: '3px', background: '#9A6CFF', verticalAlign: 'middle', marginRight: '8px' } }), 'train'),
      h('span', null, h('span', { style: { display: 'inline-block', width: '22px', height: '3px', background: '#DE6EFE', verticalAlign: 'middle', marginRight: '8px' } }), 'validation')));
  const ff = box(400, 18, 180, 40, { borderRadius: '20px', background: 'linear-gradient(120deg,#7C48F9,#B84AEB)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', fontSize: '19px', fontWeight: 700, boxShadow: '0 0 40px rgba(184,74,235,.6)' }, 'mono');
  ff.append(icon('fast-forward', 20, '#fff'), '×12');
  loss.append(ff);

  const epCard = box(1040, 76, 466, 140, {}, 'card');
  const epNum = h('span', null, '—');
  const epBar = h('div', { style: { height: '100%', width: '0%', borderRadius: '4px', background: 'linear-gradient(90deg,#9A6CFF,#DE6EFE)' } });
  epCard.append(h('div', { class: 'abs cs', style: { left: '24px', top: '20px', fontSize: '15px' } }, 'Epoch'),
    h('div', { class: 'abs mono', style: { left: '24px', top: '42px', fontSize: '50px', fontWeight: 700 } }, epNum, h('span', { style: { color: '#6f6c82', fontSize: '30px' } }, ' / 50')),
    h('div', { class: 'abs', style: { left: '24px', right: '24px', bottom: '20px', height: '8px', borderRadius: '4px', background: '#22202d' } }, epBar));
  const mCard = box(1040, 232, 466, 150, {}, 'card');
  const accEl = h('span', null, '—'), aucEl = h('span', null, '—');
  mCard.append(h('div', { class: 'abs', style: { left: '24px', top: '22px' } }, h('div', { class: 'cs', style: { fontSize: '15px' } }, 'Validation accuracy'), h('div', { class: 'mono', style: { fontSize: '44px', fontWeight: 700, marginTop: '6px' } }, accEl)),
    h('div', { class: 'abs', style: { left: '250px', top: '22px' } }, h('div', { class: 'cs', style: { fontSize: '15px' } }, 'ROC AUC'), h('div', { class: 'mono grad', style: { fontSize: '44px', fontWeight: 700, marginTop: '6px' } }, aucEl)));
  const hw = box(1040, 398, 466, 148, {}, 'card');
  hw.append(h('div', { class: 'abs', style: { left: '24px', top: '18px', right: '24px', display: 'flex', alignItems: 'center', gap: '10px' } }, icon('monitor', 17, '#c8b6ff'), h('span', { class: 'ct', style: { fontSize: '16px' } }, 'This device'), h('div', { style: { flex: 1 } }), h('span', { class: 'chip pur' }, 'WebGPU')));
  const meters = ['GPU', 'CPU', 'Memory'].map((n, i) => {
    const fill = h('div', { style: { height: '100%', width: '0%', borderRadius: '3px', background: i === 0 ? 'linear-gradient(90deg,#9A6CFF,#DE6EFE)' : '#5b5374' } });
    const val = h('span', { class: 'mono', style: { width: '74px', textAlign: 'right', fontSize: '14px', color: '#d7d4e3' } }, '');
    hw.append(h('div', { class: 'abs', style: { left: '24px', right: '24px', top: 62 + i * 26 + 'px', display: 'flex', alignItems: 'center', gap: '12px', fontSize: '14px', color: '#9d9ab0' } },
      h('span', { style: { width: '60px' } }, n), h('div', { style: { flex: 1, height: '6px', borderRadius: '3px', background: '#22202d' } }, fill), val));
    return { fill, val };
  });

  const cm = box(30, 562, 480, 222, {}, 'card');
  cm.append(h('div', { class: 'abs ct', style: { left: '24px', top: '18px', fontSize: '16px' } }, 'Confusion matrix'), h('div', { class: 'abs cs mono', style: { right: '24px', top: '20px', fontSize: '12px' } }, '1,409 held-out rows'));
  const CM = [[924, 'TN', 0.85], [112, 'FP', 0.18], [152, 'FN', 0.22], [221, 'TP', 0.6]];
  const cells = CM.map(([v, l, a], i) => {
    const el = box(150 + (i % 2) * 150, 56 + Math.floor(i / 2) * 76, 140, 68, { borderRadius: '10px', background: i === 3 ? `rgba(222,110,254,${a})` : `rgba(154,108,255,${a})`, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center' });
    el.append(h('div', { class: 'mono', style: { fontSize: '24px', fontWeight: 700 } }, fmt(v)), h('div', { class: 'mono', style: { fontSize: '11px', color: 'rgba(255,255,255,.7)' } }, l));
    cm.append(el); return el;
  });
  cm.append(h('div', { class: 'abs cs mono', style: { left: '30px', top: '84px', fontSize: '13px' } }, 'actual no'), h('div', { class: 'abs cs mono', style: { left: '30px', top: '160px', fontSize: '13px' } }, 'actual yes'));
  const ac = box(530, 562, 480, 222, {}, 'card');
  const acSvg = h('svg', { class: 'abs', width: 480, height: 222, style: { left: 0, top: 0 } });
  const acL = h('polyline', { fill: 'none', stroke: '#DE6EFE', 'stroke-width': 3, 'stroke-linejoin': 'round' });
  acSvg.append(acL);
  const acP = acc.map((v, i) => [30 + i / 49 * 420, 200 - (v - 0.6) / 0.24 * 140]);
  ac.append(acSvg, h('div', { class: 'abs ct', style: { left: '24px', top: '18px', fontSize: '16px' } }, 'Validation accuracy'));
  const runs = box(1040, 562, 466, 222, {}, 'card');
  runs.append(h('div', { class: 'abs ct', style: { left: '24px', top: '18px', fontSize: '16px' } }, 'Runs'));
  const RUNS = [['run-01', '0.781'], ['run-02', '0.795'], ['run-03', '0.803'], ['run-04', '']];
  const runEls = RUNS.map(([n, v], i) => {
    const vEl = h('span', { class: 'mono', style: { marginLeft: 'auto', color: '#d7d4e3' } }, v);
    const best = h('span', { class: 'chip ok', style: { height: '24px', fontSize: '12px' } }, icon('check', 12), 'best');
    const el = box(16, 52 + i * 40, 434, 36, { borderRadius: '8px', display: 'flex', alignItems: 'center', gap: '10px', padding: '0 10px', boxSizing: 'border-box', fontSize: '15px', color: '#b7b3c9' }, 'mono');
    el.append(n, ...(i === 3 ? [best] : []), vEl);
    el.vEl = vEl; el.best = best;
    runs.append(el); return el;
  });
  ct.append(top, trainBtn, loss, epCard, mCard, hw, cm, ac, runs);

  const cursor = makeCursor(s.cam);
  const btnC = C(1441, 36);
  sfx('click', S + 0.5);
  sfx('start', S + 0.55);
  sfx('ramp', S + 1.3, { dur: 1.7 });
  sfx('hit', S + 3.0);
  [3.05, 3.11, 3.17, 3.23].forEach(t0 => sfx('pop', S + t0, { soft: 1 }));
  sfx('whoosh', S + 4.0);
  STREAKS.push([S + 1.3, S + 2.95]);
  flash(S + 3.0, 0.25, 0.25, '#e9dcff');
  const chap = chapter(s, '04', 'Train', 'On your own CPU or GPU, watched live');
  scrim(s);

  const epochAt = lt => lt < 0.55 ? 0 : lt < 1.3 ? lerp(0, 3, (lt - 0.55) / 0.75) : 3 + 47 * Ease.inOutSine(prog(lt, 1.3, 3.0));
  return (lt, t) => {
    camera(s, lt, t, [
      [0, K({ x: btnC.x - 140, y: btnC.y + 70 }, 1.75)],
      [0.55, K({ x: btnC.x - 150, y: btnC.y + 80 }, 1.8)],
      [1.25, K(C(520, 311), 1.28), Ease.inOutQuart],
      [3.0, K(C(560, 300), 1.42, { rz: -1.2 }), Ease.linear],
      [3.45, K({ x: 960, y: 600 }, 0.94), Ease.outExpo],
      [4.15, K({ x: 960, y: 600 }, 0.98)],
    ], 0.5, [3.0]);
    if (lt > 1.3 && lt < 3.0) { const j = 3 * Math.sin(lt * 61) * prog(lt, 1.3, 1.6); s.cam.style.transform += ` translate(${j}px,${-j * 0.6}px)`; }
    moveOut(s, lt, 4.0, { dy: -800 });

    cursor.update(lt, [[0.05, btnC.x - 200, btnC.y + 150], [0.45, btnC.x, btnC.y + 2, Ease.inOutQuart], [0.6, btnC.x + 4, btnC.y + 6], [1.1, btnC.x - 60, btnC.y + 260]], { clicks: [0.5], vis: [0.05, 1.05] });
    const E = epochAt(lt);
    const k = E < 1 ? 0 : (E - 1) / 49;
    const a = prefix(trP, k), b = prefix(vaP, k);
    trL.setAttribute('points', polyPoints(a));
    vaL.setAttribute('points', polyPoints(b));
    area.setAttribute('points', a.length ? polyPoints([[a[0][0], 430], ...a, [a[a.length - 1][0], 430]]) : '');
    const show = a.length > 0;
    headA.style.opacity = headB.style.opacity = show ? 1 : 0;
    if (show) { headA.setAttribute('cx', a[a.length - 1][0]); headA.setAttribute('cy', a[a.length - 1][1]); headB.setAttribute('cx', b[b.length - 1][0]); headB.setAttribute('cy', b[b.length - 1][1]); }
    acL.setAttribute('points', polyPoints(prefix(acP, k)));
    const ep = E <= 0 ? 0 : Math.max(1, Math.ceil(E - 1e-6));
    epNum.textContent = ep ? String(ep) : '—';
    epBar.style.width = (E / 50 * 100) + '%';
    const ai = Math.max(0, ep - 1);
    accEl.textContent = ep ? acc[ai].toFixed(3) : '—';
    aucEl.textContent = ep ? (0.70 + 0.153 * Math.pow(k, 0.6)).toFixed(3) : '—';
    const training = lt >= 0.55 && lt < 3.0, done = lt >= 3.0;
    status.className = done ? 'chip ok' : training ? 'chip pur' : 'chip';
    status.textContent = done ? 'Done' : training ? 'Training' : 'Ready';
    meters[0].fill.style.width = (training ? 84 + 7 * Math.sin(lt * 13) : 3) + '%';
    meters[0].val.textContent = (training ? Math.round(84 + 7 * Math.sin(lt * 13)) : 3) + '%';
    meters[1].fill.style.width = (training ? 31 + 6 * Math.sin(lt * 9 + 1) : 6) + '%';
    meters[1].val.textContent = (training ? Math.round(31 + 6 * Math.sin(lt * 9 + 1)) : 6) + '%';
    meters[2].fill.style.width = (training || done ? 24 : 18) + '%';
    meters[2].val.textContent = (training || done ? '1.9' : '1.4') + ' GB';
    const fk = prog(lt, 1.3, 1.45) * (1 - prog(lt, 2.85, 3.0));
    pose(ff, { s: (0.8 + 0.2 * fk) * (1 + 0.05 * Math.sin(lt * 25)), o: fk });
    cells.forEach((c, i) => { const p = popIn(lt, 3.05 + i * 0.06, { from: 0.5, dy: 0 }); pose(c, lt < 3.05 + i * 0.06 ? { o: 0.12 } : p); });
    runEls[3].vEl.textContent = ep ? acc[ai].toFixed(3) : '';
    runEls[3].best.style.display = done ? '' : 'none';
    runEls[3].style.background = done ? 'rgba(74,222,128,.08)' : training ? 'rgba(154,108,255,.1)' : 'transparent';
    chap(lt, 0.6, 3.35);
  };
});
