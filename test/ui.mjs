import puppeteer from 'puppeteer-core';
import fs from 'fs';

const APP = 'http://localhost:8090';
const ADMIN = 'http://localhost:8091';
const OUT = process.env.OUT || '/downloads/jakhnoon/shots';
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/opt/google/chrome/chrome',
  headless: 'new',
  args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--font-render-hinting=none']
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function shot(page, name) { await sleep(350); await page.screenshot({ path: `${OUT}/${name}.png` }); console.log('shot', name); }
async function clickText(page, text, tag = 'button') {
  const ok = await page.evaluate((t, g) => {
    const el = Array.from(document.querySelectorAll(g)).find((e) => (e.textContent || '').trim().includes(t));
    if (el) { el.click(); return true; }
    return false;
  }, text, tag);
  if (!ok) throw new Error(`not found: ${text}`);
  await sleep(300);
}

const customer = await browser.newPage();
await customer.setViewport({ width: 400, height: 860, deviceScaleFactor: 2 });
await customer.goto(APP, { waitUntil: 'networkidle2' });
await sleep(600);
await shot(customer, '01-login');

await clickText(customer, 'حساب جديد');
await customer.type('#name', 'مازن');
await customer.type('#phone', '0999555333');
await customer.type('#password', '123456');
await clickText(customer, 'أنشئ الحساب');
await customer.waitForSelector('.bcard', { timeout: 8000 });
await shot(customer, '02-broadcasters');

await customer.evaluate(() => {
  const card = Array.from(document.querySelectorAll('.bcard')).find((c) => c.textContent.includes('نعمات'));
  card.querySelector('button').click();
});
await customer.waitForSelector('#text', { timeout: 8000 });
await customer.type('#text', 'السلام عليكم، عايزة أتكلم معاك شوية عن الغربة');
await customer.click('#send');
await sleep(800);
await shot(customer, '03-chat');

await customer.type('#text', 'رقمي 0912345678 كلمني واتساب');
await customer.click('#send');
await customer.waitForSelector('.banner', { timeout: 5000 });
await shot(customer, '04-phone-blocked');

const rec = await customer.$('#rec');
const box = await rec.boundingBox();
await customer.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await customer.mouse.down();
await sleep(2200);
await customer.mouse.up();
await sleep(1500);
await shot(customer, '05-voice-message');

await customer.click('#agree');
await customer.waitForSelector('#packages', { timeout: 6000 });
await sleep(400);
await shot(customer, '06-price');
await customer.click('[data-pkg]:nth-child(2)');
await sleep(900);
await shot(customer, '07-price-30');
await clickText(customer, 'موافق، كمّل');
await customer.waitForSelector('#ref', { timeout: 6000 });
await shot(customer, '08-transfer');
await customer.type('#ref', 'TRX-55221');
await clickText(customer, 'أرسل الطلب');
await customer.waitForSelector('.sheet .kv', { timeout: 6000 });
await sleep(600);
await shot(customer, '09-status-review');

const admin = await browser.newPage();
await admin.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1.5 });
admin.on('dialog', async (d) => { await d.accept(); });
await admin.goto(ADMIN, { waitUntil: 'networkidle2' });
await admin.waitForSelector('#password', { timeout: 8000 });
await admin.type('#password', 'jakhnoon123');
await clickText(admin, 'دخول');
await admin.waitForSelector('.stat', { timeout: 8000 });
await sleep(700);
await shot(admin, '10-admin-dashboard');

