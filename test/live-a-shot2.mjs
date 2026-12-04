import puppeteer from 'puppeteer-core';
const BASE = 'https://jakhnoon.ethiodeploy.app';
const OUT = '/downloads/jakhnoon/shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = async (p, o = {}) => {
  const r = await fetch(BASE + p, { ...o, headers: { 'content-type': 'application/json', ...(o.headers || {}) } });
  return [r.status, await r.json().catch(() => ({}))];
};
const [, bc] = await j('/api/auth/login', { method: 'POST', body: JSON.stringify({ phone: '0900000777', password: 'audit2026jk' }) });
const [, cust] = await j('/api/auth/login', { method: 'POST', body: JSON.stringify({ phone: '0900009777', password: 'audit2026jk' }) });

const launch = () => puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: 'new', args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage'] });

let b = await launch();
try {
  const c = await b.newPage();
  await c.setViewport({ width: 430, height: 932, deviceScaleFactor: 2 });
  await c.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await c.evaluate((t) => localStorage.setItem('jk_token_customer', t), cust.token);
  await c.goto(BASE + '/shared/call.html?agreement=6&role=customer', { waitUntil: 'domcontentloaded' });
  const bp = await b.newPage();
  await bp.setViewport({ width: 430, height: 932, deviceScaleFactor: 2 });
  await bp.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await bp.evaluate((t) => localStorage.setItem('jk_token_broadcaster', t), bc.token);
  await bp.goto(BASE + '/shared/call.html?agreement=6&role=broadcaster', { waitUntil: 'domcontentloaded' });
  await sleep(8000);
  await c.screenshot({ path: `${OUT}/55-live-call-running.png` });
  console.log('timer:', await c.evaluate(() => document.getElementById('timer').textContent));
  await c.click('#end');
  await sleep(900);
  await c.screenshot({ path: `${OUT}/56-live-pause-warning.png` });
  await c.click('#end');
  await sleep(1500);
  await c.screenshot({ path: `${OUT}/57-live-paused-keeps-minutes.png` });
  console.log('overlay:', await c.evaluate(() => [document.getElementById('ov-title').textContent, document.getElementById('ov-text').textContent, document.getElementById('hard-end').style.display]));
} catch (e) { console.log('call shots failed:', e.message.slice(0, 120)); }
await b.close();

b = await launch();
try {
  const a = await b.newPage();
  await a.setViewport({ width: 1280, height: 950, deviceScaleFactor: 2 });
  await a.goto(BASE + '/admin/', { waitUntil: 'domcontentloaded' });
  await sleep(1200);
  await a.type('#password', 'audit2026jk');
  await a.evaluate(() => { const el = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('دخول')); if (el) el.click(); });
  await sleep(3000);
  await a.screenshot({ path: `${OUT}/58-live-admin-counter.png` });
  console.log('admin shot ok');
} catch (e) { console.log('admin shot failed:', e.message.slice(0, 120)); }
await b.close();
