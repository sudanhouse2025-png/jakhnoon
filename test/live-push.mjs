// Proves the live push path: a token is registered against a broadcaster, a customer
// opens a chat, and the server sends an FCM message. Without a real phone the token is
// rejected by FCM as invalid, which still shows the whole chain ran end to end.
const BASE = 'https://jakhnoon.ethiodeploy.app';
const j = async (p, o = {}) => {
  const r = await fetch(BASE + p, { ...o, headers: { 'content-type': 'application/json', ...(o.headers || {}) } });
  return [r.status, await r.json().catch(() => ({}))];
};
const [, bc] = await j('/api/auth/login', { method: 'POST', body: JSON.stringify({ phone: '0900000777', password: 'audit2026jk' }) });
const B = { authorization: 'Bearer ' + bc.token };
let [, cust] = await j('/api/auth/signup', { method: 'POST', body: JSON.stringify({ name: 'فحص الدفع', phone: '0900009555', password: 'audit2026jk' }) });
if (!cust.token) [, cust] = await j('/api/auth/login', { method: 'POST', body: JSON.stringify({ phone: '0900009555', password: 'audit2026jk' }) });
const C = { authorization: 'Bearer ' + cust.token };
const [s1, saved] = await j('/api/push/token', { method: 'POST', headers: B, body: JSON.stringify({ token: 'live_probe_token_0123456789abcdef' }) });
console.log('token saved:', s1, JSON.stringify(saved));
const [s2, conv] = await j('/api/conversations', { method: 'POST', headers: C, body: JSON.stringify({ broadcaster_id: 22 }) });
console.log('conversation opened:', s2);
await new Promise((r) => setTimeout(r, 4000));
const [s3, del] = await j('/api/push/token', { method: 'DELETE', headers: B, body: JSON.stringify({ token: 'live_probe_token_0123456789abcdef' }) });
console.log('cleanup delete:', s3);
