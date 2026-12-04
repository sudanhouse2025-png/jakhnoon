import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:8099';
const OUT = '/downloads/jakhnoon/shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (path, body, token) => fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());

const admin = await post('/api/auth/login', { role: 'admin', username: 'admin', password: 'jakhnoon123' });
const bc = await post('/api/admin/broadcasters', { name: 'هبة', phone: '0912345678', bio: 'خريجة آداب، بقدم جلسات فضفضة بالعربي السوداني.', price_per_minute: 1500 }, admin.token);

const browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: 'new', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--font-render-hinting=none'] });
const p = await browser.newPage();
await p.setViewport({ width: 430, height: 932, deviceScaleFactor: 2 });
await p.goto(BASE + '/', { waitUntil: 'networkidle2' });
await sleep(700);
await p.screenshot({ path: `${OUT}/35-single-login.png` });

// the room, entered with the same phone and password
await p.goto(BASE + '/room/', { waitUntil: 'networkidle2' });
await sleep(500);
await p.type('#phone', '0912345678');
await p.type('#password', bc.password);
await p.click('#go');
await sleep(1800);
await p.screenshot({ path: `${OUT}/36-room-inbox.png` });

// a customer opens a chat while the room is open: the alert should land
const cust = await post('/api/auth/signup', { name: 'عوض', phone: '0999111333', password: 'secret123' });
await post('/api/conversations', { broadcaster_id: bc.broadcaster.id }, cust.token);
await sleep(1200);
await p.screenshot({ path: `${OUT}/37-room-alert.png` });
const toast = await p.evaluate(() => { const t = document.getElementById('alert-toast'); return t ? { text: t.textContent, shown: t.classList.contains('show') } : null; });
console.log('toast:', JSON.stringify(toast));
await browser.close();
