import puppeteer from 'puppeteer-core';
const APP = 'http://localhost:8099';
const OUT = '/downloads/jakhnoon/shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: 'new', args: ['--no-sandbox', '--font-render-hinting=none'] });

// phone-width customer view
const p = await browser.newPage();
await p.setViewport({ width: 430, height: 932, deviceScaleFactor: 2 });
await p.goto(APP + '/', { waitUntil: 'networkidle2' });
await sleep(600);
await p.evaluate(() => { const el = Array.from(document.querySelectorAll('[data-mode]')).find((x) => x.textContent.includes('حساب جديد')); el.click(); });
await sleep(300);
await p.type('#name', 'تجربة إعلان');
await p.type('#phone', '0999111222');
await p.type('#password', 'secret123');
await p.click('#submit');
await sleep(1800);
await p.screenshot({ path: `${OUT}/29-customer-list-top.png` });
await p.evaluate(() => { const h = document.querySelector('.ads-head'); if (h) h.scrollIntoView({ block: 'start' }); });
await sleep(500);
await p.screenshot({ path: `${OUT}/30-customer-ads-section.png` });
console.log('customer shots ok');

// admin table + modal
const a = await browser.newPage();
await a.setViewport({ width: 1356, height: 900, deviceScaleFactor: 1.5 });
await a.goto(APP + '/admin/', { waitUntil: 'networkidle2' });
await sleep(700);
await a.type('#password', 'jakhnoon123');
await a.evaluate(() => { const el = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('دخول')); el.click(); });
await sleep(1500);
await a.evaluate(() => { const el = Array.from(document.querySelectorAll('.nav-item, a, button')).find((x) => x.textContent.trim() === 'المبثين'); if (el) el.click(); });
await sleep(1400);
await a.screenshot({ path: `${OUT}/31-admin-broadcasters-with-ads.png` });
await a.evaluate(() => { const el = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('مبث جديد')); el.click(); });
await sleep(700);
await a.evaluate(() => { const c = document.querySelector('#m-display'); if (c) { c.checked = true; c.dispatchEvent(new Event('change')); } });
await sleep(300);
await a.screenshot({ path: `${OUT}/32-admin-ad-profile-modal.png` });
console.log('admin shots ok');
await browser.close();
