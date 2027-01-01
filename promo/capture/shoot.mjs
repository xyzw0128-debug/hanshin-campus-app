// 사용법: node promo/capture/shoot.mjs  → promo/shots/*.png (실제 앱 화면 + 가상 데이터)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer, loadConfigFromFile } from 'vite';
import { config, state, NOW } from './seed.mjs';

const here = import.meta.dirname, out = path.join(here, '../shots');
fs.mkdirSync(out, { recursive: true });
const loaded = await loadConfigFromFile({ command: 'serve', mode: 'development' }, path.join(here, 'vite.config.ts'));
const server = await createServer(loaded.config);
await server.listen();
const chrome = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=9378', '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'hs-cap-')), '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', 'about:blank']);
const wait = ms => new Promise(r => setTimeout(r, ms));
let t;
for (let i = 0; i < 40 && !t; i++) { await wait(300); try { t = (await (await fetch('http://127.0.0.1:9378/json')).json()).find(x => x.type === 'page'); } catch {} }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => (ws.onopen = r));
let id = 0; const pend = {};
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) pend[m.id](m.result); if (process.env.DEBUG && m.method === 'Runtime.consoleAPICalled') console.log('LOG', m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 250)); if (m.method === 'Runtime.exceptionThrown') console.log('ERR', m.params.exceptionDetails.exception?.description?.slice(0, 300)); };
const s = (method, params = {}) => new Promise(r => { pend[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
const ev = async x => (await s('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.value;
await s('Runtime.enable'); await s('Page.enable');
await s('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 3, mobile: true });
// 가짜 시각 + 가상 데이터 (처음 한 번만)
await s('Page.addScriptToEvaluateOnNewDocument', { source: `{
  const R=Date,d=${NOW}-R.now();window.Date=class extends R{constructor(...a){a.length?super(...a):super(R.now()+d)}static now(){return R.now()+d}};
  if(location.port==='4199'&&!localStorage.seeded){localStorage.seeded=1;
    localStorage['CapacitorStorage.hs_lms_config']=${JSON.stringify(JSON.stringify(config))};
    localStorage['CapacitorStorage.hs_lms_state']=${JSON.stringify(JSON.stringify(state))};}
}` });
await s('Page.navigate', { url: 'http://127.0.0.1:4199/' });
// 고정 대기 대신 데이터가 화면에 나올 때까지만 기다린다 (최대 15초)
for (let i = 0; i < 75 && !(await ev(`document.body.innerText.includes('3주차 과제')`)); i++) await wait(200);
await ev('document.fonts.ready.then(()=>1)'); await wait(300);
if (process.env.DEBUG) console.log(await ev(`JSON.stringify(Object.entries(localStorage).map(([k,v])=>[k,k==='hs_lms_debug_log'?v.slice(0,3500):v.length]))`));
const shot = async name => { const r = await s('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(r.data, 'base64')); };
const click = async text => { const ok = await ev(`(()=>{const b=[...document.querySelectorAll('button,[role=tab],a')].filter(x=>x.offsetParent&&(x.innerText||x.ariaLabel||'').replace(/\\d+|\\s/g,'')===${JSON.stringify(text)}).pop();b?.click();return !!b})()`); if (!ok) console.log('못 찾음:', text); await wait(450); };
await shot('today');
for (const [n, l] of [['learn', '학습'], ['class', '수업'], ['campus', '캠퍼스'], ['me', '나']]) { await click(l); await shot(n); if (n === 'class') { await click('출결'); await shot('attend'); } }
console.log((await ev('document.body.innerText'))?.slice(0, 300));
ws.close(); proc.kill(); await server.close(); process.exit(0);
