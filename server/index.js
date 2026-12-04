const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { db, getSetting, setSetting, DATA_DIR, ready, dbStatus } = require('./db');
const { hashPassword, verifyPassword, signToken, verifyToken, randomPassword } = require('./auth');
const fcm = require('./fcm');
const { checkMessage } = require('./phone');
const payments = require('./payments');
const storage = require('./storage');

// bumped on every deploy so /api/health shows which build is actually serving
const BUILD = '2026-12-04-no-placeholder-numbers';
const PORT = Number(process.env.PORT || 8090);
const ADMIN_PORT = Number(process.env.ADMIN_PORT || 8091);
const WEB_DIR = path.join(__dirname, '..', 'web');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.apk': 'application/vnd.android.package-archive',
  '.jpg': 'image/jpeg',
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav'
};

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(data),
    'cache-control': 'no-store'
  });
  res.end(data);
}

function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) { reject(new Error('body_too_large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('bad_json')); }
    });
    req.on('error', reject);
  });
}

function normalizePhone(raw) {
  const map = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
  return String(raw || '').replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (c) => map[c] || c).replace(/[^\d]/g, '');
}
const validPhone = (d) => d.length >= 7 && d.length <= 15;
// the same number arrives as 0994857753, 249994857753 or +249 99 485 7753.
// One canonical local form is stored, so all three find the same account.
function canonicalPhone(raw) {
  const d = normalizePhone(raw);
  if (d.startsWith('249') && d.length >= 11) return `0${d.slice(3)}`;
  return d;
}

// repeated wrong passwords: after five misses the same IP + account waits five minutes.
const LOGIN_MAX_FAILS = 5;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_LOCK_MS = 5 * 60 * 1000;
const loginFails = new Map();
const requestHits = new Map();
const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
function loginLockSeconds(key) {
  const rec = loginFails.get(key);
  if (!rec || !rec.until) return 0;
  const left = rec.until - Date.now();
  return left > 0 ? Math.ceil(left / 1000) : 0;
}
function noteLoginFail(key) {
  const now = Date.now();
  const rec = loginFails.get(key) || { count: 0, first: now, until: 0 };
  if (now - rec.first > LOGIN_WINDOW_MS) { rec.count = 0; rec.first = now; rec.until = 0; }
  rec.count += 1;
  if (rec.count >= LOGIN_MAX_FAILS) rec.until = now + LOGIN_LOCK_MS;
  loginFails.set(key, rec);
  if (loginFails.size > 5000) loginFails.clear();
}
const clearLoginFails = (key) => loginFails.delete(key);
const tooManyLogins = (res, wait) => json(res, 429, { error: 'too_many_attempts', message: `محاولات دخول كتيرة. استنى ${Math.ceil(wait / 60)} دقيقة وجرب تاني.` });

function auth(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  return verifyToken(token);
}
const requireRole = (ctx, role) => !!ctx && ctx.role === role;

