import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:8099';
const OUT = '/downloads/jakhnoon/shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: 'new', args: ['--no-sandbox', '--font-render-hinting=none'] });
const p = await b.newPage();
await p.setViewport({ width: 430, height: 932, deviceScaleFactor: 2 });
await p.goto(BASE + '/start', { waitUntil: 'networkidle2' });
await sleep(900);
await p.screenshot({ path: `${OUT}/33-start-page-video-slot.png`, fullPage: true });
console.log('shot placeholder');

// set the video from the admin API and check the slot turns into a player
const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'admin', username: 'admin', password: 'jakhnoon123' }) }).then((r) => r.json());
await fetch(BASE + '/api/admin/settings', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + login.token }, body: JSON.stringify({ explainer_video: 'https://youtu.be/dQw4w9WgXcQ' }) });
await p.goto(BASE + '/start', { waitUntil: 'domcontentloaded' });
await sleep(2500);
const hasFrame = await p.evaluate(() => !!document.querySelector('#video-slot iframe, #video-slot video'));
console.log('video element present:', hasFrame);
await p.screenshot({ path: `${OUT}/34-start-page-video-filled.png`, fullPage: true });
await b.close();
