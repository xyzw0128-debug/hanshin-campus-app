// 사용법: node promo/render.mjs → promo/out/ 에 카드뉴스 PNG 5장, 포스터 PNG·PDF
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const here = import.meta.dirname, out = path.join(here, 'out'); fs.mkdirSync(out, { recursive: true });
const proc = spawn(process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--no-first-run', '--disable-background-networking', '--disable-component-update', '--remote-debugging-port=9379', '--allow-file-access-from-files', '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'hs-art-')), 'about:blank']);
const t0 = Date.now(), log = m => process.env.DEBUG && console.log(m, Date.now() - t0);
const wait = ms => new Promise(r => setTimeout(r, ms)); const base = 'http://127.0.0.1:9379/json';
for (let i = 0; i < 40; i++) { try { await fetch(base); break; } catch { await wait(200); } }
async function open(file, width, height, scale) {
  const t = await (await fetch(base + '/new?about:blank', { method: 'PUT' })).json(), ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => (ws.onopen = r));
  let id = 0; const pend = {}; ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) pend[m.id](m.result ?? m); else if (m.method === 'Page.loadEventFired') loaded(); };
  let loaded; const load = new Promise(r => (loaded = r));
  const s = (method, params = {}) => new Promise(r => { pend[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
  await s('Page.enable'); await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  await s('Page.navigate', { url: pathToFileURL(path.join(here, file)).href }); await load; log(file + ' 열림');
  const ok = await s('Runtime.evaluate', { expression: `document.fonts.ready.then(()=>[...document.fonts].some(f=>f.family.includes('Gasoek')&&f.status==='loaded'))`, awaitPromise: true, returnByValue: true });
  if (!ok.result.value) console.log('제목 글꼴을 못 불러옴:', file);
  log(file + ' 글꼴');
  return s;
}
const save = (n, r) => fs.writeFileSync(path.join(out, n), Buffer.from(r.data, 'base64'));
await Promise.all([
  (async () => { const s = await open('cards.html', 1080, 6750, 1); for (let i = 0; i < 5; i++) save(`card-${i + 1}.png`, await s('Page.captureScreenshot', { captureBeyondViewport: true, clip: { x: 0, y: i * 1350, width: 1080, height: 1350, scale: 1 } })); })(),
  (async () => { const s = await open('og.html', 1200, 630, 1); save('../../site/og.png', await s('Page.captureScreenshot', {})); log('og 끝'); })(),
  (async () => { const s = await open('poster.html', 1123, 1587, 3); save('poster-a3.png', await s('Page.captureScreenshot', {})); save('poster-a3.pdf', await s('Page.printToPDF', { printBackground: true, preferCSSPageSize: true })); })(),
]);
proc.kill(); process.exit(0);