// Advertising profiles: real rows in the broadcaster list so the app looks alive,
// but nothing can be booked, paid or called on them.
const displayPhone = () => `display-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const DISPLAY_ONLY_MESSAGE = 'البروفايل ده إعلاني للعرض بس، ما بقدر تحجز مكالمة معاه.';

const publicBroadcaster = (r) => ({
  id: r.id, name: r.name, bio: r.bio, active: !!r.active, displayOnly: !!r.display_only,
  pricePerMinute: r.price_per_minute, currency: r.currency,
  ratingAvg: r.rating_avg != null ? Number(r.rating_avg) : null,
  ratingCount: r.rating_count || 0
});

async function packagesFor(broadcasterId) {
  return await db.prepare('SELECT id, minutes, price FROM broadcaster_packages WHERE broadcaster_id = ? AND active = 1 ORDER BY minutes').all(broadcasterId);
}

async function setPackages(broadcasterId, packages) {
  await db.prepare('DELETE FROM broadcaster_packages WHERE broadcaster_id = ?').run(broadcasterId);
  const insert = db.prepare('INSERT INTO broadcaster_packages(broadcaster_id, minutes, price) VALUES(?, ?, ?)');
  const clean = (packages || [])
    .map((p) => ({ minutes: Math.round(Number(p.minutes)), price: Math.round(Number(p.price)) }))
    .filter((p) => p.minutes >= 1 && p.minutes <= 180 && p.price > 0);
  for (const p of clean) await insert.run(broadcasterId, p.minutes, p.price);
  return clean;
}

async function ratingSummary(broadcasterId) {
  const row = await db.prepare('SELECT COUNT(*) c, ROUND(AVG(stars), 1) a FROM ratings WHERE broadcaster_id = ?').get(broadcasterId);
  return { rating_avg: row.a, rating_count: row.c };
}

async function conversationFor(ctx, conversationId) {
  const conv = await db.prepare('SELECT * FROM conversations WHERE id = ?').get(Number(conversationId));
  if (!conv) return null;
  if (ctx.role === 'customer' && conv.customer_id !== ctx.id) return null;
  if (ctx.role === 'broadcaster' && conv.broadcaster_id !== ctx.id) return null;
  return conv;
}

function agreementView(row) {
  if (!row) return null;
  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    paymentFlow: row.payment_flow,
    paymentStatus: row.payment_status,
    minutes: row.minutes,
    pricePerMinute: row.price_per_minute,
    total: row.total_amount,
    currency: row.currency,
    hasReceipt: !!row.receipt_file,
    transferMethod: row.transfer_method,
    transferMethodName: row.transfer_method_name || row.transfer_method,
    transactionRef: row.transaction_ref,
    submittedAt: row.submitted_at,
    callEnabled: row.status === 'call_enabled',
    consumedSeconds: row.consumed_seconds || 0,
    remainingSeconds: Math.max(0, (row.minutes || 0) * 60 - (row.consumed_seconds || 0)),
    callEnabledAt: row.call_enabled_at,
    reviewNote: row.review_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

async function conversationView(conv, role) {
  const broadcaster = await db.prepare('SELECT * FROM broadcasters WHERE id = ?').get(conv.broadcaster_id);
  const customer = await db.prepare('SELECT id, name FROM customers WHERE id = ?').get(conv.customer_id);
  // the newest booking wins: an old finished call must not hide the new one
  const agreement = await db.prepare('SELECT * FROM agreements WHERE conversation_id = ? ORDER BY id DESC LIMIT 1').get(conv.id) || null;
  const last = await db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1').get(conv.id) || null;
  return {
    id: conv.id,
    status: conv.status,
    createdAt: conv.created_at,
    lastMessageAt: conv.last_message_at,
    purgedMessages: conv.purged_messages || 0,
    purgedAt: conv.purged_at || null,
    broadcaster: broadcaster ? publicBroadcaster(broadcaster) : null,
    customer: customer ? { id: customer.id, name: customer.name } : null,
    agreement: agreementView(agreement),
    lastMessage: last ? messageView(last, role) : null
  };
}

function messageView(row, role) {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderRole: row.sender_role,
    kind: row.kind,
    body: row.body,
    durationMs: row.duration_ms,
    voiceUrl: row.voice_file ? `/api/voice/${row.id}` : null,
    voiceGone: row.kind === 'voice' && !row.voice_file,
    openedAt: row.opened_at || null,
    expiresAt: row.expires_at || null,
    createdAt: row.created_at,
    mine: role ? row.sender_role === role : false
  };
}

// How long chat content is kept. The admin sets it in the panel (7 days by default);
// the same number drives the per-message expiry and the storage sweep.
const DEFAULT_RETENTION_DAYS = 7;
async function retentionDays() {
  const n = Number(await getSetting('retention_days', DEFAULT_RETENTION_DAYS));
  return Number.isFinite(n) && n >= 1 ? Math.min(365, Math.round(n)) : DEFAULT_RETENTION_DAYS;
}

// voice clips and receipt images live in Supabase Storage in production and on the
// data folder locally; the row keeps only the file name
function voiceKey(row) {
  return row.voice_file ? `voice/${path.basename(row.voice_file)}` : null;
}

async function dropVoiceFile(row) {
  const key = voiceKey(row);
  if (key) await storage.remove(key);
}

// deletes expired chat content; the conversation row stays as a record that a chat happened
let lastSweep = 0;
async function sweepOrphanFiles(force) {
  if (!force && Date.now() - lastSweep < 6 * 3600 * 1000) return 0;
  lastSweep = Date.now();
  try { return await storage.sweep('voice', await retentionDays()); } catch (err) { console.error('storage sweep failed', err.message); return 0; }
}

async function purgeExpired({ force = false } = {}) {
  const expired = await db.prepare("SELECT * FROM messages WHERE expires_at IS NOT NULL AND expires_at <= datetime('now')").all();
  const perConv = new Map();
  for (const row of expired) {
    if (row.voice_file) await dropVoiceFile(row);
    perConv.set(row.conversation_id, (perConv.get(row.conversation_id) || 0) + 1);
  }
  const del = db.prepare('DELETE FROM messages WHERE id = ?');
  for (const row of expired) await del.run(row.id);
  const mark = db.prepare("UPDATE conversations SET purged_messages = purged_messages + ?, purged_at = datetime('now') WHERE id = ?");
  for (const [convId, count] of perConv) await mark.run(count, convId);
  // rows are gone; clear files nothing points at any more
  const files = await sweepOrphanFiles(force);
  return { messages: expired.length, files };
}

// the recipient opening a voice clip burns it
async function consumeVoice(row) {
  await dropVoiceFile(row);
  await db.prepare("UPDATE messages SET voice_file = NULL, purged = 1, opened_at = datetime('now') WHERE id = ?").run(row.id);
  broadcastToConversation(row.conversation_id, { type: 'message_purged', conversationId: row.conversation_id, messageId: row.id });
}

// What the free tiers give us: 500 MB database, 1 GB stored files.
const LIMIT_DB_BYTES = 500 * 1024 * 1024;
const LIMIT_FILES_BYTES = 1024 * 1024 * 1024;
async function usageInfo() {
  let databaseBytes = null;
  try {
    if (dbStatus().backend === 'postgres') {
      const row = await db.prepare('SELECT pg_database_size(current_database()) AS b').get();
      databaseBytes = row && row.b != null ? Number(row.b) : null;
    } else {
      const file = path.join(DATA_DIR, 'jakhnoon.db');
      if (fs.existsSync(file)) databaseBytes = fs.statSync(file).size;
    }
  } catch { databaseBytes = null; }
  let filesBytes = null;
  try { filesBytes = await storage.totalBytes(); } catch { filesBytes = null; }
  return { databaseBytes, filesBytes, limits: { database: LIMIT_DB_BYTES, files: LIMIT_FILES_BYTES } };
}

function deviceOf(req, body) {
  const header = String(req.headers['x-device-id'] || '').trim();
  const fromBody = body && body.device_id ? String(body.device_id).trim() : '';
  return (header || fromBody).slice(0, 128);
}

async function deviceIsBlocked(deviceId) {
  if (!deviceId) return false;
  return !!await db.prepare('SELECT device_id FROM blocked_devices WHERE device_id = ?').get(deviceId);
}

async function rememberDevice(customerId, deviceId) {
  if (!deviceId) return;
  await db.prepare("INSERT INTO customer_devices(customer_id, device_id, last_seen) VALUES(?, ?, datetime('now')) ON CONFLICT(customer_id, device_id) DO UPDATE SET last_seen = excluded.last_seen").run(customerId, deviceId);
  await db.prepare('UPDATE customers SET device_id = ? WHERE id = ? AND (device_id IS NULL OR device_id = ?)').run(deviceId, customerId, deviceId);
}

async function phoneIsBlocked(phone) {
  return !!await db.prepare('SELECT phone FROM blocked_phones WHERE phone = ?').get(phone);
}

async function blockCustomer(id, reason) {
  const row = await db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  if (!row) return null;
  await db.prepare("UPDATE customers SET blocked = 1, blocked_at = datetime('now'), blocked_reason = ? WHERE id = ?").run(String(reason || ''), id);
  await db.prepare('INSERT INTO blocked_phones(phone, reason) VALUES(?, ?) ON CONFLICT(phone) DO UPDATE SET reason = excluded.reason').run(row.phone, String(reason || ''));
  const devices = await db.prepare('SELECT device_id FROM customer_devices WHERE customer_id = ?').all(id);
  if (row.device_id) devices.push({ device_id: row.device_id });
  const blockDevice = db.prepare('INSERT INTO blocked_devices(device_id, reason) VALUES(?, ?) ON CONFLICT(device_id) DO UPDATE SET reason = excluded.reason');
  for (const d of devices) if (d.device_id) await blockDevice.run(d.device_id, String(reason || ''));
  return await db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
}

async function unblockCustomer(id) {
  const row = await db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  if (!row) return null;
  await db.prepare('UPDATE customers SET blocked = 0, blocked_at = NULL, blocked_reason = NULL WHERE id = ?').run(id);
  await db.prepare('DELETE FROM blocked_phones WHERE phone = ?').run(row.phone);
  const devices = await db.prepare('SELECT device_id FROM customer_devices WHERE customer_id = ?').all(id);
  if (row.device_id) devices.push({ device_id: row.device_id });
  for (const d of devices) if (d.device_id) await db.prepare('DELETE FROM blocked_devices WHERE device_id = ?').run(d.device_id);
  return await db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
}

function newReference() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i++) out += alphabet[bytes[i] % alphabet.length];
  return `JKH-${out}`;
}

const DURATIONS = [5, 10, 15, 20, 30];

async function quote(broadcaster, minutes) {
  const m = DURATIONS.includes(Number(minutes)) ? Number(minutes) : 10;
  const perMinute = Number(broadcaster.price_per_minute) || 0;
  return {
    minutes: m,
    durations: DURATIONS,
    pricePerMinute: perMinute,
    total: Math.round(perMinute * m),
    currency: broadcaster.currency || await getSetting('currency', 'USD')
  };
}

// A method can only take money when the admin put a real account number in it.
// An empty number, or a placeholder of zeros (0000 0000 0000), is not an account:
// the customer must never be shown it as something to copy, and the server must
// never accept a transfer reference against it.
function numberIsReal(number) {
  const digits = String(number || '').replace(/\D/g, '');
  return digits.length >= 6 && !/^0+$/.test(digits);
}
async function transferMethods() {
  try {
    const rows = JSON.parse(await getSetting('transfer_methods', '[]'));
    return (Array.isArray(rows) ? rows : []).map((m) => ({ ...m, available: numberIsReal(m.number) }));
  } catch { return []; }
}

async function transferDetails() {
  const number = await getSetting('transfer_number', '');
  return {
    name: await getSetting('transfer_name', ''),
    // a placeholder is not an account: never hand it to a client to show or copy
    number: numberIsReal(number) ? number : '',
    note: await getSetting('transfer_note', '')
  };
}

const subscribers = new Map();
// every open room socket of each broadcaster, so a new request reaches him at once
const broadcasterSockets = new Map();
// FCM credentials: the environment wins; the settings table is the fallback so the
// key can live on a host without an env editor. Never sent to any client.
let fcmAccountCache = { at: 0, account: null };
async function fcmAccount() {
  const fromEnv = fcm.readAccount();
  if (fromEnv) return fromEnv;
  if (fcmAccountCache.account && Date.now() - fcmAccountCache.at < 60000) return fcmAccountCache.account;
  try {
    const raw = await getSetting('fcm_service_account', '');
    const account = raw ? JSON.parse(raw) : null;
    fcmAccountCache = { at: Date.now(), account: account && account.private_key ? account : null };
  } catch { fcmAccountCache = { at: Date.now(), account: null }; }
  return fcmAccountCache.account;
}

// One push per device that account signed in on. Tokens FCM rejects are dropped.
async function pushToOwner(ownerRole, ownerId, { title, body, data }) {
  try {
    const account = await fcmAccount();
    if (!account) return { sent: 0, reason: 'no_service_account' };
    const rows = await db.prepare('SELECT token FROM device_tokens WHERE owner_role = ? AND owner_id = ?').all(ownerRole, Number(ownerId));
    let sent = 0;
    for (const row of rows) {
      const res = await fcm.send(account, { token: row.token, title, body, data });
      if (res.ok) sent += 1;
      else if (res.gone) await db.prepare('DELETE FROM device_tokens WHERE token = ?').run(row.token);
      else console.error('push failed', res.status, res.error);
    }
    return { sent, devices: rows.length };
  } catch (err) {
    console.error('push error:', err.message);
    return { sent: 0, reason: 'error' };
  }
}

const pushToBroadcaster = (id, msg) => pushToOwner('broadcaster', id, msg);
const pushToCustomer = (id, msg) => pushToOwner('customer', id, msg);

// the words a broadcaster sees in the shade, per kind of event
const PUSH_COPY = {
  chat: () => ({ title: 'عميل جديد في الغرفة', body: 'في عميل فتح محادثة معاك. افتح الغرفة.' }),
  message: () => ({ title: 'رسالة جديدة', body: 'وصلك كلام جديد من عميل.' }),
  request: () => ({ title: 'طلب مكالمة', body: 'عميل اتفق على باقة وطلب مكالمة. راجع الطلب.' })
};

function notifyBroadcaster(id, payload) {
  // a push goes out whatever the socket says: the app may be closed
  const copy = (PUSH_COPY[payload && payload.kind] || (() => ({ title: 'جخنون', body: 'في حاجة جديدة في الغرفة.' })))();
  pushToBroadcaster(id, {
    title: copy.title,
    // never the other person's words: the shade is outside the app and anyone
    // holding the phone reads it. the text itself shows only inside the room.
    body: copy.body,
    data: { open: 'room', conversation_id: (payload && payload.conversationId) || '' }
  }).catch(() => {});
  const set = broadcasterSockets.get(Number(id));
  if (!set) return;
  const text = JSON.stringify(payload);
  for (const socket of set) { try { if (socket.readyState === 1) socket.send(text); } catch {} }
}
function broadcastToConversation(conversationId, payload) {
  const set = subscribers.get(conversationId);
  if (!set) return;
  const data = JSON.stringify(payload);
  for (const ws of set) if (ws.readyState === 1) ws.send(data);
}

async function api(req, res, pathname, query) {
  const method = req.method;

  // stays 200 even when the database is down, so a failed health check means the
  // process itself is broken, not that Supabase is unreachable
  if (pathname === '/api/health') return json(res, 200, { ok: true, build: BUILD, ...dbStatus() });

  if (pathname === '/api/auth/signup' && method === 'POST') {
    const body = await readBody(req);
    const name = String(body.name || '').trim().slice(0, 60);
    const phone = canonicalPhone(body.phone);
    const password = String(body.password || '');
    if (name.length < 2) return json(res, 400, { error: 'name_required', message: 'الاسم مطلوب' });
    if (!validPhone(phone)) return json(res, 400, { error: 'phone_invalid', message: 'رقم التلفون ما صحيح' });
    if (password.length < 6) return json(res, 400, { error: 'password_short', message: 'كلمة السر لازم ٦ حروف على الأقل' });
    const deviceId = deviceOf(req, body);
    if (await phoneIsBlocked(phone)) return json(res, 403, { error: 'phone_blocked', message: 'الرقم ده محظور. ما ينفعش تسجل بيه تاني.' });
    if (await deviceIsBlocked(deviceId)) return json(res, 403, { error: 'device_blocked', message: 'الجهاز ده محظور. ما ينفعش تسجل منه تاني.' });
    if (await db.prepare('SELECT id FROM customers WHERE phone = ?').get(phone)) return json(res, 409, { error: 'phone_taken', message: 'الرقم ده مسجل قبل كده' });
    const info = await db.prepare('INSERT INTO customers(name, phone, password_hash, device_id) VALUES(?, ?, ?, ?)').run(name, phone, hashPassword(password), deviceId || null);
    const id = Number(info.lastInsertRowid);
    await rememberDevice(id, deviceId);
    return json(res, 201, { token: signToken({ role: 'customer', id }), user: { id, name, phone, role: 'customer' } });
  }

  if (pathname === '/api/public/info' && method === 'GET') {
    return json(res, 200, {
      supportPhone: await getSetting('support_phone', ''),
      apkVersion: APK_VERSION,
      explainerVideo: await getSetting('explainer_video', ''),
      social: {
        facebook: await getSetting('social_facebook', ''),
        tiktok: await getSetting('social_tiktok', ''),
        youtube: await getSetting('social_youtube', ''),
        instagram: await getSetting('social_instagram', ''),
        whatsapp: await getSetting('social_whatsapp', ''),
        facebook_group: await getSetting('social_facebook_group', '')
      }
    });
  }

  // contact the admin: a blocked customer appealing, or someone asking to become a broadcaster
  if (pathname === '/api/requests' && method === 'POST') {
    const body = await readBody(req);
    const kind = body.kind === 'broadcaster_application' ? 'broadcaster_application' : body.kind === 'block_appeal' ? 'block_appeal' : null;
    if (!kind) return json(res, 400, { error: 'bad_kind', message: 'نوع الطلب غير معروف' });
    const name = String(body.name || '').trim().slice(0, 80);
    const phone = canonicalPhone(body.phone);
    const message = String(body.message || '').trim().slice(0, 1500);
    if (name.length < 2) return json(res, 400, { error: 'name_required', message: 'اكتب اسمك' });
    if (!validPhone(phone)) return json(res, 400, { error: 'phone_invalid', message: 'رقم التلفون ما صحيح' });
    if (message.length < 5) return json(res, 400, { error: 'message_short', message: 'اكتب رسالتك للإدارة' });
    const recent = (await db.prepare("SELECT COUNT(*) c FROM admin_requests WHERE phone = ? AND created_at >= datetime('now', '-1 hour')").get(phone)).c;
    if (recent >= 3) return json(res, 429, { error: 'too_many', message: 'وصلتنا رسائلك. استنى شوية.' });
    // anonymous form: a handful an hour per address is plenty
    const ip = clientIp(req);
    const ipHits = requestHits.get(ip) || [];
    const fresh = ipHits.filter((t) => Date.now() - t < 60 * 60 * 1000);
    if (fresh.length >= 5) { requestHits.set(ip, fresh); return json(res, 429, { error: 'too_many_ip', message: 'وصلتنا رسائل كتيرة من نفس الاتصال. جرب بعد شوية.' }); }
    fresh.push(Date.now());
    requestHits.set(ip, fresh);
    if (requestHits.size > 5000) requestHits.clear();
    const customer = await db.prepare('SELECT id FROM customers WHERE phone = ?').get(phone);
    await db.prepare('INSERT INTO admin_requests(kind, name, phone, message, device_id, customer_id) VALUES(?, ?, ?, ?, ?, ?)')
      .run(kind, name, phone, message, deviceOf(req, body) || null, customer ? customer.id : null);
    return json(res, 201, { ok: true, message: 'وصلت للإدارة. بنرد عليك في أقرب وقت.' });
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const body = await readBody(req);
    const wantedRole = String(body.role || '').trim();
    const password = String(body.password || '');
    const gateKey = `${clientIp(req)}|${wantedRole === 'admin' ? String(body.username || '').trim().toLowerCase() : canonicalPhone(body.phone)}`;
    const locked = loginLockSeconds(gateKey);
    if (locked) return tooManyLogins(res, locked);
    if (wantedRole === 'admin') {
      const username = String(body.username || '').trim();
      const row = await db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
      if (!row || !verifyPassword(password, row.password_hash)) { noteLoginFail(gateKey); await new Promise((r) => setTimeout(r, 350)); return json(res, 401, { error: 'bad_credentials', message: 'بيانات الدخول ما صحيحة' }); }
      if (row.active === 0) return json(res, 403, { error: 'account_disabled', message: 'الحساب ده موقوف' });
      clearLoginFails(gateKey);
      const scope = row.role === 'supervisor' ? 'supervisor' : 'admin';
      return json(res, 200, { token: signToken({ role: 'admin', id: row.id, scope }), user: { id: row.id, name: row.name || row.username, username: row.username, role: 'admin', scope } });
    }
    const phone = canonicalPhone(body.phone);
    // One login for everybody: the account decides which screen opens. A caller that
    // names a role (the old app builds, the tests) still gets that role only.
    let role = wantedRole === 'broadcaster' || wantedRole === 'customer' ? wantedRole : null;
    let row = null;
    if (role) {
      const table = role === 'broadcaster' ? 'broadcasters' : 'customers';
      row = await db.prepare(`SELECT * FROM ${table} WHERE phone = ?`).get(phone);
      if (!row || !verifyPassword(password, row.password_hash)) { noteLoginFail(gateKey); await new Promise((r) => setTimeout(r, 350)); return json(res, 401, { error: 'bad_credentials', message: 'الرقم أو كلمة السر ما صحيحة' }); }
    } else {
      const customer = await db.prepare('SELECT * FROM customers WHERE phone = ?').get(phone);
      if (customer && verifyPassword(password, customer.password_hash)) { role = 'customer'; row = customer; }
      else {
        const bc = await db.prepare('SELECT * FROM broadcasters WHERE phone = ?').get(phone);
        if (bc && verifyPassword(password, bc.password_hash)) { role = 'broadcaster'; row = bc; }
      }
      if (!role) { noteLoginFail(gateKey); await new Promise((r) => setTimeout(r, 350)); return json(res, 401, { error: 'bad_credentials', message: 'الرقم أو كلمة السر ما صحيحة' }); }
    }
    clearLoginFails(gateKey);
    if (role === 'customer' && (row.blocked || await phoneIsBlocked(row.phone))) return json(res, 403, { error: 'account_blocked', message: 'حسابك محظور. كلم الإدارة.' });
    if (role === 'customer' && (await deviceIsBlocked(deviceOf(req, body)))) return json(res, 403, { error: 'device_blocked', message: 'الجهاز ده محظور. كلم الإدارة.' });
    if (role === 'customer') await rememberDevice(row.id, deviceOf(req, body));
    const extra = role === 'broadcaster'
      ? { active: !!row.active, bio: row.bio || '', displayOnly: !!row.display_only, packages: await packagesFor(row.id), currency: row.currency || await getSetting('currency', 'SDG') }
      : {};
    return json(res, 200, { token: signToken({ role, id: row.id }), user: { id: row.id, name: row.name, phone: row.phone, role, ...extra } });
  }

  const ctx = auth(req);

  if (ctx && ctx.role === 'customer') {
    const me = await db.prepare('SELECT blocked FROM customers WHERE id = ?').get(ctx.id);
    if (!me || me.blocked) return json(res, 403, { error: 'account_blocked', message: 'حسابك محظور. كلم الإدارة.' });
  }

  // the phone's push token, tied to whichever account (customer or broadcaster) signed in
  if (pathname === '/api/push/token' && method === 'POST') {
    if (!ctx || !['customer', 'broadcaster'].includes(ctx.role)) return json(res, 401, { error: 'unauthorized' });
    const body = await readBody(req);
    const token = String(body.token || '').trim();
    if (token.length < 20 || token.length > 4096) return json(res, 400, { error: 'bad_token', message: 'توكن الجهاز غير صالح' });
    // one phone, one account: signing in as someone else moves the token over
    await db.prepare('DELETE FROM device_tokens WHERE token = ?').run(token);
    await db.prepare('INSERT INTO device_tokens(owner_role, owner_id, token) VALUES(?, ?, ?)').run(ctx.role, ctx.id, token);
    return json(res, 200, { ok: true });
  }
  if (pathname === '/api/push/token' && method === 'DELETE') {
    if (!ctx || !['customer', 'broadcaster'].includes(ctx.role)) return json(res, 401, { error: 'unauthorized' });
    const body = await readBody(req).catch(() => ({}));
    const token = String(body.token || '').trim();
    if (token) await db.prepare('DELETE FROM device_tokens WHERE token = ? AND owner_role = ? AND owner_id = ?').run(token, ctx.role, ctx.id);
    else await db.prepare('DELETE FROM device_tokens WHERE owner_role = ? AND owner_id = ?').run(ctx.role, ctx.id);
    return json(res, 200, { ok: true });
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    if (!ctx) return json(res, 401, { error: 'unauthorized' });
    if (ctx.role === 'admin') {
      const row = await db.prepare('SELECT * FROM admins WHERE id = ?').get(ctx.id);
      if (!row || row.active === 0) return json(res, 401, { error: 'unauthorized' });
      const scope = row.role === 'supervisor' ? 'supervisor' : 'admin';
      return json(res, 200, { user: { id: row.id, name: row.name || row.username, username: row.username, role: 'admin', scope } });
    }
    const table = ctx.role === 'broadcaster' ? 'broadcasters' : 'customers';
    const row = await db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(ctx.id);
    if (!row) return json(res, 401, { error: 'unauthorized' });
    const user = { id: row.id, name: row.name, phone: row.phone, role: ctx.role };
    if (ctx.role === 'broadcaster') {
      user.bio = row.bio;
      user.active = !!row.active;
      user.pricePerMinute = row.price_per_minute;
      user.currency = row.currency;
      user.packages = await packagesFor(row.id);
    }
    return json(res, 200, { user });
  }

  if (pathname === '/api/broadcasters' && method === 'GET') {
    if (!requireRole(ctx, 'customer')) return json(res, 401, { error: 'unauthorized' });
    const rows = await db.prepare('SELECT * FROM broadcasters ORDER BY active DESC, name').all();
    const rated = await Promise.all(rows.map(async (b) => ({ ...b, ...(await ratingSummary(b.id)) })));
    const listed = await Promise.all(rated.map(async (b) => ({ ...publicBroadcaster(b), packages: await packagesFor(b.id) })));
    return json(res, 200, { broadcasters: listed });
  }

  if (pathname === '/api/conversations' && method === 'GET') {
    if (!ctx || ctx.role === 'admin') return json(res, 401, { error: 'unauthorized' });
    await purgeExpired();
    const column = ctx.role === 'customer' ? 'customer_id' : 'broadcaster_id';
    const rows = await db.prepare(`SELECT * FROM conversations WHERE ${column} = ? ORDER BY COALESCE(last_message_at, created_at) DESC`).all(ctx.id);
    return json(res, 200, { conversations: await Promise.all(rows.map(async (c) => conversationView(c, ctx.role))) });
  }

  if (pathname === '/api/conversations' && method === 'POST') {
    if (!requireRole(ctx, 'customer')) return json(res, 401, { error: 'unauthorized' });
    const body = await readBody(req);
    const broadcaster = await db.prepare('SELECT * FROM broadcasters WHERE id = ?').get(Number(body.broadcaster_id));
    if (!broadcaster) return json(res, 404, { error: 'not_found' });
    if (broadcaster.display_only) return json(res, 409, { error: 'display_only', message: DISPLAY_ONLY_MESSAGE });
    let conv = await db.prepare('SELECT * FROM conversations WHERE customer_id = ? AND broadcaster_id = ?').get(ctx.id, broadcaster.id);
    let startedNow = false;
    if (!conv) {
      const info = await db.prepare('INSERT INTO conversations(customer_id, broadcaster_id) VALUES(?, ?)').run(ctx.id, broadcaster.id);
      conv = await db.prepare('SELECT * FROM conversations WHERE id = ?').get(Number(info.lastInsertRowid));
      startedNow = true;
    }
    if (startedNow) {
      const me = await db.prepare('SELECT name FROM customers WHERE id = ?').get(ctx.id);
      notifyBroadcaster(broadcaster.id, { type: 'alert', kind: 'chat', conversationId: conv.id, customerName: (me && me.name) || 'عميل', text: 'عميل جديد فتح محادثة معاك' });
    }
    return json(res, 200, { conversation: await conversationView(conv, ctx.role) });
  }

  let m = pathname.match(/^\/api\/conversations\/(\d+)$/);
  if (m && method === 'GET') {
    if (!ctx || ctx.role === 'admin') return json(res, 401, { error: 'unauthorized' });
    const conv = await conversationFor(ctx, m[1]);
    if (!conv) return json(res, 404, { error: 'not_found' });
    return json(res, 200, { conversation: await conversationView(conv, ctx.role) });
  }

  m = pathname.match(/^\/api\/conversations\/(\d+)\/messages$/);
  if (m && method === 'GET') {
    if (!ctx || ctx.role === 'admin') return json(res, 401, { error: 'unauthorized' });
    const conv = await conversationFor(ctx, m[1]);
    if (!conv) return json(res, 404, { error: 'not_found' });
    await purgeExpired();
    const after = Number(query.get('after') || 0);
    const rows = await db.prepare('SELECT * FROM messages WHERE conversation_id = ? AND id > ? ORDER BY id').all(conv.id, after);
    return json(res, 200, { messages: rows.map((r) => messageView(r, ctx.role)) });
  }

  if (m && method === 'POST') {
    if (!ctx || ctx.role === 'admin') return json(res, 401, { error: 'unauthorized' });
    const conv = await conversationFor(ctx, m[1]);
    if (!conv) return json(res, 404, { error: 'not_found' });
    const bcRow = await db.prepare('SELECT display_only FROM broadcasters WHERE id = ?').get(conv.broadcaster_id);
    if (bcRow && bcRow.display_only) return json(res, 409, { error: 'display_only', message: DISPLAY_ONLY_MESSAGE });
    const body = await readBody(req);
    const kind = body.kind === undefined || body.kind === null || body.kind === '' ? 'text' : String(body.kind);
    if (!['text', 'voice'].includes(kind)) return json(res, 400, { error: 'bad_kind', message: 'نوع الرسالة غير معروف' });

    if (kind === 'text') {
      const text = String(body.text || '').trim();
      if (!text) return json(res, 400, { error: 'empty', message: 'الرسالة فاضية' });
      if (text.length > 2000) return json(res, 400, { error: 'too_long', message: 'الرسالة طويلة شديد' });
      const check = checkMessage(text);
      if (check.blocked) {
        await db.prepare('INSERT INTO blocked_attempts(conversation_id, sender_role, sender_id, reason, body) VALUES(?, ?, ?, ?, ?)')
          .run(conv.id, ctx.role, ctx.id, check.reason, text);
        return json(res, 200, { blocked: true, message: 'ممنوع ترسل أرقام تلفون في الشات. خلي التواصل داخل التطبيق.' });
      }
      const info = await db.prepare("INSERT INTO messages(conversation_id, sender_role, sender_id, kind, body, expires_at) VALUES(?, ?, ?, ?, ?, datetime('now', ?))")
        .run(conv.id, ctx.role, ctx.id, 'text', text, `+${await retentionDays()} days`);
      const row = await db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(info.lastInsertRowid));
      await db.prepare("UPDATE conversations SET last_message_at = datetime('now') WHERE id = ?").run(conv.id);
      const view = messageView(row, ctx.role);
      broadcastToConversation(conv.id, { type: 'message', conversationId: conv.id, message: view });
      if (ctx.role === 'customer') notifyBroadcaster(conv.broadcaster_id, { type: 'alert', kind: 'message', conversationId: conv.id, text: 'رسالة جديدة من عميل', preview: text.slice(0, 60) });
      if (ctx.role === 'broadcaster') pushToCustomer(conv.customer_id, { title: 'رد من المبث', body: 'وصلك رد جديد. افتح المحادثة.', data: { open: 'room', conversation_id: conv.id } });
      return json(res, 201, { message: view });
    }

    const raw = String(body.audio_base64 || '');
    if (!raw) return json(res, 400, { error: 'no_audio', message: 'ما وصل تسجيل' });
    const buffer = Buffer.from(raw, 'base64');
    if (buffer.length > 2 * 1024 * 1024) return json(res, 400, { error: 'audio_too_large', message: 'التسجيل كبير' });
    const duration = Math.max(0, Math.min(15000, Number(body.duration_ms) || 0));
    if (duration < 500) return json(res, 400, { error: 'audio_too_short', message: 'التسجيل قصير شديد' });
    if (duration > 10000) return json(res, 400, { error: 'audio_too_long', message: 'التسجيل لازم يكون حوالي ٥ ثواني' });
    const mime = String(body.mime || 'audio/webm').toLowerCase();
    const allowed = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/wav'];
    if (!allowed.some((a) => mime.startsWith(a))) return json(res, 400, { error: 'audio_type', message: 'نوع التسجيل غير مدعوم' });
    const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : mime.includes('mpeg') ? 'mp3' : mime.includes('wav') ? 'wav' : 'webm';
    const fileName = `${crypto.randomUUID()}.${ext}`;
    await storage.put(`voice/${fileName}`, buffer, mime);
    const info = await db.prepare("INSERT INTO messages(conversation_id, sender_role, sender_id, kind, body, voice_file, voice_mime, duration_ms, expires_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, datetime('now', ?))")
      .run(conv.id, ctx.role, ctx.id, 'voice', '', fileName, mime, duration, `+${await retentionDays()} days`);
    const row = await db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(info.lastInsertRowid));
    await db.prepare("UPDATE conversations SET last_message_at = datetime('now') WHERE id = ?").run(conv.id);
    const view = messageView(row, ctx.role);
    broadcastToConversation(conv.id, { type: 'message', conversationId: conv.id, message: view });
    if (ctx.role === 'customer') notifyBroadcaster(conv.broadcaster_id, { type: 'alert', kind: 'message', conversationId: conv.id, text: 'تسجيل صوتي جديد من عميل' });
    if (ctx.role === 'broadcaster') pushToCustomer(conv.customer_id, { title: 'رد صوتي من المبث', body: 'وصلك تسجيل صوتي جديد. افتح المحادثة.', data: { open: 'room', conversation_id: conv.id } });
    return json(res, 201, { message: view });
  }

  // the broadcaster's call packages (admin sets the minutes and the price)
  m = pathname.match(/^\/api\/conversations\/(\d+)\/packages$/);
  if (m && method === 'GET') {
    if (!ctx || ctx.role === 'admin') return json(res, 401, { error: 'unauthorized' });
    const conv = await conversationFor(ctx, m[1]);
    if (!conv) return json(res, 404, { error: 'not_found' });
    const broadcaster = await db.prepare('SELECT * FROM broadcasters WHERE id = ?').get(conv.broadcaster_id);
    return json(res, 200, { packages: await packagesFor(conv.broadcaster_id), currency: broadcaster.currency || await getSetting('currency', 'SDG') });
  }

  // agree -> creates the agreement and returns the transfer details + reference
  m = pathname.match(/^\/api\/conversations\/(\d+)\/agree$/);
  if (m && method === 'POST') {
    if (!requireRole(ctx, 'customer')) return json(res, 401, { error: 'unauthorized' });
    const conv = await conversationFor(ctx, m[1]);
    if (!conv) return json(res, 404, { error: 'not_found' });
    const body = await readBody(req);
    const broadcaster = await db.prepare('SELECT * FROM broadcasters WHERE id = ?').get(conv.broadcaster_id);
    if (broadcaster && broadcaster.display_only) return json(res, 409, { error: 'display_only', message: DISPLAY_ONLY_MESSAGE });
    if (!broadcaster || !broadcaster.active) return json(res, 409, { error: 'broadcaster_inactive', message: 'المبث مش متاح حالياً' });
    const pkgs = await packagesFor(conv.broadcaster_id);
    if (body.package_id !== undefined && body.package_id !== null && body.package_id !== '') {
      const wanted = pkgs.find((p) => p.id === Number(body.package_id));
      if (!wanted) return json(res, 400, { error: 'package_not_found', message: 'الباقة دي ما موجودة. اختار باقة من القايمة.' });
    }
    const chosen = pkgs.find((p) => p.id === Number(body.package_id)) || pkgs.find((p) => p.minutes === Number(body.minutes)) || pkgs[0];
    if (!chosen) return json(res, 409, { error: 'no_packages', message: 'المبث ما عندو باقات. كلم الإدارة.' });
    const q = { minutes: chosen.minutes, pricePerMinute: Math.round(chosen.price / chosen.minutes), total: chosen.price, currency: broadcaster.currency || await getSetting('currency', 'SDG') };
    const flow = await getSetting('payment_flow', 'confirm_then_pay');
    // only a booking that is still running counts. A finished, rejected or cancelled
    // one stays in the table as its own payment record, and this is a new booking:
    // new reference, fresh minutes, its own rating.
    let agreement = await db.prepare(`SELECT * FROM agreements WHERE conversation_id = ?
      AND status IN ('awaiting_payment', 'payment_submitted', 'receipt_uploaded', 'approved', 'call_ready', 'call_enabled')
      ORDER BY id DESC LIMIT 1`).get(conv.id);
    if (agreement && ['approved', 'call_ready'].includes(agreement.status)) {
      return json(res, 200, { agreement: agreementView(agreement), transfer: await transferDetails(), methods: await transferMethods(), flow, next: 'status' });
    }
    if (!agreement) {
      const info = await db.prepare(`INSERT INTO agreements(conversation_id, customer_id, broadcaster_id, reference, status, payment_flow, payment_status, minutes, price_per_minute, total_amount, currency)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(conv.id, conv.customer_id, conv.broadcaster_id, newReference(), flow === 'call_first' ? 'call_ready' : 'awaiting_payment', flow, flow === 'call_first' ? 'unpaid' : 'pending', q.minutes, q.pricePerMinute, q.total, q.currency);
      agreement = await db.prepare('SELECT * FROM agreements WHERE id = ?').get(Number(info.lastInsertRowid));
    } else {
      await db.prepare(`UPDATE agreements SET status = ?, payment_flow = ?, minutes = ?, price_per_minute = ?, total_amount = ?, currency = ?, updated_at = datetime('now') WHERE id = ?`)
        .run(flow === 'call_first' ? 'call_ready' : 'awaiting_payment', flow, q.minutes, q.pricePerMinute, q.total, q.currency, agreement.id);
      agreement = await db.prepare('SELECT * FROM agreements WHERE id = ?').get(agreement.id);
    }
    broadcastToConversation(conv.id, { type: 'agreement', conversationId: conv.id, agreement: agreementView(agreement) });
    notifyBroadcaster(conv.broadcaster_id, { type: 'alert', kind: 'request', conversationId: conv.id, text: 'عميل طلب مكالمة واتفق على باقة', status: agreement.status });

    if (flow === 'call_first') {
      return json(res, 200, { next: 'call', flow, agreement: agreementView(agreement) });
    }
    return json(res, 200, { next: 'transfer', flow, agreement: agreementView(agreement), transfer: await transferDetails(), methods: await transferMethods() });
  }

  // agreement status (customer or broadcaster of the conversation)
  m = pathname.match(/^\/api\/agreements\/(\d+)$/);
  if (m && method === 'GET') {
    if (!ctx) return json(res, 401, { error: 'unauthorized' });
    const row = await db.prepare('SELECT * FROM agreements WHERE id = ?').get(Number(m[1]));
    if (!row) return json(res, 404, { error: 'not_found' });
    if (ctx.role !== 'admin') {
      const conv = await conversationFor(ctx, row.conversation_id);
      if (!conv) return json(res, 403, { error: 'forbidden' });
    }
    return json(res, 200, { agreement: agreementView(row), transfer: await transferDetails() });
  }

  // customer submits the transfer: method + transaction reference
  m = pathname.match(/^\/api\/agreements\/(\d+)\/payment$/);
  if (m && method === 'POST') {
    if (!requireRole(ctx, 'customer')) return json(res, 401, { error: 'unauthorized' });
    const row = await db.prepare('SELECT * FROM agreements WHERE id = ?').get(Number(m[1]));
    if (!row) return json(res, 404, { error: 'not_found' });
    if (row.customer_id !== ctx.id) return json(res, 403, { error: 'forbidden' });
    const payBc = await db.prepare('SELECT b.display_only FROM broadcasters b JOIN conversations c ON c.broadcaster_id = b.id WHERE c.id = ?').get(row.conversation_id);
    if (payBc && payBc.display_only) return json(res, 409, { error: 'display_only', message: DISPLAY_ONLY_MESSAGE });
    if (row.status === 'payment_submitted' || row.status === 'receipt_uploaded') {
      return json(res, 409, { error: 'reference_locked', message: 'رقم العملية اتقفل بعد الإرسال. لو فيه غلط كلم الإدارة.' });
    }
    if (!['awaiting_payment', 'rejected'].includes(row.status)) {
      return json(res, 409, { error: 'wrong_state', message: 'الطلب ده ما بقى قابل للإرسال' });
    }
    const body = await readBody(req);
    const methodId = String(body.method_id || '').trim();
    const reference = String(body.reference || '').trim();
    const method = (await transferMethods()).find((x) => x.id === methodId);
    if (!method) return json(res, 400, { error: 'method_required', message: 'اختار طريقة التحويل' });
    // no account number on this method: nothing could have been transferred to it
    if (!method.available) return json(res, 409, { error: 'method_unavailable', message: 'طريقة التحويل دي ما متاحة حالياً. كلم الإدارة.' });
    if (reference.length < 3) return json(res, 400, { error: 'reference_required', message: 'اكتب رقم عملية التحويل' });
    if (reference.length > 60) return json(res, 400, { error: 'reference_long', message: 'رقم العملية طويل شديد' });
    // the same transfer reference cannot pay for two different bookings
    const used = await db.prepare('SELECT id, reference FROM agreements WHERE transaction_ref = ? AND id <> ? LIMIT 1').get(reference, row.id);
    if (used) return json(res, 409, { error: 'reference_used', message: `رقم العملية ده مستخدم في طلب تاني (${used.reference}).` });
    await db.prepare("UPDATE agreements SET transfer_method = ?, transfer_method_name = ?, transaction_ref = ?, submitted_at = datetime('now'), status = 'payment_submitted', payment_status = 'submitted', updated_at = datetime('now') WHERE id = ?")
      .run(method.id, method.name, reference, row.id);
    const updated = await db.prepare('SELECT * FROM agreements WHERE id = ?').get(row.id);
    broadcastToConversation(updated.conversation_id, { type: 'agreement', conversationId: updated.conversation_id, agreement: agreementView(updated) });
    return json(res, 200, { agreement: agreementView(updated), message: 'وصلنا طلبك. بنراجع التحويل وبنرد عليك.' });
  }

  // call token: only when the admin has switched the call on for this agreement
  m = pathname.match(/^\/api\/agreements\/(\d+)\/call-token$/);
  if (m && method === 'GET') {
    if (!ctx) return json(res, 401, { error: 'unauthorized' });
    const row = await db.prepare('SELECT * FROM agreements WHERE id = ?').get(Number(m[1]));
    if (!row) return json(res, 404, { error: 'not_found' });
    if (ctx.role !== 'admin') {
      const conv = await conversationFor(ctx, row.conversation_id);
      if (!conv) return json(res, 403, { error: 'forbidden' });
    }
    const tokBc = await db.prepare('SELECT b.display_only FROM broadcasters b JOIN conversations c ON c.broadcaster_id = b.id WHERE c.id = ?').get(row.conversation_id);
    if (tokBc && tokBc.display_only) return json(res, 409, { error: 'display_only', message: DISPLAY_ONLY_MESSAGE });
    if (row.status !== 'call_enabled') {
      return json(res, 409, { error: 'call_not_enabled', message: 'المكالمة لسه ما اتشغلت، أو انتهت خلاص.' });
    }
    if ((row.minutes || 0) * 60 - (row.consumed_seconds || 0) <= 0) {
      return json(res, 409, { error: 'no_minutes_left', message: 'دقايق المكالمة خلصت.' });
    }
    return json(res, 200, {
      token: signToken({ role: 'call', agreementId: row.id, party: ctx.role === 'admin' ? 'admin' : ctx.role, uid: ctx.id }),
      role: ctx.role,
      agreement: agreementView(row)
    });
  }

  // rating after a finished call
  m = pathname.match(/^\/api\/agreements\/(\d+)\/rating$/);
  if (m && (method === 'POST' || method === 'GET')) {
    if (!requireRole(ctx, 'customer')) return json(res, 401, { error: 'unauthorized' });
    const row = await db.prepare('SELECT * FROM agreements WHERE id = ?').get(Number(m[1]));
    if (!row) return json(res, 404, { error: 'not_found' });
    if (row.customer_id !== ctx.id) return json(res, 403, { error: 'forbidden' });
    const existing = await db.prepare('SELECT * FROM ratings WHERE agreement_id = ?').get(row.id);
    if (method === 'GET') return json(res, 200, { rating: existing ? { stars: existing.stars, comment: existing.comment, createdAt: existing.created_at } : null });
    if (existing) return json(res, 409, { error: 'already_rated', message: 'قيّمت المكالمة دي قبل كده' });
    const finished = (await db.prepare('SELECT COUNT(*) c FROM call_sessions WHERE agreement_id = ? AND ended_at IS NOT NULL').get(row.id)).c;
    if (row.status !== 'completed' && !finished) return json(res, 409, { error: 'call_not_finished', message: 'التقييم بعد المكالمة' });
    const body = await readBody(req);
    const stars = Math.round(Number(body.stars));
    if (!(stars >= 1 && stars <= 5)) return json(res, 400, { error: 'bad_stars', message: 'اختار من ١ لـ ٥ نجوم' });
    const comment = String(body.comment || '').slice(0, 500);
    await db.prepare('INSERT INTO ratings(agreement_id, customer_id, broadcaster_id, stars, comment) VALUES(?, ?, ?, ?, ?)')
      .run(row.id, ctx.id, row.broadcaster_id, stars, comment);
    return json(res, 201, { rating: { stars, comment }, message: 'شكراً على تقييمك' });
  }

  // receipt upload
  m = pathname.match(/^\/api\/agreements\/(\d+)\/receipt$/);
  if (m && method === 'POST') {
    if (!requireRole(ctx, 'customer')) return json(res, 401, { error: 'unauthorized' });
    const row = await db.prepare('SELECT * FROM agreements WHERE id = ?').get(Number(m[1]));
    if (!row) return json(res, 404, { error: 'not_found' });
    if (row.customer_id !== ctx.id) return json(res, 403, { error: 'forbidden' });
    const body = await readBody(req);
    const raw = String(body.image_base64 || '');
    if (!raw) return json(res, 400, { error: 'no_image', message: 'ما وصلت صورة' });
    const buffer = Buffer.from(raw, 'base64');
    if (buffer.length > 4 * 1024 * 1024) return json(res, 400, { error: 'image_too_large', message: 'الصورة كبيرة' });
    const mime = String(body.mime || 'image/jpeg').toLowerCase();
    if (!mime.startsWith('image/')) return json(res, 400, { error: 'bad_type', message: 'الملف لازم يكون صورة' });
    const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
    const fileName = `${crypto.randomUUID()}.${ext}`;
    await storage.put(`receipts/${fileName}`, buffer, mime);
    await db.prepare("UPDATE agreements SET receipt_file = ?, receipt_mime = ?, receipt_uploaded_at = datetime('now'), status = 'receipt_uploaded', updated_at = datetime('now') WHERE id = ?")
      .run(fileName, mime, row.id);
    const updated = await db.prepare('SELECT * FROM agreements WHERE id = ?').get(row.id);
    broadcastToConversation(updated.conversation_id, { type: 'agreement', conversationId: updated.conversation_id, agreement: agreementView(updated) });
    return json(res, 200, { agreement: agreementView(updated), message: 'وصلنا الإيصال. بنراجعه وبنجيك.' });
  }

  // receipt image
  m = pathname.match(/^\/api\/receipts\/(\d+)$/);
  if (m && method === 'GET') {
    if (!ctx) return json(res, 401, { error: 'unauthorized' });
    const row = await db.prepare('SELECT * FROM agreements WHERE id = ?').get(Number(m[1]));
    if (!row || !row.receipt_file) return json(res, 404, { error: 'not_found' });
    if (ctx.role !== 'admin' && row.customer_id !== ctx.id) return json(res, 403, { error: 'forbidden' });
    const bytes = await storage.get(`receipts/${path.basename(row.receipt_file)}`);
    if (!bytes) return json(res, 404, { error: 'not_found' });
    res.writeHead(200, { 'content-type': row.receipt_mime || 'image/jpeg', 'content-length': bytes.length, 'cache-control': 'private, max-age=300' });
    res.end(bytes);
    return;
  }

  // voice playback
  m = pathname.match(/^\/api\/voice\/(\d+)$/);
  if (m && method === 'GET') {
    if (!ctx) return json(res, 401, { error: 'unauthorized' });
    const row = await db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(m[1]));
    if (!row || !row.voice_file) return json(res, 404, { error: 'not_found' });
    if (ctx.role !== 'admin') {
      const conv = await conversationFor(ctx, row.conversation_id);
      if (!conv) return json(res, 403, { error: 'forbidden' });
    }
    const bytes = await storage.get(`voice/${path.basename(row.voice_file)}`);
    if (!bytes) return json(res, 404, { error: 'not_found' });
    // the other side listening is the end of the clip: send it once, then delete it
    const listenerIsRecipient = ctx.role !== 'admin' && row.sender_role !== ctx.role;
    if (listenerIsRecipient) await consumeVoice(row);
    res.writeHead(200, { 'content-type': row.voice_mime || 'audio/webm', 'content-length': bytes.length, 'cache-control': 'no-store' });
    res.end(bytes);
    return;
  }

  if (pathname.startsWith('/api/admin/')) {
    if (!requireRole(ctx, 'admin')) return json(res, 401, { error: 'unauthorized' });
    const me = await db.prepare('SELECT * FROM admins WHERE id = ?').get(ctx.id);
    if (!me || me.active === 0) return json(res, 403, { error: 'account_disabled', message: 'الحساب ده موقوف' });
    if (me.role === 'supervisor') {
      // a supervisor only follows up on the requests; everything else is the owner's
      const allowed = pathname === '/api/admin/requests' || /^\/api\/admin\/requests\/\d+$/.test(pathname);
      if (!allowed) return json(res, 403, { error: 'forbidden_scope', message: 'ما عندك صلاحية للحاجة دي' });
    }

    if (pathname === '/api/admin/usage' && method === 'GET') {
      return json(res, 200, { usage: await usageInfo() });
    }

    if (pathname === '/api/admin/stats' && method === 'GET') {
      return json(res, 200, {
        stats: {
          broadcasters: (await db.prepare('SELECT COUNT(*) c FROM broadcasters').get()).c,
          activeBroadcasters: (await db.prepare('SELECT COUNT(*) c FROM broadcasters WHERE active = 1 AND display_only = 0').get()).c,
          displayProfiles: (await db.prepare('SELECT COUNT(*) c FROM broadcasters WHERE display_only = 1').get()).c,
          customers: (await db.prepare('SELECT COUNT(*) c FROM customers').get()).c,
          conversations: (await db.prepare('SELECT COUNT(*) c FROM conversations').get()).c,
          messages: (await db.prepare('SELECT COUNT(*) c FROM messages').get()).c,
          blocked: (await db.prepare('SELECT COUNT(*) c FROM blocked_attempts').get()).c,
          agreements: (await db.prepare('SELECT COUNT(*) c FROM agreements').get()).c,
          receiptsPending: (await db.prepare("SELECT COUNT(*) c FROM agreements WHERE status IN ('payment_submitted', 'receipt_uploaded')").get()).c,
          receiptsOnly: (await db.prepare("SELECT COUNT(*) c FROM agreements WHERE status = 'receipt_uploaded'").get()).c,
          submittedOnly: (await db.prepare("SELECT COUNT(*) c FROM agreements WHERE status = 'payment_submitted'").get()).c
        }
      });
    }

    if (pathname === '/api/admin/broadcasters' && method === 'GET') {
      const rows = await db.prepare(`
        SELECT b.*, (SELECT COUNT(*) FROM conversations c WHERE c.broadcaster_id = b.id) AS conversations,
               (SELECT COUNT(*) FROM messages m JOIN conversations c2 ON c2.id = m.conversation_id WHERE c2.broadcaster_id = b.id) AS messages
        , (SELECT COUNT(*) FROM ratings r WHERE r.broadcaster_id = b.id) AS rating_count,
               (SELECT ROUND(AVG(r.stars), 1) FROM ratings r WHERE r.broadcaster_id = b.id) AS rating_avg
        FROM broadcasters b ORDER BY b.active DESC, b.name`).all();
      const listed = await Promise.all(rows.map(async (r) => ({ ...publicBroadcaster(r), phone: r.phone, conversations: r.conversations, messages: r.messages, createdAt: r.created_at, ratingCount: r.rating_count, ratingAvg: r.rating_avg, packages: await packagesFor(r.id) })));
      return json(res, 200, { broadcasters: listed });
    }

    if (pathname === '/api/admin/broadcasters' && method === 'POST') {
      const body = await readBody(req);
      const name = String(body.name || '').trim();
      const bio = String(body.bio || '').trim();
      const active = body.active === false ? 0 : 1;
      const displayOnly = (body.display_only ?? body.displayOnly) ? 1 : 0;
      let phone = canonicalPhone(body.phone);
      const price = Number(body.price_per_minute || body.pricePerMinute || 1500);
      // an advertising profile has no real line and no way in: the password is random
      // and never handed out, so nobody can log in as it
      const password = displayOnly ? null : (String(body.password || '') || randomPassword(8));
      if (name.length < 2) return json(res, 400, { error: 'name_required', message: 'الاسم مطلوب' });
      if (displayOnly) {
        if (!phone) phone = displayPhone();
      } else if (!validPhone(phone)) {
        return json(res, 400, { error: 'phone_invalid', message: 'رقم التلفون ما صحيح' });
      }
      if (!displayOnly && !(price > 0)) return json(res, 400, { error: 'price_invalid', message: 'السعر لازم يكون أكبر من صفر' });
      if (await db.prepare('SELECT id FROM broadcasters WHERE phone = ?').get(phone)) return json(res, 409, { error: 'phone_taken', message: 'الرقم ده مستخدم' });
      const info = await db.prepare('INSERT INTO broadcasters(name, phone, password_hash, bio, active, display_only, price_per_minute, currency) VALUES(?, ?, ?, ?, ?, ?, ?, ?)')
        .run(name, phone, hashPassword(password || randomPassword(24)), bio, active, displayOnly, price, await getSetting('currency', 'SDG'));
      const newId = Number(info.lastInsertRowid);
      if (!displayOnly) await setPackages(newId, Array.isArray(body.packages) && body.packages.length ? body.packages : [{ minutes: 15, price: 30000 }, { minutes: 30, price: 50000 }]);
      const row = await db.prepare('SELECT * FROM broadcasters WHERE id = ?').get(newId);
      return json(res, 201, { broadcaster: { ...publicBroadcaster(row), phone: row.phone, packages: await packagesFor(newId) }, password });
    }

    m = pathname.match(/^\/api\/admin\/broadcasters\/(\d+)$/);
    if (m && method === 'PATCH') {
      const id = Number(m[1]);
      const row = await db.prepare('SELECT * FROM broadcasters WHERE id = ?').get(id);
      if (!row) return json(res, 404, { error: 'not_found' });
      const body = await readBody(req);
      const name = body.name !== undefined ? String(body.name).trim() : row.name;
      const bio = body.bio !== undefined ? String(body.bio).trim() : row.bio;
      const active = body.active !== undefined ? (body.active ? 1 : 0) : row.active;
      const displayOnly = (body.display_only ?? body.displayOnly) !== undefined
        ? ((body.display_only ?? body.displayOnly) ? 1 : 0) : (row.display_only ? 1 : 0);
      let phone = body.phone !== undefined ? canonicalPhone(body.phone) : row.phone;
      const price = body.price_per_minute !== undefined || body.pricePerMinute !== undefined
        ? Number(body.price_per_minute ?? body.pricePerMinute) : row.price_per_minute;
      if (displayOnly) {
        // switching a real broadcaster over to an advertising profile: drop the real
        // line so it cannot be called back, and keep a placeholder instead
        if (!validPhone(phone)) phone = displayPhone();
      } else if (!validPhone(phone)) {
        return json(res, 400, { error: 'phone_invalid', message: 'رقم التلفون ما صحيح' });
      }
      if (!displayOnly && !(price > 0)) return json(res, 400, { error: 'price_invalid', message: 'السعر لازم يكون أكبر من صفر' });
      if (await db.prepare('SELECT id FROM broadcasters WHERE phone = ? AND id != ?').get(phone, id)) return json(res, 409, { error: 'phone_taken', message: 'الرقم ده مستخدم' });
      await db.prepare("UPDATE broadcasters SET name = ?, bio = ?, active = ?, display_only = ?, phone = ?, price_per_minute = ?, updated_at = datetime('now') WHERE id = ?")
        .run(name, bio, active, displayOnly, phone, price, id);
      let password = null;
      if (body.password && !displayOnly) {
        password = String(body.password);
        await db.prepare('UPDATE broadcasters SET password_hash = ? WHERE id = ?').run(hashPassword(password), id);
      }
      if (Array.isArray(body.packages) && !displayOnly) await setPackages(id, body.packages);
      const updated = await db.prepare('SELECT * FROM broadcasters WHERE id = ?').get(id);
      return json(res, 200, { broadcaster: { ...publicBroadcaster(updated), phone: updated.phone, packages: await packagesFor(id) }, password });
    }

    if (m && method === 'DELETE') {
      const id = Number(m[1]);
      const used = (await db.prepare('SELECT COUNT(*) c FROM conversations WHERE broadcaster_id = ?').get(id)).c;
      if (used > 0) {
        await db.prepare('UPDATE broadcasters SET active = 0 WHERE id = ?').run(id);
        return json(res, 200, { deleted: false, deactivated: true, message: 'عليه محادثات، فاتوقف بدل الحذف' });
      }
      await db.prepare('DELETE FROM broadcasters WHERE id = ?').run(id);
      return json(res, 200, { deleted: true });
    }

    if (pathname === '/api/admin/customers' && method === 'GET') {
      const rows = await db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM conversations v WHERE v.customer_id = c.id) AS conversations FROM customers c ORDER BY c.created_at DESC`).all();
      const listed = await Promise.all(rows.map(async (r) => ({ id: r.id, name: r.name, phone: r.phone, conversations: r.conversations, blocked: !!r.blocked, blockedReason: r.blocked_reason || null, blockedAt: r.blocked_at || null, devices: (await db.prepare('SELECT COUNT(*) c FROM customer_devices WHERE customer_id = ?').get(r.id)).c, createdAt: r.created_at })));
      return json(res, 200, { customers: listed });
    }

    m = pathname.match(/^\/api\/admin\/customers\/(\d+)\/(block|unblock)$/);
    if (m && method === 'POST') {
      const id = Number(m[1]);
      if (m[2] === 'block') {
        const body = await readBody(req);
        const row = await blockCustomer(id, body.reason);
        if (!row) return json(res, 404, { error: 'not_found' });
        return json(res, 200, { customer: { id: row.id, name: row.name, phone: row.phone, blocked: true, blockedReason: row.blocked_reason } });
      }
      const row = await unblockCustomer(id);
      if (!row) return json(res, 404, { error: 'not_found' });
      return json(res, 200, { customer: { id: row.id, name: row.name, phone: row.phone, blocked: false } });
    }

    if (pathname === '/api/admin/conversations' && method === 'GET') {
      const rows = await db.prepare('SELECT * FROM conversations ORDER BY COALESCE(last_message_at, created_at) DESC').all();
      return json(res, 200, {
        conversations: await Promise.all(rows.map(async (c) => {
          const view = await conversationView(c, 'admin');
          view.messageCount = (await db.prepare('SELECT COUNT(*) c FROM messages WHERE conversation_id = ?').get(c.id)).c;
          return view;
        }))
      });
    }

    m = pathname.match(/^\/api\/admin\/conversations\/(\d+)\/messages$/);
    if (m && method === 'GET') {
      const rows = await db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id').all(Number(m[1]));
      return json(res, 200, { messages: rows.map((r) => messageView(r, 'admin')) });
    }

    if (pathname === '/api/admin/blocked' && method === 'GET') {
      const rows = await db.prepare(`SELECT b.*, cu.name AS customer_name, br.name AS broadcaster_name
        FROM blocked_attempts b JOIN conversations c ON c.id = b.conversation_id
        JOIN customers cu ON cu.id = c.customer_id JOIN broadcasters br ON br.id = c.broadcaster_id
        ORDER BY b.id DESC LIMIT 200`).all();
      return json(res, 200, { blocked: rows.map((r) => ({ id: r.id, conversationId: r.conversation_id, senderRole: r.sender_role, reason: r.reason, body: r.body, createdAt: r.created_at, customerName: r.customer_name, broadcasterName: r.broadcaster_name })) });
    }

    if (pathname === '/api/admin/ratings' && method === 'GET') {
      const rows = await db.prepare(`SELECT r.*, cu.name AS customer_name, br.name AS broadcaster_name, a.reference
        FROM ratings r JOIN customers cu ON cu.id = r.customer_id JOIN broadcasters br ON br.id = r.broadcaster_id
        JOIN agreements a ON a.id = r.agreement_id ORDER BY r.id DESC LIMIT 300`).all();
      return json(res, 200, { ratings: rows.map((r) => ({ id: r.id, stars: r.stars, comment: r.comment, createdAt: r.created_at, customerName: r.customer_name, broadcasterName: r.broadcaster_name, reference: r.reference, broadcasterId: r.broadcaster_id })) });
    }

    if (pathname === '/api/admin/agreements' && method === 'GET') {
      const rows = await db.prepare(`SELECT a.*, cu.name AS customer_name, br.name AS broadcaster_name, a.conversation_id
        FROM agreements a JOIN customers cu ON cu.id = a.customer_id JOIN broadcasters br ON br.id = a.broadcaster_id
        ORDER BY CASE a.status WHEN 'receipt_uploaded' THEN 0 WHEN 'awaiting_payment' THEN 1 ELSE 2 END, a.id DESC LIMIT 200`).all();
      return json(res, 200, { agreements: rows.map((r) => ({ ...agreementView(r), customerName: r.customer_name, broadcasterName: r.broadcaster_name, conversationId: r.conversation_id, receiptUploadedAt: r.receipt_uploaded_at })) });
    }

    m = pathname.match(/^\/api\/admin\/agreements\/(\d+)\/review$/);
    if (m && method === 'POST') {
      const id = Number(m[1]);
      const row = await db.prepare('SELECT * FROM agreements WHERE id = ?').get(id);
      if (!row) return json(res, 404, { error: 'not_found' });
      const body = await readBody(req);
      const decision = String(body.decision || '');
      if (!['approve', 'reject'].includes(decision)) return json(res, 400, { error: 'bad_decision' });
      const note = String(body.note || '').trim();
      const status = decision === 'approve' ? 'approved' : 'rejected';
      if (decision === 'approve' && row.status !== 'payment_submitted' && row.status !== 'awaiting_payment') {
        return json(res, 409, { error: 'wrong_state', message: 'الطلب مش جاهز للمراجعة' });
      }
      await db.prepare("UPDATE agreements SET status = ?, payment_status = ?, review_note = ?, reviewed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?")
        .run(status, decision === 'approve' ? 'paid' : 'rejected', note, id);
      const updated = await db.prepare('SELECT * FROM agreements WHERE id = ?').get(id);
      broadcastToConversation(updated.conversation_id, { type: 'agreement', conversationId: updated.conversation_id, agreement: agreementView(updated) });
      pushToCustomer(updated.customer_id, decision === 'approve'
        ? { title: 'تم تأكيد الدفع', body: 'وصلنا مبلغ طلبك. بنجهز المكالمة.', data: { open: 'room', conversation_id: updated.conversation_id } }
        : { title: 'التحويل ما اتقبلش', body: 'راجع طلبك من التطبيق أو كلم الإدارة.', data: { open: 'room', conversation_id: updated.conversation_id } });
      return json(res, 200, { agreement: agreementView(updated) });
    }

    m = pathname.match(/^\/api\/admin\/agreements\/(\d+)\/enable-call$/);
    if (m && method === 'POST') {
      const id = Number(m[1]);
      const row = await db.prepare('SELECT * FROM agreements WHERE id = ?').get(id);
      if (!row) return json(res, 404, { error: 'not_found' });
      const enBc = await db.prepare('SELECT b.display_only FROM broadcasters b JOIN conversations c ON c.broadcaster_id = b.id WHERE c.id = ?').get(row.conversation_id);
      if (enBc && enBc.display_only) return json(res, 409, { error: 'display_only', message: 'البروفايل ده إعلاني، ما بتقدر تشغل مكالمة عليه.' });
      if (row.status !== 'approved') return json(res, 409, { error: 'wrong_state', message: 'لازم توافق على التحويل أول' });
      const body = await readBody(req).catch(() => ({}));
      const on = body.enabled === false ? false : true;
      const status = on ? 'call_enabled' : 'approved';
      await db.prepare("UPDATE agreements SET status = ?, call_enabled_at = CASE WHEN ? THEN datetime('now') ELSE NULL END, updated_at = datetime('now') WHERE id = ?")
        .run(status, on ? 1 : 0, id);
      const updated = await db.prepare('SELECT * FROM agreements WHERE id = ?').get(id);
      broadcastToConversation(updated.conversation_id, { type: 'agreement', conversationId: updated.conversation_id, agreement: agreementView(updated) });
      if (on) pushToCustomer(updated.customer_id, { title: 'المكالمة جاهزة', body: 'المبث جاهز. افتح المحادثة وابدأ المكالمة.', data: { open: 'room', conversation_id: updated.conversation_id } });
      return json(res, 200, { agreement: agreementView(updated) });
    }

    // one press in the panel: delete everything older than the retention period now
    if (pathname === '/api/admin/cleanup' && method === 'POST') {
      const days = await retentionDays();
      const result = await purgeExpired({ force: true });
      return json(res, 200, {
        deletedMessages: result.messages,
        deletedFiles: result.files,
        retentionDays: days,
        message: (result.messages || result.files) ? `اتحذف ${result.messages} رسالة و ${result.files} ملف` : 'ما في حاجة قديمة تحذف'
      });
    }

    if (pathname === '/api/admin/settings' && method === 'GET') {
      return json(res, 200, {
        settings: {
          payment_flow: await getSetting('payment_flow', 'confirm_then_pay'),
          currency: await getSetting('currency', 'USD'),
          transfer_name: await getSetting('transfer_name', ''),
          transfer_number: await getSetting('transfer_number', ''),
          transfer_note: await getSetting('transfer_note', ''),
          transfer_methods: await transferMethods(),
          support_phone: await getSetting('support_phone', ''),
          explainer_video: await getSetting('explainer_video', ''),
          retention_days: await retentionDays(),
          social_facebook: await getSetting('social_facebook', ''),
          social_tiktok: await getSetting('social_tiktok', ''),
          social_youtube: await getSetting('social_youtube', ''),
          social_instagram: await getSetting('social_instagram', ''),
          social_whatsapp: await getSetting('social_whatsapp', ''),
          social_facebook_group: await getSetting('social_facebook_group', '')
        }
      });
    }

    if (pathname === '/api/admin/settings' && method === 'POST') {
      const body = await readBody(req);
      if (body.payment_flow) {
        if (!['confirm_then_pay', 'call_first'].includes(body.payment_flow)) return json(res, 400, { error: 'bad_value' });
        await setSetting('payment_flow', body.payment_flow);
      }
      if (body.retention_days !== undefined) {
        const days = Number(body.retention_days);
        if (!Number.isFinite(days) || days < 1 || days > 365) return json(res, 400, { error: 'bad_retention', message: 'مدة الاحتفاظ لازم تكون بين يوم و٣٦٥ يوم' });
        const rounded = Math.round(days);
        await setSetting('retention_days', rounded);
        // re-date what is still stored onto the new window: a shorter period takes
        // effect at once, a longer one keeps what is already there
        await db.prepare(`UPDATE messages SET expires_at = datetime(created_at, '+${rounded} days') WHERE created_at IS NOT NULL`).run();
      }
      for (const key of ['currency', 'transfer_name', 'transfer_number', 'transfer_note', 'support_phone', 'explainer_video', 'social_facebook', 'social_tiktok', 'social_youtube', 'social_instagram', 'social_whatsapp', 'social_facebook_group']) {
        if (body[key] !== undefined) await setSetting(key, String(body[key]));
      }
      if (Array.isArray(body.transfer_methods)) {
        const cleaned = body.transfer_methods
          .map((x, i) => ({ id: String(x.id || `m${i + 1}`).slice(0, 24), name: String(x.name || '').slice(0, 60), number: String(x.number || '').slice(0, 40), note: String(x.note || '').slice(0, 120) }))
          .filter((x) => x.name);
        await setSetting('transfer_methods', JSON.stringify(cleaned));
      }
      return json(res, 200, {
        settings: {
          payment_flow: await getSetting('payment_flow', 'confirm_then_pay'),
          currency: await getSetting('currency', 'USD'),
          transfer_name: await getSetting('transfer_name', ''),
          transfer_number: await getSetting('transfer_number', ''),
          transfer_note: await getSetting('transfer_note', ''),
          transfer_methods: await transferMethods(),
          support_phone: await getSetting('support_phone', ''),
          explainer_video: await getSetting('explainer_video', ''),
          retention_days: await retentionDays(),
          social_facebook: await getSetting('social_facebook', ''),
          social_tiktok: await getSetting('social_tiktok', ''),
          social_youtube: await getSetting('social_youtube', ''),
          social_instagram: await getSetting('social_instagram', ''),
          social_whatsapp: await getSetting('social_whatsapp', ''),
          social_facebook_group: await getSetting('social_facebook_group', '')
        }
      });
    }

    const ownerOnly = async (req, res) => {
      const me = await db.prepare('SELECT * FROM admins WHERE id = ?').get(ctx.id);
      if (!me || me.role === 'supervisor') { json(res, 403, { error: 'forbidden_scope', message: 'ما عندك صلاحية للحاجة دي' }); return false; }
      return true;
    };

    if (pathname === '/api/admin/supervisors' && method === 'GET') {
      if (!ownerOnly(req, res)) return;
      const rows = await db.prepare("SELECT id, username, name, role, active, created_at FROM admins WHERE role = 'supervisor' ORDER BY created_at DESC").all();
      return json(res, 200, { supervisors: rows.map((r) => ({ id: r.id, username: r.username, name: r.name || r.username, active: !!r.active, createdAt: r.created_at })) });
    }

    if (pathname === '/api/admin/supervisors' && method === 'POST') {
      if (!ownerOnly(req, res)) return;
      const body = await readBody(req);
      const name = String(body.name || '').trim().slice(0, 60);
      const username = String(body.username || '').trim().toLowerCase().slice(0, 40);
      const password = String(body.password || '');
      if (name.length < 2) return json(res, 400, { error: 'name_required', message: 'اكتب اسم المشرف' });
      if (username.length < 3) return json(res, 400, { error: 'username_short', message: 'اسم الدخول قصير' });
      if (password.length < 6) return json(res, 400, { error: 'password_short', message: 'كلمة السر لازم ٦ حروف على الأقل' });
      if (await db.prepare('SELECT id FROM admins WHERE username = ?').get(username)) return json(res, 409, { error: 'username_taken', message: 'اسم الدخول مستخدم' });
      const info = await db.prepare("INSERT INTO admins(username, password_hash, role, name, created_by) VALUES(?, ?, 'supervisor', ?, ?)")
        .run(username, hashPassword(password), name, ctx.id);
      const row = await db.prepare('SELECT id, username, name, active, created_at FROM admins WHERE id = ?').get(Number(info.lastInsertRowid));
      return json(res, 201, { supervisor: { id: row.id, username: row.username, name: row.name, active: true, createdAt: row.created_at } });
    }

    m = pathname.match(/^\/api\/admin\/supervisors\/(\d+)$/);
    if (m && method === 'PATCH') {
      if (!ownerOnly(req, res)) return;
      const id = Number(m[1]);
      const row = await db.prepare("SELECT * FROM admins WHERE id = ? AND role = 'supervisor'").get(id);
      if (!row) return json(res, 404, { error: 'not_found' });
      const body = await readBody(req);
      if (body.active !== undefined) await db.prepare('UPDATE admins SET active = ? WHERE id = ?').run(body.active ? 1 : 0, id);
      if (body.password) await db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(hashPassword(String(body.password)), id);
      if (body.name) await db.prepare('UPDATE admins SET name = ? WHERE id = ?').run(String(body.name).slice(0, 60), id);
      const updated = await db.prepare('SELECT id, username, name, active FROM admins WHERE id = ?').get(id);
      return json(res, 200, { supervisor: { id: updated.id, username: updated.username, name: updated.name, active: !!updated.active } });
    }

    if (pathname === '/api/admin/requests' && method === 'GET') {
      const rows = await db.prepare('SELECT * FROM admin_requests ORDER BY CASE status WHEN \'new\' THEN 0 ELSE 1 END, created_at DESC').all();
      return json(res, 200, { requests: rows.map((r) => ({ id: r.id, kind: r.kind, name: r.name, phone: r.phone, message: r.message, status: r.status, note: r.note, customerId: r.customer_id, createdAt: r.created_at, handledAt: r.handled_at })) });
    }

    m = pathname.match(/^\/api\/admin\/requests\/(\d+)$/);
    if (m && method === 'PATCH') {
      const body = await readBody(req);
      const row = await db.prepare('SELECT * FROM admin_requests WHERE id = ?').get(Number(m[1]));
      if (!row) return json(res, 404, { error: 'not_found' });
      const status = ['new', 'handled', 'rejected'].includes(body.status) ? body.status : row.status;
      const note = body.note !== undefined ? String(body.note).slice(0, 500) : row.note;
      await db.prepare("UPDATE admin_requests SET status = ?, note = ?, handled_at = CASE WHEN ? = 'new' THEN NULL ELSE datetime('now') END WHERE id = ?").run(status, note, status, row.id);
      return json(res, 200, { request: { id: row.id, status } });
    }
  }

  return json(res, 404, { error: 'not_found' });
}

function serveStatic(rootDir, urlPath, res) {
  let rel = decodeURIComponent(urlPath);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.join(rootDir, rel);
  if (!filePath.startsWith(rootDir)) { res.writeHead(403); res.end('forbidden'); return; }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(filePath).pipe(res);
}

// The built Android app, served from the repo so a phone can install it straight
// from the site. Same file that was signed against the live URL.
const APK_PATH = path.join(__dirname, '..', 'web', 'download', 'jakhnoon.apk');
// the version shown on the download page, kept next to the file it describes
const APK_VERSION = '2.2.2';
function serveApk(req, res) {
  let st;
  try { st = fs.statSync(APK_PATH); } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('apk not built yet');
    return;
  }
  res.writeHead(200, {
    'content-type': 'application/vnd.android.package-archive',
    'content-length': st.size,
    'content-disposition': 'attachment; filename="jakhnoon.apk"',
    'cache-control': 'public, max-age=300'
  });
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(APK_PATH).pipe(res);
}

// Video and poster: a phone asks for byte ranges so it can start playing before
// the whole file lands, and can seek. No range support means no inline playback
// on iOS at all, so this is not optional for the explainer.
const MEDIA_DIR = path.join(__dirname, '..', 'web', 'download');
const MEDIA = {
  '/download/jakhnoon-explainer.mp4': { file: 'jakhnoon-explainer.mp4', type: 'video/mp4' },
  '/download/jakhnoon-explainer-poster.jpg': { file: 'jakhnoon-explainer-poster.jpg', type: 'image/jpeg' }
};
function serveMedia(req, res, entry) {
  const filePath = path.join(MEDIA_DIR, entry.file);
  let st;
  try { st = fs.statSync(filePath); } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
    return;
  }
  const total = st.size;
  const headers = { 'content-type': entry.type, 'accept-ranges': 'bytes', 'cache-control': 'public, max-age=86400' };
  const range = req.headers.range;
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
  if (m && (m[1] || m[2])) {
    let start = m[1] === '' ? null : Number(m[1]);
    let end = m[2] === '' ? null : Number(m[2]);
    if (start === null) { start = Math.max(0, total - (end || 0)); end = total - 1; }
    if (end === null || end >= total) end = total - 1;
    if (start > end || start >= total) {
      res.writeHead(416, { 'content-range': `bytes */${total}` });
      res.end();
      return;
    }
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${total}`, 'content-length': end - start + 1 });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...headers, 'content-length': total });
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(filePath).pipe(res);
}

