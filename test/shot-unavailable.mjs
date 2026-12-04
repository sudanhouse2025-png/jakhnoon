// Screenshot the customer checkout when no transfer method has an account number.
import puppeteer from 'puppeteer-core';

const BASE = process.env.BASE || 'http://127.0.0.1:8090';
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars']
});
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
page.on('pageerror', (e) => console.log('pageerror:', String(e)));

// a fresh customer
await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
await page.click('[data-mode="signup"]');
await new Promise((r) => setTimeout(r, 400));
await page.type('#name', 'عميل تجربة');
await page.type('#phone', '0911112233');
await page.type('#password', 'test1234');
await page.click('#submit');
await new Promise((r) => setTimeout(r, 2000));
console.log('after signup url:', page.url());

// open the first broadcaster card and go through the price sheet
await page.waitForSelector('[data-open]', { timeout: 15000 });
await page.click('[data-open]');
await new Promise((r) => setTimeout(r, 2000));
// optional: give one method a real number so the mixed state is visible too
if (process.env.MIXED === '1') {
  const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'jakhnoon123', role: 'admin' }) }).then((r) => r.json());
  const tok = login.token || (login.admin && login.admin.token);
  const res = await fetch(BASE + '/api/admin/settings', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: JSON.stringify({ transfer_methods: [
    { id: 'bankak', name: 'بنكك', number: '1234567890', note: 'حوّل على الرقم ده' },
    { id: 'wallet', name: 'محفظة موبايل', number: '', note: '' }
  ] }) });
  console.log('admin settings set:', res.status);
}
await page.waitForSelector('#agree', { timeout: 15000 });
await page.click('#agree');
await new Promise((r) => setTimeout(r, 1500));
await page.waitForSelector('#to-transfer', { timeout: 15000 });
await page.click('#to-transfer');
await new Promise((r) => setTimeout(r, 2000));
console.log('sheet text:');
console.log((await page.evaluate(() => document.body.innerText)).slice(0, 600));
await page.screenshot({ path: process.env.OUT || '/downloads/jakhnoon/shots/72-transfer-unavailable.png' });
await browser.close();
