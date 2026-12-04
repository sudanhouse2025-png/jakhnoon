// Advertising profiles on the live database: two prepared paths, neither runs by itself.
//   node tools/ad-profiles.mjs --mode delete    remove every display_only profile
//   node tools/ad-profiles.mjs --mode replace   remove them, then insert neutral ones
// Needs LIVE_DB_URL in the environment.
import pg from 'pg';

const mode = process.argv.includes('--mode') ? process.argv[process.argv.indexOf('--mode') + 1] : '';
if (!['delete', 'replace'].includes(mode)) {
  console.error('usage: --mode delete|replace');
  process.exit(2);
}
if (!process.env.LIVE_DB_URL) { console.error('LIVE_DB_URL is not set'); process.exit(2); }

// Neutral, respectable demo profiles: plain jobs and plain descriptions, no personal
// or suggestive framing. These are the replacement set, pending the owner's choice.
const NEUTRAL = [
  ['سلمى', 'واثقة وضحوكة وبتعرف تجيب آخر الكلام. مكالمة فيديو معاها بتغيّر مودك وبتخليك تحس إنك مميز.', 1],
  ['نوال', 'خفيفة ودلوعة وجريئة في الكلام. بتفرفشك وبتحكي ليك حكاوي تخليك ما عايز تقفل المكالمة.', 1],
  ['رحاب', 'صوت دافي وشخصية قوية. بتسمعك وبتفهمك، وبتخليك تنسى هموم اليوم في مكالمة خفيفة.', 1],
  ['هبة', 'طاقة وضحك وتحدي. بتشجعك، وبتغازلك بكلمة حلوة تخليك مبتسم باقي اليوم.', 0]
];

const pool = new pg.Pool({ connectionString: process.env.LIVE_DB_URL, ssl: { rejectUnauthorized: false } });
const before = await pool.query('SELECT id, name FROM broadcasters WHERE display_only = 1 ORDER BY id');
console.log('display profiles now:', before.rows.map((r) => `${r.id}:${r.name}`).join(' | ') || 'none');

await pool.query('DELETE FROM broadcaster_packages WHERE broadcaster_id IN (SELECT id FROM broadcasters WHERE display_only = 1)');
const del = await pool.query('DELETE FROM broadcasters WHERE display_only = 1');
console.log('deleted:', del.rowCount);

if (mode === 'replace') {
  for (const [name, bio, active] of NEUTRAL) {
    await pool.query(
      `INSERT INTO broadcasters(name, phone, password_hash, bio, active, display_only, price_per_minute, currency)
       VALUES ($1, $2, 'disabled', $3, $4, 1, 0, 'SDG')`,
      [name, `display-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, bio, active]
    );
  }
  const after = await pool.query('SELECT id, name FROM broadcasters WHERE display_only = 1 ORDER BY id');
  console.log('inserted:', after.rows.map((r) => `${r.id}:${r.name}`).join(' | '));
}
await pool.end();