// Basic hardening on every response. The app loads only its own files; the start page
// embeds the explainer video in a frame, so frames stay allowed from self and youtube.
function securityHeaders(res) {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'SAMEORIGIN');
  res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
  res.setHeader('permissions-policy', 'camera=(self), microphone=(self), geolocation=()');
  res.setHeader('content-security-policy', "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:; frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com; frame-ancestors 'self'; base-uri 'self'; form-action 'self'");
}

function makeServer(kind) {
  return http.createServer(async (req, res) => {
    securityHeaders(res);
    const parsed = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = parsed.pathname;
    try {
      if (pathname.startsWith('/api/')) { await api(req, res, pathname, parsed.searchParams); return; }
      if (pathname === '/download/jakhnoon.apk') { serveApk(req, res); return; }
      if (MEDIA[pathname]) { serveMedia(req, res, MEDIA[pathname]); return; }
      if (pathname === '/start' || pathname === '/start/') { serveStatic(path.join(WEB_DIR, 'start'), '/index.html', res); return; }
      if (pathname === '/download' || pathname === '/download/') { res.writeHead(302, { location: '/start' }); res.end(); return; }
      if (pathname.startsWith('/shared/')) { serveStatic(path.join(WEB_DIR, 'shared'), pathname.slice('/shared'.length), res); return; }
      if (kind === 'admin') { serveStatic(path.join(WEB_DIR, 'admin'), pathname, res); return; }
      // single-port hosting: the admin panel also answers on /admin/ of the main server
      if (pathname === '/admin') { res.writeHead(302, { location: '/admin/' }); res.end(); return; }
      if (pathname.startsWith('/admin/')) { serveStatic(path.join(WEB_DIR, 'admin'), pathname.slice('/admin'.length), res); return; }
      if (pathname.startsWith('/room')) { serveStatic(path.join(WEB_DIR, 'broadcaster'), pathname.replace(/^\/room/, '') || '/', res); return; }
      serveStatic(path.join(WEB_DIR, 'customer'), pathname, res);
    } catch (err) {
      const raw = String((err && err.message) || err);
      if (res.headersSent) return;
      if (raw === 'bad_json') return json(res, 400, { error: 'bad_json', message: 'الطلب غير صالح' });
      if (raw === 'body_too_large') return json(res, 413, { error: 'too_large', message: 'الملف كبير شديد' });
      if (/unique constraint|duplicate key|UNIQUE constraint/i.test(raw)) return json(res, 409, { error: 'duplicate', message: 'البيانات دي موجودة قبل كده' });
      console.error('request failed:', raw);
      return json(res, 500, { error: 'server_error', message: 'حصلت مشكلة عندنا. جرب تاني بعد شوية.' });
    }
  });
}

