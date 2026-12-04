// Picks the data backend. Postgres (Supabase) when DATABASE_URL is set, or when
// DB_BACKEND=pg, which runs an in-process Postgres for local testing. Otherwise
// the original SQLite file, which is what the local UI run uses.
// hosts label the same value differently: Render calls it DATABASE_URL, EthioDeploy's
// field pre-fills DATABASE_URI. Accept both.
if (!process.env.DATABASE_URL && process.env.DATABASE_URI) process.env.DATABASE_URL = process.env.DATABASE_URI;

const usePg = !!process.env.DATABASE_URL || process.env.DB_BACKEND === 'pg';
const backend = usePg ? require('./db.pg') : require('./db.sqlite');

module.exports = {
  db: backend.db,
  getSetting: backend.getSetting,
  setSetting: backend.setSetting,
  DATA_DIR: backend.DATA_DIR,
  ready: backend.ready,
  dbStatus: backend.dbStatus,
  backend: usePg ? 'postgres' : 'sqlite'
};
