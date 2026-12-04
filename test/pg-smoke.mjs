// Proves the Postgres data layer against the exact query shapes the server uses.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { db, getSetting, setSetting } = require('../server/db.pg.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name, extra ?? ''); } };

const admin = await db.prepare("INSERT INTO admins(username, password_hash, role, name) VALUES(?, ?, ?, ?)").run('root', 'h', 'admin', 'المدير');
ok('admin insert returns id', Number.isInteger(admin.lastInsertRowid) && admin.lastInsertRowid === 1, admin);

const b = await db.prepare("INSERT INTO broadcasters(name, phone, password_hash, bio, active, price_per_minute, currency) VALUES(?, ?, ?, ?, 1, ?, 'SDG')").run('سارة', '0911000001', 'h', 'مذيعة', 1500);
ok('broadcaster id', b.lastInsertRowid === 1, b);

await db.prepare('INSERT INTO broadcaster_packages(broadcaster_id, minutes, price) VALUES(?, ?, ?) ON CONFLICT(broadcaster_id, minutes) DO UPDATE SET price = excluded.price').run(1, 15, 30000);
await db.prepare('INSERT INTO broadcaster_packages(broadcaster_id, minutes, price) VALUES(?, ?, ?) ON CONFLICT(broadcaster_id, minutes) DO UPDATE SET price = excluded.price').run(1, 15, 32000);
const pkg = await db.prepare('SELECT * FROM broadcaster_packages WHERE broadcaster_id = ? AND active = 1 ORDER BY minutes').all(1);
ok('package upsert keeps one row, new price', pkg.length === 1 && pkg[0].price === 32000, pkg);

const c = await db.prepare('INSERT INTO customers(name, phone, password_hash, device_id) VALUES(?, ?, ?, ?)').run('محمد', '0922000002', 'h', 'dev-1');
ok('customer id', c.lastInsertRowid === 1, c);
let dupErr = null;
try { await db.prepare('INSERT INTO customers(name, phone, password_hash) VALUES(?, ?, ?)').run('x', '0922000002', 'h'); } catch (e) { dupErr = e; }
ok('duplicate phone rejected', dupErr && /duplicate key|unique/i.test(dupErr.message), dupErr && dupErr.message);

await db.prepare("INSERT INTO customer_devices(customer_id, device_id, last_seen) VALUES(?, ?, datetime('now')) ON CONFLICT(customer_id, device_id) DO UPDATE SET last_seen = excluded.last_seen").run(1, 'dev-1');
await db.prepare("INSERT INTO customer_devices(customer_id, device_id, last_seen) VALUES(?, ?, datetime('now')) ON CONFLICT(customer_id, device_id) DO UPDATE SET last_seen = excluded.last_seen").run(1, 'dev-1');
const devs = await db.prepare('SELECT COUNT(*) c FROM customer_devices WHERE customer_id = ?').get(1);
ok('device upsert single row', devs.c === 1, devs);

const conv = await db.prepare('INSERT INTO conversations(customer_id, broadcaster_id) VALUES(?, ?)').run(1, 1);
ok('conversation id', conv.lastInsertRowid === 1, conv);

const m = await db.prepare("INSERT INTO messages(conversation_id, sender_role, sender_id, kind, body, expires_at) VALUES(?, ?, ?, ?, ?, datetime('now', ?))").run(1, 'customer', 1, 'text', 'السلام عليكم', '+7 days');
ok('message insert with parameterised interval', m.lastInsertRowid === 1, m);
const row = await db.prepare('SELECT * FROM messages WHERE id = ?').get(m.lastInsertRowid);
ok('expires_at is 7 days ahead text', typeof row.expires_at === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(row.expires_at) && row.expires_at > row.created_at, row);

const notYet = await db.prepare("SELECT * FROM messages WHERE expires_at IS NOT NULL AND expires_at <= datetime('now')").all();
ok('nothing purged before expiry', notYet.length === 0, notYet);
await db.prepare("INSERT INTO messages(conversation_id, sender_role, sender_id, kind, body, expires_at) VALUES(?, ?, ?, ?, ?, datetime('now', ?))").run(1, 'broadcaster', 1, 'text', 'قديم', '-8 days');
const due = await db.prepare("SELECT * FROM messages WHERE expires_at IS NOT NULL AND expires_at <= datetime('now') AND purged = 0").all();
ok('old message is due for purge', due.length === 1 && due[0].body === 'قديم', due);