const appServer = makeServer('app');
const adminServer = makeServer('admin');

const wss = new WebSocketServer({ noServer: true });
wss.on('connection', (ws, req) => {
  const urlObj = new URL(req.url, 'http://localhost');
  const ctx = verifyToken(urlObj.searchParams.get('token'));
  if (!ctx) { ws.close(4001, 'unauthorized'); return; }
  ws.ctx = ctx;
  ws.rooms = new Set();
  if (ctx.role === 'broadcaster') {
    if (!broadcasterSockets.has(ctx.id)) broadcasterSockets.set(ctx.id, new Set());
    broadcasterSockets.get(ctx.id).add(ws);
    ws.on('close', () => {
      const set = broadcasterSockets.get(ctx.id);
      if (set) { set.delete(ws); if (!set.size) broadcasterSockets.delete(ctx.id); }
    });
  }
  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === 'sub' && msg.conversationId) {
      const conv = await conversationFor(ws.ctx, msg.conversationId);
      if (!conv) return;
      ws.rooms.add(conv.id);
      if (!subscribers.has(conv.id)) subscribers.set(conv.id, new Set());
      subscribers.get(conv.id).add(ws);
    }
    if (msg.type === 'unsub' && msg.conversationId) {
      const set = subscribers.get(Number(msg.conversationId));
      if (set) set.delete(ws);
      ws.rooms.delete(Number(msg.conversationId));
    }
    if (msg.type === 'typing' && msg.conversationId) {
      broadcastToConversation(Number(msg.conversationId), { type: 'typing', conversationId: Number(msg.conversationId), role: ws.ctx.role, at: Date.now() });
    }
  });
  ws.on('close', () => {
    for (const id of ws.rooms) {
      const set = subscribers.get(id);
      if (set) set.delete(ws);
    }
  });
});

