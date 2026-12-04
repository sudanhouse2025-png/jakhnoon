import puppeteer from 'puppeteer-core';
const BASE = 'https://jakhnoon.ethiodeploy.app';
const OUT = '/downloads/jakhnoon/shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: 'new', args: ['--no-sandbox', '--font-render-hinting=none'] });
const p = await b.newPage();
await p.setViewport({ width: 430, height: 932, deviceScaleFactor: 2 });
await p.goto(BASE + '/', { waitUntil: 'networkidle2' });
await sleep(1500);
let r = await fetch(BASE + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'فحص الواجهة', phone: '0900009999', password: 'demo2026jk' }) });
let data = await r.json();
if (r.status !== 201) {
  r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: '0900009999', password: 'demo2026jk' }) });
  data = await r.json();
}
console.log('auth:', r.status, data.user ? data.user.phone : JSON.stringify(data));
await p.evaluate((tok, user) => { localStorage.setItem('jk_token_customer', tok); localStorage.setItem('jk_user_customer', JSON.stringify(user)); }, data.token, data.user);
await p.goto(BASE + '/', { waitUntil: 'networkidle2' });
await sleep(2500);
await p.screenshot({ path: `${OUT}/52-live-home-support.png` });
await p.click('#support');
await sleep(2000);
await p.screenshot({ path: `${OUT}/53-live-support-screen.png` });
console.log('support links:', JSON.stringify(await p.evaluate(() => Array.from(document.querySelectorAll('#sup-body a')).map((a) => a.getAttribute('href')))));
await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await sleep(600);
await p.screenshot({ path: `${OUT}/54-live-support-social.png` });
console.log('social:', JSON.stringify(await p.evaluate(() => Array.from(document.querySelectorAll('#social a')).map((a) => [a.className, a.getAttribute('href')]))));
await b.close();
