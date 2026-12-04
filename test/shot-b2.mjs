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
await j(`/api/agreements/${agree.agreement.id}/payment`, { method: 'POST', headers: C, body: JSON.stringify({ method_id: agree.methods[0].id, reference: 'NAME-1' }) });

const b = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: 'new', args: ['--no-sandbox'] });
const p = await b.newPage();
p.on('dialog', (d) => d.accept());
await p.setViewport({ width: 1280, height: 1000, deviceScaleFactor: 2 });
await p.goto(BASE + '/admin/', { waitUntil: 'domcontentloaded' });
await sleep(900);
await p.type('#password', 'jakhnoon123');
await p.evaluate(() => { const el = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('دخول')); if (el) el.click(); });
await sleep(2500);
// the transfer is approved elsewhere while this list is open: the press here must say why it failed
await j(`/api/admin/agreements/${agree.agreement.id}/review`, { method: 'POST', headers: A, body: JSON.stringify({ decision: 'approve' }) });
await p.evaluate(() => { const b = document.querySelector('[data-approve]'); if (b) b.click(); });
await sleep(1500);
await p.screenshot({ path: `${OUT}/60-admin-method-name-and-error.png` });
console.log('banner:', await p.evaluate(() => (document.getElementById('action-msg') || {}).textContent || 'none'));
await b.close();