// ---------- call signalling (WebRTC) + server-side minute clock ----------
// The clock lives here. It only runs while both sides are connected, and it is
// flushed to the database on every tick and on any disconnect, so a dropped
// network pauses the meter instead of burning paid minutes. When the paid
// minutes are gone the call closes and cannot be reopened.
const callWss = new WebSocketServer({ noServer: true });
const callRooms = new Map(); // agreementId -> { peers: Map(peerKey -> {ws, party}), sessionId, timer, lastTick }

const agreementRow = async (id) => await db.prepare('SELECT * FROM agreements WHERE id = ?').get(id);
const remainingSeconds = (row) => Math.max(0, (row.minutes || 0) * 60 - (row.consumed_seconds || 0));

async function flushClock(room, agreementId) {
  if (!room.lastTick) return;
  const now = Date.now();
  const delta = Math.max(0, Math.round((now - room.lastTick) / 1000));
  room.lastTick = now;
  if (delta <= 0) return;
  const row = await agreementRow(agreementId);
  if (!row) return;
  const consumed = Math.min((row.minutes || 0) * 60, (row.consumed_seconds || 0) + delta);
  await db.prepare('UPDATE agreements SET consumed_seconds = ? WHERE id = ?').run(consumed, agreementId);
}

async function stopClock(room, agreementId) {
  if (room.timer) { clearInterval(room.timer); room.timer = null; }
  await flushClock(room, agreementId);
  room.lastTick = null;
}

