import puppeteer from 'puppeteer-core';
const BASE = 'https://jakhnoon.ethiodeploy.app';
const OUT = '/downloads/jakhnoon/shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = async (p, o = {}) => {
  const r = await fetch(BASE + p, { ...o, headers: { 'content-type': 'application/json', ...(o.headers || {}) } });
  return [r.status, await r.json().catch(() => ({}))];
};
const token = (t) => ({ authorization: 'Bearer ' + t });

const [, admin] = await j('/api/auth/login', { method: 'POST', body: JSON.stringify({ role: 'admin', username: 'audit_admin', password: 'audit2026jk' }) });
const A = token(admin.token);
const [, bc] = await j('/api/auth/login', { method: 'POST', body: JSON.stringify({ phone: '0900000777', password: 'audit2026jk' }) });
const [, cust] = await j('/api/auth/login', { method: 'POST', body: JSON.stringify({ phone: '0900009777', password: 'audit2026jk' }) });
const C = token(cust.token);
// booking 2 is the one waiting for review: approve and switch the call on
await j('/api/admin/agreements/6/review', { method: 'POST', headers: A, body: JSON.stringify({ decision: 'approve' }) });
const [, en] = await j('/api/admin/agreements/6/enable-call', { method: 'POST', headers: A, body: JSON.stringify({ enabled: true }) });
console.log('booking 2:', en.agreement && en.agreement.status, en.agreement && en.agreement.reference);

const b = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: 'new', args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const c = await b.newPage();
await c.setViewport({ width: 430, height: 932, deviceScaleFactor: 2 });
await c.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
await c.evaluate((t) => localStorage.setItem('jk_token_customer', t), cust.token);
await c.goto(BASE + '/shared/call.html?agreement=6&role=customer', { waitUntil: 'domcontentloaded' });
const bcPage = await b.newPage();
await bcPage.setViewport({ width: 430, height: 932, deviceScaleFactor: 2 });
await bcPage.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
await bcPage.evaluate((t) => localStorage.setItem('jk_token_broadcaster', t), bc.token);
await bcPage.goto(BASE + '/shared/call.html?agreement=6&role=broadcaster', { waitUntil: 'domcontentloaded' });
await sleep(9000);
await c.screenshot({ path: `${OUT}/55-live-call-running.png` });
await c.click('#end');
await sleep(700);
await c.screenshot({ path: `${OUT}/56-live-pause-warning.png` });
await c.click('#end');
await sleep(1200);
await c.screenshot({ path: `${OUT}/57-live-paused-keeps-minutes.png` });

const a = await b.newPage();
await a.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });
await a.goto(BASE + '/admin/', { waitUntil: 'domcontentloaded' });
await sleep(900);
await a.type('#password', 'audit2026jk');
await a.evaluate(() => { const el = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('دخول')); el.click(); });
await sleep(2600);
await a.screenshot({ path: `${OUT}/58-live-admin-counter.png` });
await b.close();
console.log('shots done');
