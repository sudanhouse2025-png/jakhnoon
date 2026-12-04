// Postgres data layer for Jakhnoon.
// - Production: set DATABASE_URL (Supabase pooled connection string) and it uses `pg`.
// - Local/dev/test: no DATABASE_URL, so it runs PGlite (an in-process Postgres) on disk.
// The rest of the server keeps its SQLite-shaped calls (`db.prepare(sql).get(...)`),
// so `?` placeholders and `datetime('now')` are translated here, once.
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'voice'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'receipts'), { recursive: true });

const SCHEMA = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
const TS = "to_char(now(), 'YYYY-MM-DD HH24:MI:SS')";

let query;   // (sql, params) => { rows, rowCount }
let execAll; // (sql) => void

function translate(sql) {
  let out = String(sql)
    .replace(/datetime\('now',\s*'([+-]?\d+)\s*(days?|hours?|minutes?|months?)'\)/g,
      (m, n, unit) => `to_char(now() + interval '${n} ${unit}', 'YYYY-MM-DD HH24:MI:SS')`)
    .replace(/datetime\('now',\s*\?\)/g, `to_char(now() + (?::interval), 'YYYY-MM-DD HH24:MI:SS')`)
    .replace(/datetime\('now'\)/g, TS)
    // a column as the base: datetime(created_at, '+7 days'), used when the admin changes retention
    .replace(/datetime\(([a-z_.]+),\s*'([+-]?\d+)\s*(days?|hours?|minutes?|months?)'\)/g,
      (m, col, n, unit) => `to_char(${col}::timestamp + interval '${n} ${unit}', 'YYYY-MM-DD HH24:MI:SS')`);
  let i = 0;
  return out.replace(/\?/g, () => `$${++i}`);
}

// BigInt in a row would break JSON and arithmetic downstream.
function normRow(row) {
  for (const k of Object.keys(row)) if (typeof row[k] === 'bigint') row[k] = Number(row[k]);
  return row;
}

const ID_TABLES = new Set(['admins', 'broadcasters', 'broadcaster_packages', 'customers', 'admin_requests',
  'conversations', 'messages', 'blocked_attempts', 'agreements', 'call_sessions', 'ratings']);

function tableOf(sql) {
  const m = /^\s*insert\s+into\s+([a-z_]+)/i.exec(sql);
  return m ? m[1].toLowerCase() : null;
}

function prepare(sql) {
  const text = String(sql);
  const isInsert = /^\s*insert/i.test(text);
  const wantsId = isInsert && !/returning/i.test(text) && ID_TABLES.has(tableOf(text));
  return {
    async all(...args) {
      await schemaReady;
      const r = await query(translate(text), args);
      return r.rows;
    },
    async get(...args) {
      await schemaReady;
      const r = await query(translate(text), args);
      return r.rows[0] || null;
    },
    async run(...args) {
      await schemaReady;
      const withId = wantsId ? `${text} RETURNING id` : text;
      const r = await query(translate(withId), args);
      return { lastInsertRowid: r.rows[0] ? r.rows[0].id : null, changes: r.rowCount };
    }
  };
}

const db = {
  prepare,
  async exec(sql) {
    await schemaReady;
    return execAll(sql);
  }
};

async function init() {
  if (process.env.DATABASE_URL) {
    const { Pool, types } = require('pg');
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false },
      max: Number(process.env.PG_POOL || 8)
    });
    // pg hands back int8/numeric as strings; the app treats counts and averages as numbers.
    types.setTypeParser(20, (v) => Number(v));
    types.setTypeParser(1700, (v) => Number(v));
    query = async (sql, params) => {
      const r = await pool.query(sql, params);
      return { rows: r.rows.map(normRow), rowCount: r.rowCount };
    };
    execAll = (sql) => pool.query(sql);
    await pool.query(SCHEMA);
  } else {
    const { PGlite } = require('@electric-sql/pglite');
    const pglite = new PGlite(path.join(DATA_DIR, 'pg'));
    // PGlite hands numeric back as a string to keep precision; counts and averages must be numbers.
    const NUMERIC_OIDS = new Set([20, 21, 23, 700, 701, 1700]);
    query = async (sql, params) => {
      const r = await pglite.query(sql, params);
      const numeric = new Set();
      (r.fields || []).forEach((f, i) => { if (NUMERIC_OIDS.has(f.dataTypeID)) numeric.add(f.name); });
      const rows = r.rows.map((row) => {
        const out = normRow(row);
        for (const k of numeric) if (typeof out[k] === 'string') out[k] = Number(out[k]);
        return out;
      });
      return { rows, rowCount: r.affectedRows ?? rows.length };
    };
    execAll = (sql) => pglite.exec(sql);
    await pglite.exec(SCHEMA);
  }
}

const schemaReady = init();

// A host that cannot reach the database should still boot: a crash loop hides the
// reason and fails the platform health check with no way to read it from outside.
// So the first attempt records the failure, the server starts anyway, and a retry
// loop keeps trying until it succeeds.
const status = { backend: 'postgres', connected: false, error: null, since: new Date().toISOString() };

async function migrateAndSeed() {
  await schemaReady;
  const seed = require('./seed');
  await seed({ db, getSetting, setSetting });
}

const ready = (async () => {
  try {
    await migrateAndSeed();
    status.connected = true;
    status.error = null;
  } catch (err) {
    status.connected = false;
    status.error = String((err && err.message) || err).slice(0, 200);
    console.error('database not reachable yet:', status.error);
    const timer = setInterval(async () => {
      try {
        await migrateAndSeed();
        status.connected = true;
        status.error = null;
        clearInterval(timer);
        console.log('database connected, schema ready');
      } catch (e) {
        status.error = String((e && e.message) || e).slice(0, 200);
      }
    }, 15000);
    if (timer.unref) timer.unref();
  }
})();

function dbStatus() {
  return { backend: status.backend, connected: status.connected, error: status.error };
}

async function getSetting(key, fallback = null) {
  const row = await prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

async function setSetting(key, value) {
  await prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}

module.exports = { db, getSetting, setSetting, DATA_DIR, ready, translate, dbStatus };