function eachPeer(room, fn) {
  for (const [key, peer] of room.peers) {
    if (peer.ws.readyState === 1) fn(peer.ws, key, peer.party);
  }
}

function startClock(room, agreementId) {
  if (room.timer) return;
  room.lastTick = Date.now();
  room.timer = setInterval(async () => {
    await flushClock(room, agreementId);
    const row = await agreementRow(agreementId);
    const left = remainingSeconds(row);
    eachPeer(room, (ws) => ws.send(JSON.stringify({ type: 'tick', remainingSeconds: left })));
    if (left <= 0) {
      await stopClock(room, agreementId);
      await db.prepare("UPDATE agreements SET status = 'completed', updated_at = datetime('now') WHERE id = ? AND status = 'call_enabled'").run(agreementId);
      eachPeer(room, (ws) => { ws.send(JSON.stringify({ type: 'expired' })); ws.close(4000, 'minutes_over'); });
    }
  }, 5000);
}

async function endCallSession(room, agreementId, endedBy) {
  if (!room || !room.sessionId) return;
  const session = await db.prepare('SELECT * FROM call_sessions WHERE id = ?').get(room.sessionId);
  if (session && !session.ended_at) {
    const started = new Date(session.started_at.replace(' ', 'T') + 'Z').getTime();
    const seconds = Math.max(0, Math.round((Date.now() - started) / 1000));
    await db.prepare("UPDATE call_sessions SET ended_at = datetime('now'), duration_seconds = ?, ended_by = ? WHERE id = ?").run(seconds, endedBy || 'system', room.sessionId);
  }
  room.sessionId = null;
}