await clickText(admin, 'المبثين');
await admin.waitForSelector('table', { timeout: 6000 });
await shot(admin, '11-admin-broadcasters');
await clickText(admin, '+ مبث جديد');
await admin.waitForSelector('.modal', { timeout: 5000 });
await admin.type('#m-name', 'هبة');
await admin.type('#m-phone', '0912777888');
await admin.type('#m-bio', 'خريجة آداب، بتحب الحكي الهادي والقصص. جلسات فضفضة بالعربي السوداني.');
await admin.evaluate(() => {
  const a = document.querySelector('[data-pk-price="0"]'); if (a) a.value = '30000';
  const b = document.querySelector('[data-pk-price="1"]'); if (b) b.value = '50000';
});
await shot(admin, '12-admin-new-broadcaster');
await clickText(admin, 'حفظ');
await sleep(1000);
await shot(admin, '13-admin-broadcaster-created');
await sleep(4200);
await admin.evaluate(() => document.querySelector('.modal-wrap')?.remove());

await clickText(admin, 'التحويلات');
await admin.waitForSelector('.transfer', { timeout: 6000 });
await shot(admin, '14-admin-transfers-pending');
await clickText(admin, 'تأكيد وصول المبلغ');
await sleep(1400);
await shot(admin, '15-admin-money-confirmed');
await clickText(admin, 'تشغيل المكالمة');
await sleep(1400);
await shot(admin, '16-admin-call-enabled');

// the admin sets the contact number and the social links
await clickText(admin, 'الإعدادات');
await admin.waitForSelector('#support_phone', { timeout: 6000 });
await admin.type('#support_phone', '0912345678');
await admin.type('#social_whatsapp', 'https://chat.whatsapp.com/JakhnoonDemo');
await admin.type('#social_facebook_group', 'https://facebook.com/groups/jakhnoon');
await admin.type('#social_facebook', 'https://facebook.com/jakhnoon');
await admin.type('#social_tiktok', 'https://tiktok.com/@jakhnoon');
await admin.type('#social_youtube', 'https://youtube.com/@jakhnoon');
await clickText(admin, 'حفظ');
await sleep(900);
await admin.evaluate(() => {
  const h = Array.from(document.querySelectorAll('#main h3')).find((x) => x.textContent.includes('التواصل'));
  if (h) h.scrollIntoView({ block: 'start' });
});
await shot(admin, '16b-admin-settings');

const bc = await browser.newPage();
await bc.setViewport({ width: 400, height: 860, deviceScaleFactor: 2 });
await bc.goto(`${APP}/room/`, { waitUntil: 'networkidle2' });
await bc.type('#phone', '0912000001');
await bc.type('#password', '123456');
await clickText(bc, 'دخول');
await bc.waitForSelector('.list-item', { timeout: 8000 });
await shot(bc, '17-broadcaster-inbox');
await bc.evaluate(() => document.querySelector('.list-item').click());
await bc.waitForSelector('#text', { timeout: 8000 });
await bc.type('#text', 'وعليكم السلام، أهلاً بيك. قوليلي أكتر');
await bc.click('#send');
await sleep(900);
await shot(bc, '18-broadcaster-chat');

// the customer's voice clip: the broadcaster listens once and it is gone
await bc.click('[data-play]');
await sleep(1800);
await shot(bc, '18b-voice-deleted');

const callC = await browser.newPage();
await callC.setViewport({ width: 400, height: 860, deviceScaleFactor: 2 });
await callC.goto(`${APP}/shared/call.html?agreement=1&role=customer`, { waitUntil: 'domcontentloaded' });
const callB = await browser.newPage();
await callB.setViewport({ width: 400, height: 860, deviceScaleFactor: 2 });
await callB.goto(`${APP}/shared/call.html?agreement=1&role=broadcaster`, { waitUntil: 'domcontentloaded' });
await sleep(9000);
for (const [label, p] of [['customer', callC], ['broadcaster', callB]]) {
  const info = await p.evaluate(() => ({
    status: document.getElementById('status')?.textContent,
    timer: document.getElementById('timer')?.textContent,
    pc: window.__jk?.pc?.connectionState,
    remote: !!document.getElementById('remote')?.srcObject
  })).catch(() => null);
  console.log('call', label, JSON.stringify(info));
  await p.bringToFront();
  await shot(p, `19-call-${label}`);
}

