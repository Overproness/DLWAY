// Extra energy for the social cut, laid over the scenes without changing them:
//   - a zoom punch on every kick of the soundtrack (the times mirror music.py),
//   - an impact zoom, a blur and a colour split on every cut,
//   - a colour-split stutter on each shot of the montage.
// Everything is a pure function of t, like the rest of the page.

(function () {
  const layer = document.getElementById('scenes');
  layer.style.transformOrigin = '960px 540px';

  // Chromatic aberration: the red and blue channels are pulled apart by feOffset.
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', 0); svg.setAttribute('height', 0);
  svg.style.position = 'absolute';
  svg.innerHTML = `<filter id="rgbsplit" x="0" y="0" width="1920" height="1080" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
    <feColorMatrix in="SourceGraphic" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r"/>
    <feOffset in="r" dx="0" dy="0" result="ro"/>
    <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="g"/>
    <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="b"/>
    <feOffset in="b" dx="0" dy="0" result="bo"/>
    <feBlend mode="screen" in="ro" in2="g" result="rg"/>
    <feBlend mode="screen" in="rg" in2="bo"/>
  </filter>`;
  document.body.append(svg);
  const [offR, offB] = svg.querySelectorAll('feOffset');

  // Kicks, as music.py places them, with how hard each one punches.
  const KICKS = [];
  const kick = (t, amp) => KICKS.push([t, amp]);
  for (let b = 2; b < 12; b++) kick(b * 0.5, 0.006);
  [6.0, 6.5, 7.0, 7.25, 7.5].forEach(t => kick(t, 0.01));
  [1, 2, 3, 4, 5].forEach(t => kick(t, 0.02)); // the cold open's slams
  kick(8.0, 0.05); // first drop
  [9.0, 10.0, 10.5, 11.0, 11.5].forEach(t => kick(t, 0.012));
  for (let t = 12; t < 34 - 1e-6; t += 0.5) kick(t, (t - 12) % 2 === 0 ? 0.016 : 0.008);
  for (let t = 34; t < 36 - 1e-6; t += 0.25) kick(t, 0.014);
  kick(36.0, 0.045); // second drop
  for (let t = 36.5; t < 40 - 1e-6; t += 0.5) kick(t, (t - 36) % 2 === 0 ? 0.018 : 0.01);
  kick(40.0, 0.05); // end card

  // Cuts between scenes, and the drops, get the impact treatment.
  const CUTS = [[8.0, 1.3], [11.0, 1], [16.0, 1], [19.0, 1], [23.0, 1], [27.0, 1], [30.0, 1], [32.0, 1], [34.0, 0.8], [36.0, 1.3], [40.0, 1.2]];
  const STUTTERS = [];
  for (let k = 1; k < 8; k++) STUTTERS.push(34.0 + k * 0.25);
  // The one cut that had no sound of its own (the others already carry a whoosh or a wipe).
  sfx('whoosh', 11.0);

  GLOBAL.push(t => {
    let s = 1, blur = 0, split = 0;
    for (const [k, amp] of KICKS) {
      const d = t - k;
      if (d >= 0 && d < 0.4) s = Math.max(s, 1 + amp * Math.exp(-d / 0.09));
    }
    for (const [c, k] of CUTS) {
      const d = t - c;
      if (d >= 0 && d < 0.4) {
        s += 0.06 * k * (1 - Ease.outExpo(prog(t, c, c + 0.35)));
        blur = Math.max(blur, 7 * k * (1 - prog(t, c, c + 0.1)));
        split = Math.max(split, 16 * k * (1 - Ease.outQuad(prog(t, c, c + 0.26))));
      } else if (d < 0 && d > -0.08) {
        split = Math.max(split, 10 * k * prog(t, c - 0.08, c));
      }
    }
    for (const c of STUTTERS) {
      const d = t - c;
      if (d >= 0 && d < 0.15) split = Math.max(split, 9 * (1 - d / 0.15));
    }
    layer.style.transform = s > 1.0005 ? `scale(${s.toFixed(4)})` : '';
    offR.setAttribute('dx', split.toFixed(2));
    offB.setAttribute('dx', (-split).toFixed(2));
    const f = [];
    if (split > 0.3) f.push('url(#rgbsplit)');
    if (blur > 0.2) f.push(`blur(${blur.toFixed(2)}px)`);
    layer.style.filter = f.length ? f.join(' ') : 'none';
  });
})();
