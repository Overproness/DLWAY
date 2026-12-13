// Dashboards, deployment, Copilot, the montage and the close.

// =====================================================================
// 7. Dashboard (27.0 – 30.15)
// =====================================================================
scene('dash', 27.0, 30.15, s => {
  const S = s.start;
  const A = appWindow(s, { active: 'dashboard', crumb: 'Dashboard' });
  const ct = A.content;
  const title = box(30, 16, 700, 60);
  title.append(h('div', { class: 'h1', style: { fontSize: '27px' } }, 'Churn overview'), h('div', { class: 'cs', style: { fontSize: '14px', marginTop: '2px' } }, 'Refreshed every morning at 06:00 by a pipeline'));
  const PAL = [['chart-column', 'Bar'], ['chart-line', 'Line'], ['chart-pie', 'Donut'], ['table', 'Table']];
  const palEls = PAL.map(([ic, n], i) => { const el = box(830 + i * 120, 22, 110, 34, { justifyContent: 'center' }, 'chip'); el.append(icon(ic, 15, '#c8b6ff'), n); return el; });
  const share = box(1376, 22, 130, 34, { height: '34px' }, 'btn ghost');
  share.append(icon('arrow-up-right', 15), 'Share');

  const KPI = [['Churn rate', 26.5, v => v.toFixed(1) + '%', '1,869 of 7,043 customers'], ['Customers', 7043, v => fmt(Math.round(v)), '21 features each'], ['Monthly revenue at risk', 139.1, v => '$' + v.toFixed(1) + 'K', 'from likely churners'], ['Model ROC AUC', 0.853, v => v.toFixed(3), 'run-04']];
  const kpis = KPI.map(([l, v, f, sub], i) => {
    const el = box(30 + i * 373, 80, 357, 150, {}, 'card');
    const num = h('div', { class: i === 3 ? 'grad' : '', style: { fontSize: '46px', fontWeight: 700, letterSpacing: '-.02em', marginTop: '6px' } }, '');
    el.append(h('div', { class: 'abs', style: { left: '24px', top: '20px', right: '24px' } }, h('div', { class: 'cs', style: { fontSize: '15px' } }, l), num, h('div', { class: 'cs', style: { fontSize: '13.5px' } }, sub)));
    el.num = num; el.v = v; el.f = f;
    return el;
  });

  const bar = box(30, 246, 730, 300, {}, 'card');
  bar.append(h('div', { class: 'abs ct', style: { left: '24px', top: '20px' } }, 'Churn rate by contract'));
  const BARS = [['Month-to-month', 42.7], ['One year', 11.3], ['Two year', 2.8]];
  const bg1 = gradDef([[0, '#DE6EFE'], [1, '#7C48F9']], 0, 1);
  const bsvg = h('svg', { class: 'abs', width: 730, height: 300, style: { left: 0, top: 0 } }, bg1.el, h('line', { x1: 40, x2: 690, y1: 250, y2: 250, stroke: '#2b2938' }));
  const bars = BARS.map(([n, v], i) => {
    const x = 90 + i * 210;
    const r = h('rect', { x, width: 130, rx: 8, fill: `url(#${bg1.id})` });
    const tv = h('text', { x: x + 65, 'text-anchor': 'middle', fill: '#f1eff9', 'font-size': 22, 'font-weight': 700, 'font-family': 'Instrument Sans' }, v + '%');
    bsvg.append(r, tv, h('text', { x: x + 65, y: 276, 'text-anchor': 'middle', fill: '#9d9ab0', 'font-size': 14, 'font-family': 'JetBrains Mono' }, n));
    return { r, tv, v };
  });
  bar.append(bsvg);

  const slot = box(776, 246, 357, 300, { borderRadius: '14px', border: '2px dashed #3a3650', display: 'grid', placeItems: 'center', color: '#5f5c70', fontSize: '16px', boxSizing: 'border-box' });
  slot.append('Drop a chart here');
  const donut = box(776, 246, 357, 300, {}, 'card');
  donut.append(h('div', { class: 'abs ct', style: { left: '24px', top: '20px' } }, 'Payment method'));
  const DN = [['E-check', 33.6, '#9A6CFF'], ['Mailed', 22.9, '#DE6EFE'], ['Bank', 21.9, '#6d5bd0'], ['Card', 21.6, '#c4b5fd']];
  const dsvg = h('svg', { class: 'abs', width: 357, height: 300, style: { left: 0, top: 0 } });
  const R = 62, CIRC = 2 * Math.PI * R;
  let acc = 0;
  const arcs = DN.map(([n, v, c]) => {
    const a = h('circle', { cx: 120, cy: 165, r: R, fill: 'none', stroke: c, 'stroke-width': 26, transform: `rotate(${-90 + acc * 3.6} 120 165)` });
    a.v = v; acc += v; dsvg.append(a); return a;
  });
  DN.forEach(([n, v, c], i) => dsvg.append(h('rect', { x: 214, y: 112 + i * 30, width: 12, height: 12, rx: 3, fill: c }), h('text', { x: 234, y: 123 + i * 30, fill: '#cfccdc', 'font-size': 14, 'font-family': 'Instrument Sans' }, `${n} ${Math.round(v)}%`)));
  donut.append(dsvg);

  const line = box(1149, 246, 357, 300, {}, 'card');
  line.append(h('div', { class: 'abs ct', style: { left: '24px', top: '20px' } }, 'Churn by tenure'));
  const TEN = [47.4, 28.7, 21.6, 19.0, 14.4, 6.6];
  const lP = TEN.map((v, i) => [36 + i * 57, 250 - v / 50 * 170]);
  const lg = gradDef([[0, 'rgba(222,110,254,.4)'], [1, 'rgba(222,110,254,0)']], 0, 1);
  const lArea = h('polygon', { fill: `url(#${lg.id})` }), lLine = h('polyline', { fill: 'none', stroke: '#DE6EFE', 'stroke-width': 3, 'stroke-linejoin': 'round' });
  line.append(h('svg', { class: 'abs', width: 357, height: 300, style: { left: 0, top: 0 } }, lg.el, lArea, lLine,
    ...['0–12', '', '25–36', '', '49–60', ''].map((t, i) => h('text', { x: 36 + i * 57, y: 278, 'text-anchor': 'middle', fill: '#6f6c82', 'font-size': 12, 'font-family': 'JetBrains Mono' }, t))));

  const area = box(30, 562, 1103, 222, {}, 'card');
  area.append(h('div', { class: 'abs ct', style: { left: '24px', top: '18px' } }, 'Predicted churn risk'), h('div', { class: 'abs cs mono', style: { right: '24px', top: '20px', fontSize: '13px' } }, 'threshold 0.5'));
  const dens = [];
  for (let i = 0; i <= 60; i++) { const x = i / 60; dens.push([40 + x * 1020, 196 - (Math.exp(-((x - 0.12) ** 2) / 0.012) * 120 + Math.exp(-((x - 0.68) ** 2) / 0.02) * 52)]); }
  const ag = gradDef([[0, 'rgba(154,108,255,.45)'], [1, 'rgba(154,108,255,0)']], 0, 1);
  const aArea = h('polygon', { fill: `url(#${ag.id})` }), aLine = h('polyline', { fill: 'none', stroke: '#9A6CFF', 'stroke-width': 2.5 });
  const hot = h('rect', { x: 550, y: 50, width: 510, height: 146, fill: 'rgba(222,110,254,.07)' });
  area.append(h('svg', { class: 'abs', width: 1103, height: 222, style: { left: 0, top: 0 } }, ag.el, hot, aArea, aLine, h('line', { x1: 550, x2: 550, y1: 50, y2: 196, stroke: '#DE6EFE', 'stroke-dasharray': '5 5' })));

  const top3 = box(1149, 562, 357, 222, {}, 'card');
  top3.append(h('div', { class: 'abs ct', style: { left: '24px', top: '18px' } }, 'Highest risk'));
  const RISK = [['9305-CDSKC', 0.91], ['3668-QPYBK', 0.88], ['9237-HQITU', 0.86]];
  const riskEls = RISK.map(([id, v], i) => {
    const fill = h('div', { style: { height: '100%', width: '0%', borderRadius: '3px', background: 'linear-gradient(90deg,#9A6CFF,#DE6EFE)' } });
    const el = box(24, 60 + i * 48, 309, 36, { display: 'flex', alignItems: 'center', gap: '12px', fontSize: '14px', color: '#cfccdc' }, 'mono');
    el.append(h('span', { style: { width: '108px' } }, id), h('div', { style: { flex: 1, height: '6px', background: '#22202d', borderRadius: '3px' } }, fill), h('span', { style: { color: '#f0abfc' } }, v.toFixed(2)));
    el.fill = fill; el.v = v; top3.append(el); return el;
  });
  ct.append(title, ...palEls, share, ...kpis, bar, slot, donut, line, area, top3);

  const ghost = box(0, 0, 200, 130, { background: '#1a1924', boxShadow: '0 30px 60px rgba(0,0,0,.6)', border: '1px solid #9A6CFF', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '10px', fontSize: '16px', color: '#e7e4f2' }, 'card');
  ghost.append(icon('chart-pie', 38, '#DE6EFE'), 'Donut');
  ct.append(ghost);
  const cursor = makeCursor(s.cam);
  const chipC = C(830 + 2 * 120 + 55, 39), slotC = C(776 + 178, 246 + 150);
  const TILE_T = [0.15, 0.27, 0.39, 0.51, 0.62, 0.74, 0.86, 0.98];
  TILE_T.forEach(t0 => sfx('pop', S + t0, { soft: 1 }));
  sfx('click', S + 1.3);
  sfx('snap', S + 1.95);
  sfx('whoosh', S + 3.0);
  flash(S + 3.0, 0.3, 0.2, '#B84AEB');
  const chap = chapter(s, '05', 'Visualize', 'Dashboards without a separate BI tool');
  scrim(s);

  return (lt, t) => {
    camera(s, lt, t, [
      [0, K(C(420, 250), 1.45, { rx: 26, rz: -8 })],
      [1.15, K(C(860, 300), 1.32, { rx: 18, rz: -5 }), Ease.linear],
      [1.85, K(C(960, 300), 1.3), Ease.inOutQuart],
      [2.5, K({ x: 960, y: 600 }, 0.94), Ease.inOutQuart],
      [3.15, K({ x: 960, y: 600 }, 0.97, { ry: 3 })],
    ], 0.5, [1.95]);
    moveIn(s, lt, { dy: 800 });
    moveOut(s, lt, 3.0, { scale: 0.8, blur: 24 });

    const tiles = [...kpis, bar, line, area, top3];
    tiles.forEach((el, i) => { const p = popIn(lt, TILE_T[i], { from: 0.85, dy: 40 }); pose(el, lt < TILE_T[i] ? { o: 0 } : p); });
    kpis.forEach((el, i) => { el.num.textContent = el.f(el.v * Ease.outCubic(prog(lt, TILE_T[i], TILE_T[i] + 0.7))); });
    bars.forEach((b, i) => {
      const k = Ease.outBack(prog(lt, 0.7 + i * 0.08, 1.15 + i * 0.08));
      const hh = Math.max(0, b.v / 50 * 200 * k);
      b.r.setAttribute('y', 250 - hh); b.r.setAttribute('height', hh);
      b.tv.setAttribute('y', 250 - hh - 12); b.tv.style.opacity = prog(lt, 0.9 + i * 0.08, 1.1 + i * 0.08);
    });
    const lp = prefix(lP, Ease.outCubic(prog(lt, 0.8, 1.3)));
    lLine.setAttribute('points', polyPoints(lp));
    lArea.setAttribute('points', lp.length > 1 ? polyPoints([[lp[0][0], 250], ...lp, [lp[lp.length - 1][0], 250]]) : '');
    const dp = prefix(dens, Ease.outCubic(prog(lt, 0.92, 1.5)));
    aLine.setAttribute('points', polyPoints(dp));
    aArea.setAttribute('points', dp.length > 1 ? polyPoints([[dp[0][0], 196], ...dp, [dp[dp.length - 1][0], 196]]) : '');
    hot.style.opacity = prog(lt, 1.3, 1.6);
    riskEls.forEach((el, i) => { el.fill.style.width = el.v * 100 * Ease.outCubic(prog(lt, 1.05 + i * 0.06, 1.5 + i * 0.06)) + '%'; });

    const cur = cursor.update(lt, [[0.9, slotC.x + 380, slotC.y - 80], [1.25, chipC.x, chipC.y, Ease.inOutQuart], [1.3, chipC.x, chipC.y], [1.95, slotC.x, slotC.y], [2.2, slotC.x + 40, slotC.y + 60], [2.9, slotC.x + 320, slotC.y + 300]], { downs: [[1.3, 1.95]], vis: [0.9, 3.0] });
    palEls[2].style.borderColor = lt > 1.15 && lt < 1.95 ? '#9A6CFF' : '';
    if (lt >= 1.3 && lt < 1.95) pose(ghost, { x: cur.x - CONTENT.x - 100, y: cur.y - CONTENT.y - 65, s: lerp(0.5, 1, Ease.outBack(prog(lt, 1.3, 1.5))), r: -3 });
    else ghost.style.opacity = 0;
    slot.style.opacity = lt < 1.95 ? (lt > 0.62 ? 1 : 0) : 0;
    slot.style.borderColor = lt > 1.6 && lt < 1.95 ? '#9A6CFF' : '#3a3650';
    if (lt < 1.95) donut.style.opacity = 0;
    else pose(donut, popIn(lt, 1.95, { from: 0.9, dy: 0, f: 3 }));
    let a0 = 0;
    arcs.forEach((a, i) => {
      const k = Ease.outCubic(prog(lt, 2.0 + i * 0.07, 2.4 + i * 0.07));
      const len = a.v / 100 * CIRC * k;
      a.setAttribute('stroke-dasharray', `${Math.max(0, len - 3)} ${CIRC}`);
    });
    chap(lt, 0.35, 2.6);
  };
});

