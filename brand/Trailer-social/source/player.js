// Live preview in a browser (click or space to play, arrows to scrub), or a
// still frame for render.mjs when the page is opened with ?render.

(async function () {
  const stage = document.getElementById('stage');
  const params = new URLSearchParams(location.search);
  const render = params.has('render');
  function fit() {
    if (render) return;
    const k = Math.min(innerWidth / W, innerHeight / H);
    stage.style.transform = `scale(${k})`;
    stage.style.left = (innerWidth - W * k) / 2 + 'px';
    stage.style.top = (innerHeight - H * k) / 2 + 'px';
  }
  addEventListener('resize', fit);
  fit();
  try { await Promise.all([document.fonts.load('600 40px "Instrument Sans"'), document.fonts.load('400 20px "JetBrains Mono"')]); } catch (e) { /* file:// preview */ }
  await document.fonts.ready;
  window.seek = seek;
  window.SFX = SFX;
  let cur = +params.get('t') || 0;
  seek(cur);
  window.READY = true;
  if (render) return;

  const audio = new Audio('music.wav');
  const hint = h('div', { id: 'hint' }, 'click / space: play · ← →: 1 s · , .: 1 frame');
  document.body.append(hint);
  let paused = true, t0 = 0;
  const clock = () => performance.now() / 1000;
  function play() {
    paused = false;
    audio.currentTime = cur;
    audio.play().catch(() => {});
    t0 = clock() - cur;
    requestAnimationFrame(loop);
  }
  function pause() { paused = true; audio.pause(); }
  function loop() {
    if (paused) return;
    cur = !audio.paused && !audio.ended && audio.readyState > 2 ? audio.currentTime : clock() - t0;
    if (cur >= DURATION) { pause(); cur = 0; seek(0); return; }
    seek(cur);
    hint.textContent = cur.toFixed(2) + ' s';
    requestAnimationFrame(loop);
  }
  function jump(dt) { cur = clamp(cur + dt, 0, DURATION - 0.01); if (paused) { seek(cur); hint.textContent = cur.toFixed(2) + ' s'; } else play(); }
  addEventListener('click', () => (paused ? play() : pause()));
  addEventListener('keydown', e => {
    if (e.key === ' ') { e.preventDefault(); paused ? play() : pause(); }
    if (e.key === 'ArrowRight') jump(1);
    if (e.key === 'ArrowLeft') jump(-1);
    if (e.key === '.') jump(1 / 30);
    if (e.key === ',') jump(-1 / 30);
  });
})();
