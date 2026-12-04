const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const seed = require('./seed');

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
  display_only INTEGER NOT NULL DEFAULT 0,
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
  conversation_id INTEGER NOT NULL REFERENCES conversations(id),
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
CREATE TABLE IF NOT EXISTS device_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_role TEXT NOT NULL DEFAULT 'broadcaster',
  owner_id INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL DEFAULT 'android',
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
ensureColumn('admins', 'role', "TEXT NOT NULL DEFAULT 'admin'");
ensureColumn('admins', 'name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('agreements', 'transfer_method_name', 'TEXT');
ensureColumn('admins', 'active', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('admins', 'created_by', 'INTEGER');
ensureColumn('customers', 'device_id', 'TEXT');
ensureColumn('customers', 'blocked', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('customers', 'blocked_at', 'TEXT');
ensureColumn('customers', 'blocked_reason', 'TEXT');
ensureColumn('conversations', 'purged_messages', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('conversations', 'purged_at', 'TEXT');
ensureColumn('broadcasters', 'display_only', 'INTEGER NOT NULL DEFAULT 0');

const ready = seed({ db, getSetting, setSetting });

function dbStatus() {
  return { backend: 'sqlite', connected: true, error: null };
}

module.exports = { db, getSetting, setSetting, DATA_DIR, ready, dbStatus };
