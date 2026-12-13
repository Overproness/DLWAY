// Renders trailer.html frame by frame in headless Chrome and pipes the frames
// to ffmpeg. Also writes cues.json, the sound cues music.py turns into audio.
//
//   node render.mjs                      full video -> ../build/video.mp4
//   node render.mjs --from 11 --to 16    part of it
//   node render.mjs --stills 1,8.3,24    PNG stills for checking frames
//   node render.mjs --cues               only write cues.json
//
// CHROME and FFMPEG env vars override the binaries.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf('--' + k); return i < 0 ? d : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };
const FPS = +arg('fps', 30);
const OUT = path.resolve(arg('outdir', path.join(here, '..', 'build')));
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.woff2': 'font/woff2', '.wav': 'audio/wav', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const p = path.join(here, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!p.startsWith(here) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'trailer-chrome-'));
const chrome = spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
  '--hide-scrollbars', '--mute-audio', '--force-device-scale-factor=1', '--window-size=1920,1080', '--font-render-hinting=none',
  // Chrome will not start its sandbox as root (e.g. in WSL); the page is our own local file.
  ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), 'about:blank']);
const browserWs = await new Promise((res, rej) => {
  let buf = '';
  chrome.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) res(m[1]); });
  chrome.on('exit', c => rej(new Error('chrome exited ' + c + '\n' + buf)));
});
const dport = new URL(browserWs).port;
let pageWs;
for (let i = 0; i < 50 && !pageWs; i++) {
  const list = await (await fetch(`http://127.0.0.1:${dport}/json/list`)).json();
  pageWs = list.find(t => t.type === 'page')?.webSocketDebuggerUrl;
  if (!pageWs) await sleep(100);
}

const ws = new WebSocket(pageWs);
let nextId = 0;
const pending = new Map();
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id); pending.delete(m.id);
    m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
  } else if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails;
    console.error('PAGE ERROR:', d.exception?.description || d.text, `${d.url}:${d.lineNumber + 1}`);
  } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    console.error('PAGE console.error:', m.params.args.map(a => a.value ?? a.description).join(' '));
  }
};
await new Promise(r => (ws.onopen = r));
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++nextId; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `http://127.0.0.1:${port}/trailer.html?render` });
for (let i = 0; ; i++) {
  if (await evaluate('window.READY === true').catch(() => false)) break;
  if (i > 300) throw new Error('page never became ready');
  await sleep(100);
}

const cues = await evaluate('JSON.stringify({ duration: DURATION, bpm: BPM, cues: SFX.slice().sort((a, b) => a.t - b.t) })');
fs.writeFileSync(path.join(OUT, 'cues.json'), cues);
const duration = JSON.parse(cues).duration;

async function shot(t, format = 'jpeg') {
  await evaluate(`seek(${t})`);
  const { data } = await send('Page.captureScreenshot', format === 'png' ? { format: 'png' } : { format: 'jpeg', quality: 94, optimizeForSpeed: true });
  return Buffer.from(data, 'base64');
}

try {
  if (arg('cues', false)) {
    console.log('wrote', path.join(OUT, 'cues.json'));
  } else if (arg('stills', false)) {
    for (const t of String(arg('stills')).split(',').map(Number)) {
      const f = path.join(OUT, `still_${t.toFixed(2)}.png`);
      fs.writeFileSync(f, await shot(t, 'png'));
      console.log(f);
    }
  } else {
    const from = +arg('from', 0), to = +arg('to', duration);
    const out = path.resolve(arg('out', path.join(OUT, 'video.mp4')));
    const ff = spawn(process.env.FFMPEG || 'ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = new Promise((res, rej) => ff.on('exit', c => (c ? rej(new Error('ffmpeg exited ' + c)) : res())));
    const f0 = Math.round(from * FPS), f1 = Math.round(to * FPS);
    const start = Date.now();
    for (let f = f0; f < f1; f++) {
      const buf = await shot(f / FPS);
      if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
      if ((f - f0) % 60 === 0) console.log(`frame ${f - f0 + 1}/${f1 - f0}  ${((Date.now() - start) / 1000).toFixed(0)} s`);
    }
    ff.stdin.end();
    await done;
    console.log('wrote', out, `in ${((Date.now() - start) / 1000).toFixed(0)} s`);
  }
} finally {
  ws.close();
  await new Promise(r => { chrome.once('exit', r); chrome.kill(); });
  server.close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
