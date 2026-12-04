import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:8096';
const OUT = '/downloads/jakhnoon/shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (path, body, token) => fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());

const b = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: 'new', args: ['--no-sandbox', '--font-render-hinting=none'] });
const p = await b.newPage();
await p.setViewport({ width: 430, height: 932, deviceScaleFactor: 2 });
await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
await sleep(900);
await p.evaluate(() => { const el = Array.from(document.querySelectorAll('[data-mode]')).find((x) => x.textContent.includes('حساب جديد')); el.click(); });
await sleep(300);
await p.type('#name', 'عوض');
await p.type('#phone', '0999111555');
await p.type('#password', 'secret123');
await p.click('#submit');
await sleep(1800);
await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await sleep(700);
await p.screenshot({ path: `${OUT}/48-social-seeded.png` });
console.log('seeded row:', JSON.stringify(await p.evaluate(() => Array.from(document.querySelectorAll('#social a')).map((a) => [a.className, a.getAttribute('href')]))));

const admin = await post('/api/auth/login', { role: 'admin', username: 'admin', password: 'jakhnoon123' });
await post('/api/admin/settings', {
  social_facebook: 'https://facebook.com/jakhnoon',
  social_tiktok: 'https://tiktok.com/@jakhnoon',
  social_youtube: 'https://youtube.com/@jakhnoon',
  social_instagram: 'https://instagram.com/jakhnoon'
}, admin.token);
await p.reload({ waitUntil: 'domcontentloaded' });
await sleep(2000);
await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await sleep(800);
await p.screenshot({ path: `${OUT}/49-social-all-icons.png` });
await p.click('#support');
await sleep(1500);
await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await sleep(600);
await p.screenshot({ path: `${OUT}/50-support-with-social.png` });

const a = await b.newPage();
await a.setViewport({ width: 1180, height: 1000, deviceScaleFactor: 2 });
await a.goto(BASE + '/admin/', { waitUntil: 'domcontentloaded' });
await sleep(800);
await a.type('#password', 'jakhnoon123');
await a.evaluate(() => { const el = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('دخول')); el.click(); });
await sleep(1600);
await a.evaluate(() => { const el = Array.from(document.querySelectorAll('.nav-item, a, button')).find((x) => x.textContent.trim() === 'الإعدادات'); if (el) el.click(); });
await sleep(1500);
await a.evaluate(() => { const f = document.querySelector('#social_instagram'); if (f) f.scrollIntoView({ block: 'center' }); });
await sleep(500);
await a.screenshot({ path: `${OUT}/51-admin-social-fields.png` });
await b.close();
console.log('social shots ok');
