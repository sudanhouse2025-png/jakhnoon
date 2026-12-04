import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:8100';
const OUT = '/downloads/jakhnoon/shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = async (p, o = {}) => {
  const r = await fetch(BASE + p, { ...o, headers: { 'content-type': 'application/json', ...(o.headers || {}) } });
  return [r.status, await r.json().catch(() => ({}))];
};
const [, admin] = await j('/api/auth/login', { method: 'POST', body: JSON.stringify({ role: 'admin', username: 'admin', password: 'jakhnoon123' }) });
const A = { authorization: 'Bearer ' + admin.token };
const [, bc] = await j('/api/admin/broadcasters', { method: 'POST', headers: A, body: JSON.stringify({ name: 'مبث الفحص', phone: '0912345678', bio: 'فحص', password: 'test12345', packages: [{ minutes: 15, price: 30000 }] }) });
const bcId = bc.broadcaster ? bc.broadcaster.id : bc.id;
const [, cust] = await j('/api/auth/signup', { method: 'POST', body: JSON.stringify({ name: 'عميل الفحص', phone: '0999111222', password: 'test12345' }) });
const C = { authorization: 'Bearer ' + cust.token };
const [, conv] = await j('/api/conversations', { method: 'POST', headers: C, body: JSON.stringify({ broadcaster_id: bcId }) });
const [, pk] = await j(`/api/conversations/${conv.conversation.id}/packages`, { headers: C });
const [, agree] = await j(`/api/conversations/${conv.conversation.id}/agree`, { method: 'POST', headers: C, body: JSON.stringify({ package_id: pk.packages[0].id }) });
const aid = agree.agreement.id;
await j(`/api/agreements/${aid}/payment`, { method: 'POST', headers: C, body: JSON.stringify({ method_id: agree.methods[0].id, reference: 'NAME-1' }) });
// a second booking on another broadcaster, to show the duplicate-reference error in the UI
const [, bc2] = await j('/api/admin/broadcasters', { method: 'POST', headers: A, body: JSON.stringify({ name: 'مبث تاني', phone: '0912000111', bio: 'فحص', password: 'test12345', packages: [{ minutes: 15, price: 20000 }] }) });
const bc2Id = bc2.broadcaster ? bc2.broadcaster.id : bc2.id;

const b = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: 'new', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 430, height: 932, deviceScaleFactor: 2 });
await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
await p.evaluate((t) => localStorage.setItem('jk_token_customer', t), cust.token);
await p.goto(BASE + '/', { waitUntil: 'networkidle2' });
await sleep(2200);
// open the chat with the second broadcaster and try to reuse the same reference
const opened = await p.evaluate(async (id) => {
  const r = await fetch(`/api/conversations`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + localStorage.getItem('jk_token_customer') }, body: JSON.stringify({ broadcaster_id: id }) });
  return r.status;
}, bc2Id);
console.log('second conversation:', opened);
await p.goto(BASE + '/', { waitUntil: 'networkidle2' });
await sleep(2000);
await p.evaluate(() => { const el = Array.from(document.querySelectorAll('.tab')).find((x) => x.textContent.includes('محادثاتي')); if (el) el.click(); });
await sleep(1500);
await p.screenshot({ path: `${OUT}/59-customer-chats-list.png` });
await b.close();
console.log('done');