// admin blocks a customer: the phone and the device are shut out
await admin.bringToFront();
await clickText(admin, 'العملاء');
await admin.waitForSelector('table', { timeout: 6000 });
await admin.evaluate(() => { const b = document.querySelector('[data-block]'); if (b) b.click(); });
await sleep(1600);
await shot(admin, '20-admin-customers-blocked');

// the blocked customer opens the app and is turned away
const kicked = await browser.newPage();
await kicked.setViewport({ width: 400, height: 860, deviceScaleFactor: 2 });
await kicked.goto(`${APP}/`, { waitUntil: 'networkidle2' });
await sleep(900);
await shot(kicked, '21-blocked-customer');

// the blocked customer appeals to the admin
await kicked.evaluate(() => document.getElementById('appeal-open').click());
await kicked.type('#ap-name', 'مازن');
// the phone is already filled from the blocked session
await kicked.type('#ap-msg', 'أرجو مراجعة الحظر، ما خالفت القواعد.');
await shot(kicked, '21b-block-appeal');
await kicked.evaluate(() => document.getElementById('ap-send').click());
await sleep(1200);
await shot(kicked, '21c-block-appeal-sent');

// a clean device: the login screen with the social icons, and the broadcaster entry
const clean = await browser.createBrowserContext();
const loginPage = await clean.newPage();
await loginPage.setViewport({ width: 400, height: 860, deviceScaleFactor: 2 });
await loginPage.goto(APP, { waitUntil: 'networkidle2' });
await sleep(900);
await shot(loginPage, '22-login-social');

const applyPage = await clean.newPage();
await applyPage.setViewport({ width: 400, height: 860, deviceScaleFactor: 2 });
await applyPage.goto(`${APP}/room/`, { waitUntil: 'networkidle2' });
await applyPage.evaluate(() => document.getElementById('apply').click());
await applyPage.type('#ap-name', 'هبة عبد الله');
await applyPage.type('#ap-phone', '0912888999');
await applyPage.type('#ap-msg', 'خريجة آداب، بقدم جلسات فضفضة بالعربي السوداني.');
await shot(applyPage, '23-broadcaster-apply');
await applyPage.evaluate(() => document.getElementById('ap-send').click());
await sleep(1200);
await shot(applyPage, '23b-broadcaster-apply-sent');

await admin.bringToFront();
await clickText(admin, 'الطلبات');
await admin.waitForSelector('table', { timeout: 6000 });
await sleep(500);
await shot(admin, '24-admin-requests');

// «فتح حساب» on a broadcaster application opens the form pre-filled
await admin.evaluate(() => document.querySelector('[data-newbc]').click());
await sleep(700);
await shot(admin, '25-admin-request-to-account');
await admin.evaluate(() => document.querySelector('.modal-wrap')?.remove());

// supervisors: created by the admin, they only see the requests
await clickText(admin, 'المشرفين');
await admin.waitForSelector('#add-sup', { timeout: 6000 });
await admin.evaluate(() => document.getElementById('add-sup').click());
await admin.waitForSelector('#s-name', { timeout: 4000 });
await admin.type('#s-name', 'سارة عثمان');
await admin.type('#s-user', 'sara');
await admin.type('#s-pass', 'super123');
await shot(admin, '26-admin-new-supervisor');
await admin.evaluate(() => document.getElementById('s-save').click());
await sleep(1200);
await shot(admin, '27-admin-supervisors');

const supPage = await clean.newPage();
await supPage.setViewport({ width: 1356, height: 847, deviceScaleFactor: 1.5 });
await supPage.goto(`${ADMIN}`, { waitUntil: 'networkidle2' });
await supPage.waitForSelector('#password', { timeout: 8000 });
await supPage.evaluate(() => { document.getElementById('username').value = ''; });
await supPage.type('#username', 'sara');
await supPage.type('#password', 'super123');
await clickText(supPage, 'دخول');
await sleep(1500);
await shot(supPage, '28-supervisor-view');

await browser.close();
console.log('done');
