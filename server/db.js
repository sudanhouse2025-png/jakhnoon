const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword } = require('./auth');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'voice'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'receipts'), { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'jakhnoon.db'));
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS broadcasters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  price_per_minute REAL NOT NULL DEFAULT 1500,
  currency TEXT NOT NULL DEFAULT 'SDG',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS broadcaster_packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  broadcaster_id INTEGER NOT NULL REFERENCES broadcasters(id),
  minutes INTEGER NOT NULL,
  price REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (broadcaster_id, minutes)
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS admin_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  device_id TEXT,
  customer_id INTEGER,
  status TEXT NOT NULL DEFAULT 'new',
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  handled_at TEXT
);

CREATE TABLE IF NOT EXISTS blocked_devices (
  device_id TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS customer_devices (
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  device_id TEXT NOT NULL,
  last_seen TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (customer_id, device_id)
);

CREATE TABLE IF NOT EXISTS blocked_phones (
  phone TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  broadcaster_id INTEGER NOT NULL REFERENCES broadcasters(id),
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_message_at TEXT,
  UNIQUE (customer_id, broadcaster_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id),
  sender_role TEXT NOT NULL,
  sender_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'text',
  body TEXT NOT NULL DEFAULT '',
  voice_file TEXT,
  voice_mime TEXT,
  duration_ms INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS blocked_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL,
  sender_role TEXT NOT NULL,
  sender_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS agreements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL UNIQUE REFERENCES conversations(id),
  customer_id INTEGER NOT NULL,
  broadcaster_id INTEGER NOT NULL,
  reference TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  payment_flow TEXT NOT NULL,
  payment_status TEXT NOT NULL DEFAULT 'none',
  minutes INTEGER NOT NULL DEFAULT 10,
  price_per_minute REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'SDG',
  transfer_method TEXT,
  transaction_ref TEXT,
  submitted_at TEXT,
  call_enabled_at TEXT,
  consumed_seconds INTEGER NOT NULL DEFAULT 0,
  receipt_file TEXT,
  receipt_mime TEXT,
  receipt_uploaded_at TEXT,
  review_note TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS call_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agreement_id INTEGER NOT NULL REFERENCES agreements(id),
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT,
  duration_seconds INTEGER,
  ended_by TEXT
);

CREATE TABLE IF NOT EXISTS ratings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agreement_id INTEGER NOT NULL UNIQUE REFERENCES agreements(id),
  customer_id INTEGER NOT NULL,
  broadcaster_id INTEGER NOT NULL,
  stars INTEGER NOT NULL,
  comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ratings_broadcaster ON ratings(broadcaster_id);

CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);
CREATE INDEX IF NOT EXISTS idx_conv_customer ON conversations(customer_id);
CREATE INDEX IF NOT EXISTS idx_conv_broadcaster ON conversations(broadcaster_id);
`);

function getSetting(key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}

// chat retention: voice clips are one-play, text messages expire after a week
function ensureColumn(table, name, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
}
ensureColumn('messages', 'expires_at', 'TEXT');
ensureColumn('messages', 'opened_at', 'TEXT');
ensureColumn('messages', 'purged', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('customers', 'device_id', 'TEXT');
ensureColumn('customers', 'blocked', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('customers', 'blocked_at', 'TEXT');
ensureColumn('customers', 'blocked_reason', 'TEXT');
ensureColumn('conversations', 'purged_messages', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('conversations', 'purged_at', 'TEXT');

function seed() {
  const adminCount = db.prepare('SELECT COUNT(*) AS c FROM admins').get().c;
  if (adminCount === 0) {
    db.prepare('INSERT INTO admins(username, password_hash) VALUES(?, ?)').run('admin', hashPassword(process.env.JAKHNOON_ADMIN_PASSWORD || 'jakhnoon123'));
  }
  if (!getSetting('payment_flow')) setSetting('payment_flow', 'confirm_then_pay');
  if (!getSetting('currency')) setSetting('currency', 'SDG');
  // set from the admin panel; empty means no WhatsApp button is shown
  if (getSetting('support_phone') === undefined || getSetting('support_phone') === null) setSetting('support_phone', '');
  if (!getSetting('transfer_name')) setSetting('transfer_name', 'جخنون — تجريبي');
  if (!getSetting('transfer_number')) setSetting('transfer_number', '0100 0000 0000');
  if (!getSetting('transfer_note')) setSetting('transfer_note', 'رقم تجريبي، بدّله من الإعدادات.');
  if (!getSetting('transfer_methods')) {
    setSetting('transfer_methods', JSON.stringify([
      { id: 'bankak', name: 'بنكك', number: '0000 0000 0000', note: 'تجريبي — بدّله من الإعدادات' },
      { id: 'wallet', name: 'محفظة موبايل', number: '0000 0000 0000', note: 'تجريبي — بدّله من الإعدادات' }
    ]));
  }

  const bcCount = db.prepare('SELECT COUNT(*) AS c FROM broadcasters').get().c;
  if (bcCount === 0) {
    const rows = [
      ['نعمات', '0912000001', 'خريجة إعلام جامعة الخرطوم، خبرة ٣ سنين في البث الصوتي. بحب الكلام الهادي والمقابلات، وبسمع أكتر ما بحكي. بقدم جلسات استماع ومشورة بسيطة.', 1, 1500],
      ['سارة', '0912000002', 'طالبة طب في السنة الرابعة، متطوعة في دعم نفسي للشباب. بقدم جلسات فضفضة بالعربي السوداني، وبحب القهوة والكتب.', 1, 1200],
      ['محمد', '0912000003', 'مهندس صوت ومذيع سابق في راديو محلي. بعمل جلسات نقاش عن السفر والغربة والحياة برة السودان.', 0, 1800],
      ['ريم', '0912000004', 'مدرّسة لغة إنجليزية، بتكلم عربي وإنجليزي. جلسات محادثة بالإنجليزي للمبتدئين ومراجعة سريعة قبل المقابلات.', 1, 2000]
    ];
    const insert = db.prepare('INSERT INTO broadcasters(name, phone, password_hash, bio, active, price_per_minute) VALUES(?, ?, ?, ?, ?, ?)');
    const pkg = db.prepare('INSERT INTO broadcaster_packages(broadcaster_id, minutes, price) VALUES(?, ?, ?)');
    for (const [name, phone, bio, active, price] of rows) {
      const info = insert.run(name, phone, hashPassword('123456'), bio, active, price);
      const id = Number(info.lastInsertRowid);
      pkg.run(id, 15, 30000);
      pkg.run(id, 30, 50000);
    }
  }

  const custCount = db.prepare('SELECT COUNT(*) AS c FROM customers').get().c;
  if (custCount === 0) {
    db.prepare('INSERT INTO customers(name, phone, password_hash) VALUES(?, ?, ?)').run('مازن', '0999000001', hashPassword('123456'));
  }
}

seed();

module.exports = { db, getSetting, setSetting, DATA_DIR };