const rateCount = await db.prepare("SELECT COUNT(*) c FROM admin_requests WHERE phone = ? AND created_at >= datetime('now', '-1 hour')").get('0922000002');
ok('recent-requests window returns number 0', rateCount.c === 0, rateCount);

await db.prepare("INSERT INTO agreements(conversation_id, customer_id, broadcaster_id, reference, status, payment_flow, minutes, price_per_minute, total_amount) VALUES(?, ?, ?, ?, 'pending', 'transfer', ?, ?, ?)").run(1, 1, 1, 'JKH-1', 15, 2000, 30000);
const ag = await db.prepare('SELECT * FROM agreements WHERE conversation_id = ?').get(1);
ok('agreement roundtrip', ag && ag.reference === 'JKH-1' && ag.total_amount === 30000, ag);

await db.prepare('INSERT INTO ratings(agreement_id, customer_id, broadcaster_id, stars, comment) VALUES(?, ?, ?, ?, ?)').run(ag.id, 1, 1, 5, 'ممتازة');
const b2 = await db.prepare("INSERT INTO broadcasters(name, phone, password_hash, bio, active, price_per_minute, currency) VALUES(?, ?, ?, ?, 0, ?, 'SDG')").run('هبة', '0911000003', 'h', '', 1200);
const conv2 = await db.prepare('INSERT INTO conversations(customer_id, broadcaster_id) VALUES(?, ?)').run(1, b2.lastInsertRowid);
await db.prepare("INSERT INTO agreements(conversation_id, customer_id, broadcaster_id, reference, status, payment_flow, minutes, price_per_minute, total_amount) VALUES(?, ?, ?, ?, 'pending', 'transfer', ?, ?, ?)").run(conv2.lastInsertRowid, 1, b2.lastInsertRowid, 'JKH-2', 30, 2000, 50000);
const ag2 = await db.prepare('SELECT * FROM agreements WHERE reference = ?').get('JKH-2');
await db.prepare('INSERT INTO ratings(agreement_id, customer_id, broadcaster_id, stars, comment) VALUES(?, ?, ?, ?, ?)').run(ag2.id, 1, 1, 4, '');
const rt = await db.prepare('SELECT COUNT(*) c, ROUND(AVG(stars), 1) a FROM ratings WHERE broadcaster_id = ?').get(1);
ok('rating aggregate numbers', rt.c === 2 && rt.a === 4.5, rt);

const list = await db.prepare(`SELECT b.*, (SELECT COUNT(*) FROM conversations c WHERE c.broadcaster_id = b.id) AS conversations,
       (SELECT COUNT(*) FROM messages m JOIN conversations c2 ON c2.id = m.conversation_id WHERE c2.broadcaster_id = b.id) AS messages
  , (SELECT COUNT(*) FROM ratings r WHERE r.broadcaster_id = b.id) AS rating_count,
       (SELECT ROUND(AVG(r.stars), 1) FROM ratings r WHERE r.broadcaster_id = b.id) AS rating_avg
  FROM broadcasters b ORDER BY b.active DESC, b.id DESC`).all();
ok('broadcaster list with subselects', list.length === 2 && list[0].rating_count === 2 && list[0].rating_avg === 4.5 && list[0].conversations === 1 && list[0].messages === 2, list);

await setSetting('support_whatsapp', '0912345678');
ok('setting write+read', (await getSetting('support_whatsapp')) === '0912345678');
await setSetting('support_whatsapp', '0999999999');
ok('setting upsert', (await getSetting('support_whatsapp')) === '0999999999');
ok('setting default', (await getSetting('missing_key', 'x')) === 'x');

await db.prepare('INSERT INTO blocked_devices(device_id, reason) VALUES(?, ?) ON CONFLICT(device_id) DO UPDATE SET reason = excluded.reason').run('dev-9', 'احتيال');
const blk = await db.prepare('SELECT * FROM blocked_devices WHERE device_id = ?').get('dev-9');
ok('blocked device upsert', blk && blk.reason === 'احتيال', blk);

const upd = await db.prepare("UPDATE customers SET blocked = 1, blocked_at = datetime('now') WHERE id = ?").run(1);
ok('update reports changes', upd.changes === 1, upd);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