function roomHasBoth(room) {
  return room.peers.has('customer') && room.peers.has('broadcaster');
}

callWss.on('connection', async (ws, req) => {
  const urlObj = new URL(req.url, 'http://localhost');
  const ctx = verifyToken(urlObj.searchParams.get('token'));
  if (!ctx || ctx.role !== 'call') { ws.close(4001, 'unauthorized'); return; }
  const agreement = await agreementRow(ctx.agreementId);
  if (!agreement || agreement.status !== 'call_enabled') { ws.close(4003, 'not_enabled'); return; }
  if (remainingSeconds(agreement) <= 0) { ws.close(4004, 'no_minutes'); return; }

  const key = agreement.id;
  if (!callRooms.has(key)) callRooms.set(key, { peers: new Map(), sessionId: null, timer: null, lastTick: null });
  const room = callRooms.get(key);

  const party = ctx.party === 'admin' ? 'admin' : ctx.party === 'broadcaster' ? 'broadcaster' : 'customer';
  const peerKey = party === 'admin' ? `admin:${ctx.uid}` : party;
  const existing = room.peers.get(peerKey);
  if (existing) { try { existing.ws.close(4002, 'replaced'); } catch {} }
  room.peers.set(peerKey, { ws, party });
  ws.peerKey = peerKey;
  ws.party = party;

  // the newcomer learns who is already here and calls each of them
  const others = [...room.peers.entries()].filter(([k]) => k !== peerKey).map(([k, v]) => ({ key: k, party: v.party }));
  ws.send(JSON.stringify({ type: 'peers', peers: others, remainingSeconds: remainingSeconds(agreement), you: party }));

  // everyone already here learns about the newcomer
  eachPeer(room, (other, otherKey) => {
    if (otherKey === peerKey) return;
    other.send(JSON.stringify({ type: 'peer-joined', key: peerKey, party }));
  });

  if (roomHasBoth(room)) {
    if (!room.sessionId) {
      const info = await db.prepare('INSERT INTO call_sessions(agreement_id) VALUES(?)').run(key);
      room.sessionId = Number(info.lastInsertRowid);
    }
    startClock(room, key);
  }

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === 'bye') {
      // End is a pause, not a burn: the meter stops and the paid minutes stay on the
      // agreement, so the same call can be picked up again from the chat. Only the
      // clock running out closes the call for good.
      stopClock(room, key);
      await endCallSession(room, key, `${party}_pause`);
      await db.prepare("UPDATE agreements SET updated_at = datetime('now') WHERE id = ?").run(key);
      eachPeer(room, (other, otherKey) => {
        if (otherKey === peerKey) return;
        other.send(JSON.stringify({ type: 'peer-left', key: peerKey, party }));
      });
      return;
    }
    if (msg.type === 'close') {
      // a deliberate hard end: the call is over and whatever minutes are left are gone.
      // The screen warns about that before it sends this.
      stopClock(room, key);
      await endCallSession(room, key, `${party}_close`);
      await db.prepare("UPDATE agreements SET status = 'completed', updated_at = datetime('now') WHERE id = ? AND status = 'call_enabled'").run(key);
      eachPeer(room, (other, otherKey) => {
        if (otherKey === peerKey) return;
        other.send(JSON.stringify({ type: 'closed', by: party }));
      });
      return;
    }
    if (['offer', 'answer', 'ice'].includes(msg.type)) {
      const target = msg.to ? room.peers.get(msg.to) : null;
      if (target && target.ws.readyState === 1) {
        target.ws.send(JSON.stringify({ ...msg, from: peerKey }));
      }
    }
  });

  ws.on('close', async () => {
    if (room.peers.get(peerKey)?.ws === ws) room.peers.delete(peerKey);
    eachPeer(room, (other) => other.send(JSON.stringify({ type: 'peer-left', key: peerKey, party })));
    if (!roomHasBoth(room)) stopClock(room, key);
    if (room.peers.size === 0) {
      await endCallSession(room, key, 'disconnect');
      callRooms.delete(key);
    }
  });
});

