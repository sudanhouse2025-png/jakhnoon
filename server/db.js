// Picks the data backend. Postgres (Supabase) when DATABASE_URL is set, or when
// DB_BACKEND=pg, which runs an in-process Postgres for local testing. Otherwise
// the original SQLite file, which is what the local UI run uses.
const usePg = !!process.env.DATABASE_URL || process.env.DB_BACKEND === 'pg';
const backend = usePg ? require('./db.pg') : require('./db.sqlite');

module.exports = {
  db: backend.db,
  getSetting: backend.getSetting,
  setSetting: backend.setSetting,
  DATA_DIR: backend.DATA_DIR,
  ready: backend.ready,
  backend: usePg ? 'postgres' : 'sqlite'
};