// =====================================================================
// 8. Deploy (30.0 – 32.15)
// =====================================================================
scene('deploy', 30.0, 32.15, s => {
  const S = s.start;
  const A = appWindow(s, { active: 'deploy', crumb: 'Deployment' });
  const ct = A.content;
  const L = box(30, 24, 760, 756, {}, 'card');
  L.append(h('div', { class: 'abs', style: { left: '26px', top: '22px' } }, h('div', { style: { fontSize: '23px', fontWeight: 650 } }, 'Package churn-model · run-04'), h('div', { class: 'cs', style: { fontSize: '15px', marginTop: '4px' } }, 'Pick a target. DLWAY checks the bundle before you ship it.')));
  const TG = [['globe', 'Browser', 'TensorFlow.js'], ['terminal', 'Server', 'ONNX runtime'], ['package', 'Service', 'HTTP wrapper']];
  TG.forEach(([ic, n, sub], i) => {
    const on = i === 0;
    const el = box(26 + i * 240, 96, 226, 92, { borderRadius: '12px', background: on ? 'rgba(154,108,255,.12)' : '#17161f', border: on ? '2px solid #9A6CFF' : '1px solid #2a2838', padding: '16px', boxSizing: 'border-box', display: 'flex', gap: '12px', alignItems: 'center' });
    el.append(h('span', { style: { width: '40px', height: '40px', borderRadius: '10px', background: on ? 'linear-gradient(120deg,#7C48F9,#B84AEB)' : '#24222f', display: 'grid', placeItems: 'center' } }, icon(ic, 20, '#fff')),
      h('div', null, h('div', { style: { fontSize: '18px', fontWeight: 650 } }, n), h('div', { class: 'cs mono', style: { fontSize: '13px' } }, sub)));
    L.append(el);
  });
  const CHECKS = [['Weights exported', '86.5 KB · 21,633 parameters'], ['Input schema matches the training data', '19 features, same order and types'], ['Smoke test passed', '100 / 100 predictions in range'], ['Bundle ready', 'churn-model-run04.zip']];
  const checks = CHECKS.map(([a, b], i) => {
    const ring = h('span', { style: { width: '34px', height: '34px', borderRadius: '50%', border: '2px solid #3a3650', display: 'grid', placeItems: 'center', boxSizing: 'border-box', flex: 'none' } });
    const ic = icon('check', 19, '#fff', 3);
    ring.append(ic);
    const el = box(26, 222 + i * 78, 708, 64, { display: 'flex', alignItems: 'center', gap: '16px', borderBottom: '1px solid #22202d' });
    el.append(ring, h('div', null, h('div', { style: { fontSize: '19px', fontWeight: 600 } }, a), h('div', { class: 'cs mono', style: { fontSize: '13.5px', marginTop: '2px' } }, b)));
    L.append(el); el.ring = ring; el.ic = ic; return el;
  });
  const ship = box(26, 560, 708, 66, { height: '66px', fontSize: '22px', borderRadius: '14px' }, 'btn');
  const rocket = h('span', { style: { display: 'inline-block' } }, icon('rocket', 24, '#fff'));
  const shipLbl = h('span', null, 'Ship it');
  ship.append(rocket, shipLbl);
  const done = box(26, 646, 708, 40, { display: 'flex', alignItems: 'center', gap: '10px', color: '#86efac', fontSize: '17px' });
  done.append(icon('circle-check', 20, '#4ade80'), 'Downloaded churn-model-run04.zip · ready for a browser or a server');
  L.append(ship, done);

  const Rc = box(810, 24, 696, 756, {}, 'card');
  Rc.append(h('div', { class: 'abs', style: { left: '26px', top: '22px', fontSize: '23px', fontWeight: 650 } }, 'Use it anywhere'));
  const JS = [
    [['kw', 'import'], ' * ', ['kw', 'as'], ' tf ', ['kw', 'from'], ' ', ['st', '"@tensorflow/tfjs"'], ';'],
    [''],
    [['kw', 'const'], ' model = ', ['kw', 'await'], ' tf.', ['fn', 'loadLayersModel'], '('],
    ['  ', ['st', '"./churn-model/model.json"'], ');'],
    [''],
    [['kw', 'const'], ' risk = model.', ['fn', 'predict'], '(customer);'],
    [['cm', '// risk → 0.91, likely to churn']],
  ];
  const jsEls = JS.map((tk, i) => { const el = box(26, 86 + i * 32, 640, 32, { fontSize: '17.5px', lineHeight: '32px' }, 'code'); el.append(codeLine(tk)); Rc.append(el); return el; });
  const pred = box(26, 360, 644, 150, { borderRadius: '14px', background: '#17161f', border: '1px solid #2a2838', padding: '20px 22px', boxSizing: 'border-box' });
  const pfill = h('div', { style: { height: '100%', width: '0%', borderRadius: '6px', background: 'linear-gradient(90deg,#9A6CFF,#DE6EFE)' } });
  const pv = h('span', null, '0.00');
  pred.append(h('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } }, h('span', { class: 'cs mono', style: { fontSize: '14px' } }, 'customer 9305-CDSKC'), h('div', { style: { flex: 1 } }), h('span', { class: 'chip', style: { color: '#f0abfc', borderColor: 'rgba(222,110,254,.4)' } }, 'likely to churn')),
    h('div', { class: 'mono', style: { fontSize: '46px', fontWeight: 700, marginTop: '8px' } }, pv),
    h('div', { style: { height: '12px', borderRadius: '6px', background: '#22202d', marginTop: '8px' } }, pfill));
  Rc.append(pred);
  ct.append(L, Rc);

  const cursor = makeCursor(s.cam);
  const shipC = C(30 + 26 + 354, 24 + 560 + 33);
  [0.25, 0.5, 0.75, 1.0].forEach(t0 => sfx('tick', S + t0));
  sfx('click', S + 1.3);
  sfx('launch', S + 1.35);
  sfx('whoosh', S + 2.0);
  const chap = chapter(s, '06', 'Ship', 'Package for the browser or a server');
  scrim(s);

  return (lt, t) => {
    camera(s, lt, t, [
      [0, K(C(400, 330), 1.42, { rz: 1.5 })],
      [1.05, K(C(410, 420), 1.42)],
      [1.4, K(C(420, 560), 1.46)],
      [1.8, K(C(760, 420), 1.04), Ease.inOutQuart],
      [2.15, K(C(760, 420), 1.07)],
    ], 0.5, [1.3]);
    moveIn(s, lt, { scale: 1.25, blur: 22, dur: 0.18 });
    moveOut(s, lt, 2.0, { dx: -900 });
    checks.forEach((c, i) => {
      const t0 = 0.25 + i * 0.25;
      const on = lt >= t0;
      const k = spring(lt - t0, 3.2, 0.4);
      c.ring.style.background = on ? '#22c55e' : 'transparent';
      c.ring.style.borderColor = on ? '#22c55e' : '#3a3650';
      c.ring.style.transform = `scale(${on ? lerp(0.5, 1, k) : 1})`;
      c.ic.style.opacity = on ? 1 : 0;
      c.style.opacity = lt < t0 - 0.2 ? 0.45 : 1;
    });
    jsEls.forEach((el, i) => pose(el, riseIn(lt, 0.15 + i * 0.05, 0.4, 12, 0)));
    const fly = prog(lt, 1.35, 1.95);
    pose(rocket, { x: Ease.inCubic(fly) * 420, y: -Ease.inCubic(fly) * 360, r: 0, o: fly < 1 ? 1 : 0 });
    shipLbl.textContent = lt < 1.3 ? 'Ship it' : 'Shipped';
    ship.style.background = lt >= 1.3 ? 'linear-gradient(120deg,#16a34a,#22c55e)' : '';
    pose(done, Object.assign(riseIn(lt, 1.45, 0.4, 12, 0), { o: lt < 1.45 ? 0 : clamp((lt - 1.45) / 0.15) }));
    const pk = Ease.outCubic(prog(lt, 0.6, 1.4));
    pv.textContent = (0.91 * pk).toFixed(2);
    pfill.style.width = 91 * pk + '%';
    cursor.update(lt, [[0.1, shipC.x + 250, shipC.y - 220], [1.2, shipC.x, shipC.y, Ease.inOutQuart], [1.4, shipC.x + 6, shipC.y + 8], [1.95, shipC.x + 260, shipC.y + 160]], { clicks: [1.3], vis: [0.1, 2.0] });
    chap(lt, 0.25, 1.95);
  };
});

// =====================================================================
// 9. AI Copilot (32.0 – 34.0)
// =====================================================================
scene('copilot', 32.0, 34.0, s => {
  const S = s.start;
  const A = appWindow(s, { active: 'copilot', crumb: 'Model Builder' });
  const ct = A.content;
  ct.append(box(0, 0, 1016, 804, {}, 'dotgrid'));
  const LN = [
    { x: 300, y: 60, color: '#38bdf8', t: 'Input', p: 'shape (19,)', sh: '' },
    { x: 300, y: 158, color: '#9A6CFF', t: 'Dense', p: '256 · relu', sh: '' },
    { x: 300, y: 256, color: '#64748b', t: 'Dropout', p: '0.2', sh: '' },
    { x: 300, y: 354, color: '#9A6CFF', t: 'Dense', p: '64 · relu', sh: '' },
    { x: 300, y: 452, color: '#DE6EFE', t: 'Dense', p: '1 · sigmoid', sh: '' },
  ];
  LN.forEach((n, i) => { if (i) ct.append(box(464, LN[i - 1].y + 66, 2, 32, { background: '#6a58b0' })); });
  const lns = LN.map(lnode);
  ct.append(...lns);
  const es = box(300, 560, 330, 50, { borderRadius: '12px', border: '1px solid rgba(74,222,128,.4)', background: 'rgba(74,222,128,.08)', display: 'flex', alignItems: 'center', gap: '10px', padding: '0 16px', boxSizing: 'border-box', fontSize: '15px', color: '#86efac' }, 'mono');
  es.append(icon('timer-reset', 17, '#4ade80'), 'EarlyStopping · patience 5');
  ct.append(es);
  // validation loss mini chart, rising after epoch 35
  const mini = box(690, 60, 300, 200, {}, 'card');
  const pts = [];
  for (let e = 1; e <= 50; e++) pts.push([20 + (e - 1) / 49 * 260, 170 - (0.24 * Math.exp(-(e - 1) / 6) + Math.max(0, e - 35) * 0.006) / 0.26 * 110]);
  mini.append(h('div', { class: 'abs cs', style: { left: '16px', top: '14px', fontSize: '13px' } }, 'validation loss'),
    h('svg', { class: 'abs', width: 300, height: 200, style: { left: 0, top: 0 } }, h('rect', { x: 20 + 34 / 49 * 260, y: 40, width: 260 - 34 / 49 * 260, height: 140, fill: 'rgba(248,113,113,.1)' }), h('polyline', { points: polyPoints(pts), fill: 'none', stroke: '#DE6EFE', 'stroke-width': 2.5 })));
  ct.append(mini);

  const P = box(1016, 0, 520, 804, { background: '#100f17', borderLeft: '1px solid #24222f' });
  P.append(h('div', { class: 'abs', style: { left: '22px', right: '22px', top: 0, height: '60px', display: 'flex', alignItems: 'center', gap: '10px', borderBottom: '1px solid #211f2b' } },
    icon('sparkles', 20, '#DE6EFE'), h('span', { class: 'ct', style: { fontSize: '19px' } }, 'AI Copilot'), h('div', { style: { flex: 1 } }), h('span', { class: 'chip' }, icon('lock-keyhole', 14), 'Your own key')));
  const user = box(106, 84, 392, null, { borderRadius: '16px 16px 4px 16px', background: 'rgba(154,108,255,.18)', padding: '14px 18px', boxSizing: 'border-box', fontSize: '18px', lineHeight: '26px', color: '#f1eff9' });
  user.append('Why does validation loss go up after epoch 35?');
  const av = box(22, 196, 34, 34, { borderRadius: '50%', background: 'linear-gradient(120deg,#7C48F9,#DE6EFE)', display: 'grid', placeItems: 'center' });
  av.append(icon('sparkles', 17, '#fff'));
  const ANSWER = 'The model starts to overfit. Add early stopping with a patience of 5 and raise Dropout to 0.3.';
  const ansWords = ANSWER.split(' ').map(w => h('span', null, w + ' '));
  const ans = box(70, 196, 428, null, { fontSize: '18px', lineHeight: '28px', color: '#e6e3f0' });
  ans.append(...ansWords);
  const diff = box(22, 296, 476, 120, { borderRadius: '12px', background: '#0b0a10', border: '1px solid #24222f', padding: '12px 0', boxSizing: 'border-box', fontSize: '15px', lineHeight: '30px' }, 'mono');
  diff.append(h('div', { style: { background: 'rgba(248,113,113,.12)', color: '#fca5a5', padding: '0 16px' } }, '- layers.Dropout(0.2)'),
    h('div', { style: { background: 'rgba(74,222,128,.1)', color: '#86efac', padding: '0 16px' } }, '+ layers.Dropout(0.3)'),
    h('div', { style: { background: 'rgba(74,222,128,.1)', color: '#86efac', padding: '0 16px' } }, '+ EarlyStopping(patience=5)'));
  const applyLbl = h('span', null, 'Apply to model');
  const apply = box(22, 436, null, 40, {}, 'btn');
  apply.append(icon('wand-sparkles', 16), applyLbl);
  const explain = box(212, 436, null, 40, {}, 'btn ghost');
  explain.append('Explain more');
  P.append(user, av, ans, diff, apply, explain);
  ct.append(P);

  const cursor = makeCursor(s.cam);
  const applyC = C(1016 + 22 + 86, 436 + 20);
  sfx('pop', S + 0.12);
  sfx('stream', S + 0.4, { dur: 0.7 });
  sfx('click', S + 1.45);
  sfx('blip', S + 1.55);
  sfx('riser2', S + 1.0, { dur: 1.0 });
  flash(S + 2.0, 0.5, 0.12);
  const chap = chapter(s, '07', 'AI Copilot', 'Help in context, with your own key');
  scrim(s);

  return (lt, t) => {
    camera(s, lt, t, [
      [0, K(C(1270, 290), 1.42)],
      [1.3, K(C(1262, 390), 1.48)],
      [1.6, K(C(700, 330), 1.12), Ease.inOutQuart],
      [2.0, K(C(700, 330), 1.18)],
    ], 0.5, [1.45]);
    moveIn(s, lt, { dx: 900 });
    pose(user, Object.assign(popIn(lt, 0.12, { from: 0.8, dy: 20 }), {}));
    if (lt < 0.12) user.style.opacity = 0;
    pose(av, { o: lt > 0.35 ? 1 : 0 });
    ansWords.forEach((w, i) => { w.style.opacity = lt > 0.4 + i * 0.038 ? 1 : 0; });
    pose(diff, Object.assign(riseIn(lt, 1.05, 0.4, 14, 0), { o: lt < 1.05 ? 0 : clamp((lt - 1.05) / 0.15) }));
    [apply, explain].forEach((b, i) => pose(b, lt < 1.15 + i * 0.05 ? { o: 0 } : popIn(lt, 1.15 + i * 0.05, { from: 0.8, dy: 8 })));
    applyLbl.textContent = lt < 1.45 ? 'Apply to model' : 'Applied';
    apply.style.background = lt >= 1.45 ? 'linear-gradient(120deg,#16a34a,#22c55e)' : '';
    lns[2].pEl.textContent = lt >= 1.55 ? '0.3' : '0.2';
    const pk = prog(lt, 1.55, 2.0);
    lns[2].style.boxShadow = pk > 0 ? `0 0 0 2px rgba(74,222,128,${1 - pk}), 0 0 40px rgba(74,222,128,${0.5 * (1 - pk)})` : '';
    pose(es, lt < 1.6 ? { o: 0 } : popIn(lt, 1.6, { from: 0.7, dy: 10 }));
    cursor.update(lt, [[0.6, applyC.x + 260, applyC.y + 240], [1.35, applyC.x, applyC.y, Ease.inOutQuart], [1.5, applyC.x + 4, applyC.y + 6], [2.0, applyC.x - 120, applyC.y + 160]], { clicks: [1.45], vis: [0.6, 2.0] });
    chap(lt, 0.2, 1.95);
  };
});

// Pipelines: only seen in the montage.
scene('pipe', 999, 999, s => {
  const A = appWindow(s, { active: 'pipelines', crumb: 'Pipelines' });
  const ct = A.content;
  const c1 = box(30, 24, 1476, 330, {}, 'card');
  c1.append(h('div', { class: 'abs', style: { left: '26px', top: '22px', display: 'flex', alignItems: 'center', gap: '12px' } },
    icon('waypoints', 22, '#c8b6ff'), h('span', { style: { fontSize: '24px', fontWeight: 650 } }, 'nightly-churn-refresh'),
    h('span', { class: 'chip pur' }, icon('clock', 14), 'Every day · 06:00'), h('span', { class: 'chip' }, icon('zap', 14), 'When a new file lands'), h('span', { class: 'chip ok' }, icon('check', 14), 'Healthy')));
  const STEPS = [['hard-drive', 'Watch folder'], ['wand-sparkles', 'Clean'], ['brain-circuit', 'Score with run-04'], ['chart-column', 'Refresh dashboard']];
  STEPS.forEach(([ic, n], i) => {
    const el = box(26 + i * 360, 100, 300, 80, { borderRadius: '12px', background: '#17161f', border: '1px solid #2e2b3d', display: 'flex', alignItems: 'center', gap: '12px', padding: '0 18px', boxSizing: 'border-box', fontSize: '18px', fontWeight: 600 });
    el.append(h('span', { class: 'ic', style: { width: '36px', height: '36px', borderRadius: '9px', background: 'rgba(154,108,255,.16)', display: 'grid', placeItems: 'center' } }, icon(ic, 18, '#c8b6ff')), n);
    c1.append(el);
    if (i) c1.append(box(26 + i * 360 - 60, 139, 60, 2, { background: '#8f73ff' }));
  });
  c1.append(h('div', { class: 'abs cs', style: { left: '26px', top: '214px', fontSize: '15px' } }, 'Last 14 runs'));
  for (let i = 0; i < 14; i++) c1.append(box(26 + i * 40, 244, 30, 50, { borderRadius: '6px', background: i === 9 ? '#f59e0b' : '#22c55e', opacity: 0.85 }));
  const c2 = box(30, 374, 1476, 400, {}, 'card');
  c2.append(h('div', { class: 'abs ct', style: { left: '26px', top: '22px', fontSize: '19px' } }, 'Recent runs'));
  [['Today 06:00', 'schedule', '41 s'], ['Yesterday 14:12', 'new file: churn_oct.csv', '12 s'], ['Yesterday 06:00', 'schedule', '39 s'], ['Mon 06:00', 'schedule', '40 s']].forEach(([a, b, c], i) => {
    const el = box(26, 70 + i * 70, 1424, 56, { display: 'flex', alignItems: 'center', gap: '18px', borderBottom: '1px solid #22202d', fontSize: '17px', color: '#d7d4e3' });
    el.append(icon('circle-check', 20, '#4ade80'), h('span', { style: { width: '220px' } }, a), h('span', { class: 'mono cs', style: { flex: 1, fontSize: '15px' } }, b), h('span', { class: 'mono' }, c));
    c2.append(el);
  });
  ct.append(c1, c2);
  return (lt, t) => camera(s, lt, t, [[0, K(MID, 1.0)]], 0.4);
});

// =====================================================================
// 10. Montage: eight shots on eighth notes (34.0 – 36.0)
// =====================================================================
scene('montage', 34.0, 36.0, s => {
  const S = s.start;
  const byId = id => SCENES.find(x => x.id === id);
  const SHOTS = [
    ['hub', 4.7, K(C(520, 600), 2.0, { rz: -4 }), 'Kaggle'],
    ['hub', 3.3, K(C(780, 320), 2.1, { rz: 3 }), 'Hugging Face'],
    ['prep', 2.95, K(C(1250, 420), 2.0, { rz: -3 }), 'Python'],
    ['hub', 4.8, K(C(1300, 470), 2.3, { rz: 2 }), 'DuckDB'],
    ['build', 3.0, K(C(1180, 260), 2.0, { rz: -2 }), 'TensorFlow.js'],
    ['train', 2.4, K(C(520, 300), 1.9, { rz: 3 }), 'WebGPU'],
    ['pipe', 1.0, K(C(500, 160), 1.7, { rz: -3 }), 'Pipelines'],
    ['dash', 3.0, K(C(700, 380), 1.6, { rz: 2 }), 'Dashboards'],
  ];
  const top = document.getElementById('top');
  const layer = h('div', { class: 'abs', style: { inset: 0, display: 'none' } });
  const shade = h('div', { class: 'abs', style: { inset: 0, background: 'radial-gradient(ellipse 55% 45% at 50% 50%, rgba(12,11,16,.82), rgba(12,11,16,.35))' } });
  const word = h('div', { class: 'abs', style: { left: 0, right: 0, top: '440px', textAlign: 'center', fontSize: '170px', fontWeight: 700, letterSpacing: '-.045em', lineHeight: '200px', whiteSpace: 'nowrap' } });
  layer.append(shade, word);
  top.append(layer);
  SHOTS.forEach((_, i) => { sfx('hit', S + i * 0.25, { i }); flash(S + i * 0.25, 0.28, 0.09); });
  sfx('riser', S, { dur: 2.0 });
  GLOBAL.push(t => { layer.style.display = t >= S && t < s.end ? 'block' : 'none'; });

  return (lt, t) => {
    const i = clamp(Math.floor(lt / 0.25), 0, SHOTS.length - 1);
    const [id, slt, cam, w] = SHOTS[i];
    const sc = byId(id);
    sc.root.style.display = 'block';
    sc.root.style.transform = ''; sc.root.style.filter = 'none'; sc.root.style.opacity = 1;
    sc.update(slt, t);
    sc.root.style.transform = ''; sc.root.style.filter = 'none';
    sc.over.style.display = 'none';
    const k = (lt - i * 0.25) / 0.25;
    look(sc, Object.assign({}, cam, { z: cam.z * (1 + 0.1 * k), rz: cam.rz * (1 - 0.3 * k) }));
    if (word.textContent !== w) { word.textContent = ''; word.append(i % 2 ? h('span', { class: 'grad' }, w) : w); }
    pose(word, { s: lerp(1.16, 1, Ease.outExpo(clamp(k / 0.6))), blur: (1 - Ease.outExpo(clamp(k / 0.3))) * 8 });
  };
});

// =====================================================================
// 11. The promises (36.0 – 40.0)
// =====================================================================
scene('values', 36.0, 40.0, s => {
  const S = s.start;
  const bgSym = h('div', { class: 'abs', style: { left: '1180px', top: '-60px', opacity: 0.16 } }, symbol(1300, [[0, '#6234EA'], [1, '#B92FE3']]));
  const pl = h('div', { class: 'abs', style: { inset: 0 } });
  const tickP = particles(pl, 50, 9);
  s.cam.append(bgSym, pl);
  const ROWS = [['download', 'Nothing to', 'install.'], ['cloud-off', 'No cloud', 'GPU bill.'], ['lock', 'Your data stays', 'with you.']];
  const rows = ROWS.map(([ic, a, b], i) => {
    const tile = h('div', { style: { width: '124px', height: '124px', borderRadius: '32px', background: 'linear-gradient(135deg,#7C48F9,#B84AEB)', display: 'grid', placeItems: 'center', boxShadow: '0 20px 60px rgba(124,72,249,.45)', flex: 'none' } }, icon(ic, 60, '#fff', 2.2));
    const txt = h('div', { style: { fontSize: '104px', fontWeight: 650, letterSpacing: '-.04em', whiteSpace: 'nowrap' } }, a + ' ', h('span', { class: 'grad' }, b));
    const el = box(210, 230 + i * 210, 1600, 140, { display: 'flex', alignItems: 'center', gap: '46px' });
    el.append(tile, txt);
    s.cam.append(el);
    el.tile = tile; el.txt = txt;
    return el;
  });
  sfx('impact', S, { size: 0.7 });
  flash(S, 0.4, 0.3, '#efe6ff');
  sfx('slam', S + 1.0); sfx('slam', S + 2.0);
  sfx('swell', S + 3.0);
  WIPES.push(40.0);
  sfx('wipe', S + 3.75, { dur: 0.5 });

  return (lt, t) => {
    camera(s, lt, t, [[0, K(MID, 1.0, { rz: -0.6 })], [4.0, K({ x: 990, y: 540 }, 1.07, { rz: 0.6 }), Ease.linear]], 0.6, [0, 1, 2]);
    pose(bgSym, { y: -lt * 30, x: -lt * 10, o: 0.16 });
    tickP(t);
    rows.forEach((r, i) => {
      const t0 = i * 1.0;
      const k = Ease.outExpo(prog(lt, t0, t0 + 0.5));
      const tileP = popIn(lt, t0, { from: 0.2, dy: 0, f: 2.8, z: 0.45 });
      pose(r.tile, Object.assign(tileP, { r: (1 - spring(lt - t0, 2.4, 0.5)) * -25, o: lt < t0 ? 0 : 1 }));
      pose(r.txt, { x: (1 - k) * -80, o: lt < t0 ? 0 : clamp((lt - t0) / 0.1), blur: (1 - k) * 14 });
      const dim = lt >= t0 + 1.0 && lt < 3.0 ? 0.42 : 1;
      const out = Ease.inExpo(prog(lt, 3.5 + i * 0.05, 3.85 + i * 0.05));
      r.style.opacity = dim;
      r.style.transform = `translateX(${-out * 1400}px)`;
      r.style.filter = out > 0.02 ? `blur(${out * 20}px)` : 'none';
    });
  };
});

// =====================================================================
// 12. End card (40.0 – 44.0)
// =====================================================================
scene('end', 40.0, 47.0, s => {
  // Social cut: both ways to use DLWAY, the browser and the desktop app, on the closing card.
  const S = s.start;
  const bigSym = h('div', { class: 'abs', style: { left: '1060px', top: '-120px', opacity: 0.13 } }, symbol(1450, [[0, '#6234EA'], [1, '#B92FE3']]));
  const glow = h('div', { class: 'abs', style: { left: '260px', top: '40px', width: '1400px', height: '700px', background: 'radial-gradient(ellipse 50% 50% at 50% 50%, rgba(124,72,249,.4), rgba(124,72,249,0) 70%)' } });
  const pl = h('div', { class: 'abs', style: { inset: 0 } });
  const tickP = particles(pl, 70, 21);
  const wm = wordmark(820);
  const wmEl = h('div', { class: 'abs', style: { left: (960 - 410) + 'px', top: (300 - wm.height / 2) + 'px' } }, wm.svg);
  const tag = words('Data to deployed model.');
  const tagEl = h('div', { class: 'abs', style: { left: 0, right: 0, top: '432px', textAlign: 'center', fontSize: '60px', fontWeight: 650, letterSpacing: '-.025em' } }, tag);
  const tag2 = words('In your browser, or on your desktop.', 'grad');
  const tag2El = h('div', { class: 'abs', style: { left: 0, right: 0, top: '520px', textAlign: 'center', fontSize: '44px', fontWeight: 600, letterSpacing: '-.02em' } }, tag2);
  const option = (ic, title, sub) => {
    const shimmer = h('div', { class: 'abs', style: { top: 0, bottom: 0, width: '120px', background: 'linear-gradient(90deg, transparent, rgba(255,255,255,.28), transparent)', transform: 'skewX(-24deg)', opacity: 0 } });
    const el = h('div', { class: 'abs', style: { top: '640px', width: '540px', padding: '2px', borderRadius: '24px', background: 'linear-gradient(120deg,#9A6CFF,#DE6EFE)', boxShadow: '0 0 60px rgba(184,74,235,.4)' } },
      h('div', { style: { position: 'relative', overflow: 'hidden', display: 'flex', alignItems: 'center', gap: '22px', height: '116px', padding: '0 30px', borderRadius: '22px', background: '#121019' } },
        h('div', { style: { width: '64px', height: '64px', borderRadius: '16px', display: 'grid', placeItems: 'center', background: 'rgba(154,108,255,.18)', flex: 'none' } }, icon(ic, 34, '#DE6EFE', 2.2)),
        h('div', null,
          h('div', { style: { fontSize: '34px', fontWeight: 700, color: '#fff', letterSpacing: '-.01em', whiteSpace: 'nowrap' } }, title),
          h('div', { style: { fontSize: '23px', color: '#bcb8cc', marginTop: '4px', whiteSpace: 'nowrap' } }, sub)),
        shimmer));
    el.shimmer = shimmer;
    return el;
  };
  const web = option('globe', 'dlway.org', 'Open it in your browser');
  const desk = option('download', 'Windows · macOS · Linux', 'Download the desktop app');
  web.style.left = '400px';
  desk.style.left = '980px';
  const foot = h('div', { class: 'abs mono', style: { left: 0, right: 0, top: '930px', textAlign: 'center', fontSize: '19px', letterSpacing: '.28em', color: '#a2a1a6' } }, 'FREE FOR NON-COMMERCIAL USE', h('span', { style: { color: '#55526a' } }, '   /   '), 'SOURCE ON GITHUB');
  const fade = h('div', { class: 'abs', style: { inset: 0, background: '#000' } });
  s.cam.append(bigSym, glow, pl, wmEl, tagEl, tag2El, web, desk, foot);
  s.over.append(fade);
  sfx('impact', S, { size: 1.2 });
  flash(S, 0.35, 0.3, '#efe6ff');
  sfx('pop', S + 1.5);
  sfx('pop', S + 1.7);
  sfx('shimmer', S + 3.0);
  sfx('shimmer', S + 4.0);
  sfx('shimmer', S + 5.35);

  return (lt, t) => {
    camera(s, lt, t, [[0, K(MID, 1.0)], [7.0, K(MID, 1.05), Ease.linear]], 0.4, [0]);
    const slam = Ease.outExpo(prog(lt, 0, 0.45));
    partPose(wm.parts.A, { s: lerp(1.9, 1, slam), o: 1 });
    [['W', 0.08, 80], ['L', 0.14, 120], ['D', 0.2, 160], ['Y', 0.1, -90]].forEach(([k, t0, dx]) => {
      const e = Ease.outExpo(prog(lt, t0, t0 + 0.55));
      partPose(wm.parts[k], { x: dx * (1 - e), o: clamp((lt - t0) / 0.15) });
    });
    const gl = lerp(60, 14, Ease.outCubic(prog(lt, 0, 1.2)));
    wm.svg.style.filter = `drop-shadow(0 0 ${gl.toFixed(1)}px rgba(184,74,235,.8))`;
    glow.style.opacity = 0.75 + 0.25 * Math.max(0, 1 - (lt % 0.5) / 0.5) * (1 - prog(lt, 2, 3));
    pose(bigSym, { y: -lt * 8, s: 1 + lt * 0.015, o: 0.13 });
    tickP(t);
    wordsIn(tag, lt, 0.55, 0.07, 0.6);
    wordsIn(tag2, lt, 2.45, 0.06, 0.6);
    // the two ways in pop up together, and each one bumps when the voice names it
    [[web, 1.5, [3.0, 5.35]], [desk, 1.7, [4.0]]].forEach(([el, t0, times]) => {
      const k = popIn(lt, t0, { from: 0.85, dy: 24, f: 2.4 });
      const said = times.filter(x => lt >= x).pop() ?? times[0];
      const bump = lt >= said ? 0.06 * Math.exp(-(lt - said) / 0.18) * Math.cos((lt - said) * 18) : 0;
      el.style.transform = `translateY(${k.y}px) scale(${k.s + bump})`;
      el.style.opacity = lt < t0 ? 0 : k.o;
      const sk = prog(lt, said, said + 0.7);
      el.shimmer.style.left = lerp(-160, 620, sk) + 'px';
      el.shimmer.style.opacity = sk > 0 && sk < 1 ? 1 : 0;
    });
    pose(foot, Object.assign(riseIn(lt, 2.4, 0.6, 14, 0), { o: lt < 2.4 ? 0 : clamp((lt - 2.4) / 0.3) }));
    fade.style.opacity = Ease.inOutCubic(prog(lt, 6.35, 6.95));
  };
});