appServer.on('upgrade', (req, socket, head) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/ws') {
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  } else if (pathname === '/ws-call') {
    callWss.handleUpgrade(req, socket, head, (ws) => callWss.emit('connection', ws, req));
  } else {
    socket.destroy();
  }
});

// nothing serves until the schema exists and the first-run seed has run
ready.then(async () => {
  const bucket = await storage.ensureBucket().catch((err) => ({ error: err.message }));
  if (bucket.error) console.error('storage bucket:', bucket.error);
  else if (bucket.remote) console.log(`storage: bucket ${storage.BUCKET} ${bucket.created ? 'created' : 'ready'}`);
  else console.log('storage: local folder (no Supabase keys)');

  // bookings made before the name was stored carry only the method id: fill the readable name once
  const backfillMethodNames = async () => {
    try {
      const methods = await transferMethods();
      const rows = await db.prepare('SELECT id, transfer_method FROM agreements WHERE transfer_method IS NOT NULL AND transfer_method_name IS NULL').all();
      for (const r of rows) {
        const m = methods.find((x) => x.id === r.transfer_method);
        if (m) await db.prepare('UPDATE agreements SET transfer_method_name = ? WHERE id = ?').run(m.name, r.id);
      }
    } catch (err) { console.error('method name backfill:', err.message); }
  };
  backfillMethodNames();

  purgeExpired().catch((err) => console.error('purge failed', err.message));
  setInterval(() => { purgeExpired().catch((err) => console.error('purge failed', err.message)); }, 5 * 60 * 1000).unref();

  appServer.listen(PORT, '0.0.0.0', () => console.log(`app on http://0.0.0.0:${PORT}`));
  adminServer.on('upgrade', (req, socket, head) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/ws-call') {
      callWss.handleUpgrade(req, socket, head, (ws) => callWss.emit('connection', ws, req));
    } else {
      socket.destroy();
    }
  });

  // one port is the only thing a PaaS gives us, so a hosted database implies single port
  const singlePort = process.env.SINGLE_PORT === '1' || ADMIN_PORT === PORT || !!process.env.DATABASE_URL;
  if (singlePort) {
    console.log(`admin on http://localhost:${PORT}/admin/`);
  } else {
    adminServer.listen(ADMIN_PORT, '0.0.0.0', () => console.log(`admin on http://0.0.0.0:${ADMIN_PORT}`));
  }
}).catch((err) => {
  console.error('startup failed:', err);
  process.exit(1);
});
