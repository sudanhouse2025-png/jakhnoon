// Group A verification against the live site: new booking, pause vs hard end, overview counter.
import WebSocket from 'ws';
const BASE = 'https://jakhnoon.ethiodeploy.app';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = async (p, o = {}) => {
  const r = await fetch(BASE + p, { ...o, headers: { 'content-type': 'application/json', ...(o.headers || {}) } });
  return [r.status, await r.json().catch(() => ({}))];
};
const token = (t) => ({ authorization: 'Bearer ' + t });

const [, admin] = await j('/api/auth/login', { method: 'POST', body: JSON.stringify({ role: 'admin', username: 'audit_admin', password: 'audit2026jk' }) });
const A = token(admin.token);
const [, bc] = await j('/api/auth/login', { method: 'POST', body: JSON.stringify({ phone: '0900000777', password: 'audit2026jk' }) });
const B = token(bc.token);

let [, cust] = await j('/api/auth/signup', { method: 'POST', body: JSON.stringify({ name: 'فحص المجموعة أ', phone: '0900009777', password: 'audit2026jk' }) });
if (!cust.token) [, cust] = await j('/api/auth/login', { method: 'POST', body: JSON.stringify({ phone: '0900009777', password: 'audit2026jk' }) });
const C = token(cust.token);

const [, conv] = await j('/api/conversations', { method: 'POST', headers: C, body: JSON.stringify({ broadcaster_id: 22 }) });
const convId = conv.conversation.id;
const [, pk] = await j(`/api/conversations/${convId}/packages`, { headers: C });
const pkg = pk.packages.find((p) => p.minutes === 15);

const [, a1] = await j(`/api/conversations/${convId}/agree`, { method: 'POST', headers: C, body: JSON.stringify({ package_id: pkg.id }) });
const id1 = a1.agreement.id;
console.log('booking 1:', a1.agreement.reference, 'minutes', a1.agreement.minutes);
const [, methods] = await j(`/api/agreements/${id1}`, { headers: C });
await j(`/api/agreements/${id1}/payment`, { method: 'POST', headers: C, body: JSON.stringify({ method_id: a1.methods[0].id, reference: 'AUDIT-A1' }) });
await j(`/api/admin/agreements/${id1}/review`, { method: 'POST', headers: A, body: JSON.stringify({ decision: 'approve' }) });
const [, en1] = await j(`/api/admin/agreements/${id1}/enable-call`, { method: 'POST', headers: A, body: JSON.stringify({ enabled: true }) });
console.log('enabled:', en1.agreement && en1.agreement.status);

const [, ct] = await j(`/api/agreements/${id1}/call-token`, { headers: C });
const [, bt] = await j(`/api/agreements/${id1}/call-token`, { headers: B });
const open = (t) => new Promise((res, rej) => { const w = new WebSocket(`${BASE.replace('https', 'wss')}/ws-call?token=${encodeURIComponent(t)}`); w.on('open', () => res(w)); w.on('error', rej); });
const cw = await open(ct.token);
const bw = await open(bt.token);
await sleep(6500);
const [, mid] = await j(`/api/agreements/${id1}`, { headers: C });
console.log('after 6s consumed:', mid.agreement.consumedSeconds, 'remaining:', mid.agreement.remainingSeconds);
cw.send(JSON.stringify({ type: 'bye' }));
await sleep(2500);
const [, paused] = await j(`/api/agreements/${id1}`, { headers: C });
console.log('PAUSE -> status:', paused.agreement.status, 'consumed:', paused.agreement.consumedSeconds, 'remaining:', paused.agreement.remainingSeconds);
await sleep(3000);
const [, paused2] = await j(`/api/agreements/${id1}`, { headers: C });
console.log('meter off while paused:', paused2.agreement.consumedSeconds === paused.agreement.consumedSeconds);
const [, pickup] = await j(`/api/agreements/${id1}/call-token`, { headers: C });
console.log('paused call can be picked up:', pickup.status === 200 || pickup.token ? 'yes' : JSON.stringify(pickup));
cw.send(JSON.stringify({ type: 'close' }));
await sleep(1500);
const [, closed] = await j(`/api/agreements/${id1}`, { headers: C });
console.log('HARD END -> status:', closed.agreement.status);
cw.close(); bw.close();

const [, a2] = await j(`/api/conversations/${convId}/agree`, { method: 'POST', headers: C, body: JSON.stringify({ package_id: pkg.id }) });
console.log('booking 2:', a2.agreement.reference, 'id', a2.agreement.id, 'old id', id1, 'fresh consumed:', a2.agreement.consumedSeconds);
const [, old] = await j('/api/admin/agreements', { headers: A });
const oldRow = old.agreements.find((x) => x.id === id1);
console.log('old record intact:', oldRow.status, oldRow.transactionRef);
const [, rNew] = await j(`/api/agreements/${a2.agreement.id}/rating`, { headers: C });
console.log('new booking rating (should be null):', JSON.stringify(rNew.rating));
const [, rateOld] = await j(`/api/agreements/${id1}/rating`, { method: 'POST', headers: C, body: JSON.stringify({ stars: 5, comment: 'فحص' }) });
console.log('rating the finished call:', rateOld.status);
await j(`/api/agreements/${a2.agreement.id}/payment`, { method: 'POST', headers: C, body: JSON.stringify({ method_id: a1.methods[0].id, reference: 'AUDIT-A2' }) });
const [, stats] = await j('/api/admin/stats', { headers: A });
console.log('overview:', JSON.stringify(stats.stats));
console.log('ids for cleanup: conv', convId, 'agreements', id1, a2.agreement.id, 'customer', cust.user && cust.user.id);
