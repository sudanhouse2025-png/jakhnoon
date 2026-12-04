// File storage for voice clips and receipt images.
// With SUPABASE_URL + SUPABASE_SERVICE_KEY set, files live in a Supabase Storage
// bucket, so they survive a host that wipes its disk on every restart (Render free).
// Without them, they sit in DATA_DIR like before, which is what local runs use.
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const URL_BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SERVICE_KEY || '';
const BUCKET = process.env.SUPABASE_BUCKET || 'jakhnoon-files';
const remote = !!(URL_BASE && KEY);

// Supabase rejects a secret key (sb_secret_...) that arrives with a browser User-Agent,
// and Node's default one is not guaranteed to be stable, so name ourselves explicitly.
const UA = 'jakhnoon-server/1.0';
const authHeaders = () => ({ authorization: `Bearer ${KEY}`, apikey: KEY, 'user-agent': UA });

const LOCAL_ROOT = {
  voice: path.join(DATA_DIR, 'voice'),
  receipts: path.join(DATA_DIR, 'receipts')
};

function localPath(key) {
  const [dir, ...rest] = key.split('/');
  const root = LOCAL_ROOT[dir];
  if (!root) throw new Error(`unknown storage folder: ${dir}`);
  return path.join(root, path.basename(rest.join('/')));
}

function objectUrl(key) {
  return `${URL_BASE}/storage/v1/object/${BUCKET}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

async function put(key, buffer, mime) {
  if (!remote) {
    fs.mkdirSync(path.dirname(localPath(key)), { recursive: true });
    fs.writeFileSync(localPath(key), buffer);
    return key;
  }
  const res = await fetch(objectUrl(key), {
    method: 'POST',
    headers: {
      ...authHeaders(),
      'content-type': mime || 'application/octet-stream',
      'x-upsert': 'true',
      'cache-control': 'max-age=3600'
    },
    body: buffer
  });
  if (!res.ok) throw new Error(`storage put failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  return key;
}

async function get(key) {
  if (!remote) {
    const file = localPath(key);
    if (!fs.existsSync(file)) return null;
    return fs.readFileSync(file);
  }
  const res = await fetch(objectUrl(key), { headers: authHeaders() });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`storage get failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

async function remove(key) {
  if (!remote) {
    try { fs.unlinkSync(localPath(key)); } catch {}
    return;
  }
  try {
    await fetch(objectUrl(key), { method: 'DELETE', headers: authHeaders() });
  } catch {}
}

// The bucket is created on first boot if it is missing, so nobody has to click it
// into existence in the dashboard. Private: files are only reachable through the
// server, which checks who is asking.
async function ensureBucket() {
  if (!remote) return { created: false, remote: false };
  const url = `${URL_BASE}/storage/v1/bucket/${encodeURIComponent(BUCKET)}`;
  const headers = authHeaders();
  const head = await fetch(url, { headers });
  if (head.ok) return { created: false, remote: true };
  if (head.status !== 404 && head.status !== 400) {
    return { created: false, remote: true, error: `bucket check failed (${head.status})` };
  }
  const res = await fetch(`${URL_BASE}/storage/v1/bucket`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      id: BUCKET,
      name: BUCKET,
      public: false,
      file_size_limit: 8 * 1024 * 1024,
      allowed_mime_types: ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/wav', 'image/jpeg', 'image/png', 'image/webp']
    })
  });
  if (!res.ok && res.status !== 409) {
    return { created: false, remote: true, error: `bucket create failed (${res.status}): ${(await res.text()).slice(0, 200)}` };
  }
  return { created: res.ok, remote: true };
}

// Files left behind by rows that are already gone: list what is older than the
// retention period and delete it, so the bucket cannot grow forever. Receipts are
// kept on purpose, they are the payment record.
async function sweep(prefix, days) {
  const cutoff = Date.now() - Math.max(1, Number(days) || 7) * 86400000;
  const removed = [];
  if (!remote) {
    const dir = LOCAL_ROOT[prefix];
    if (!dir || !fs.existsSync(dir)) return 0;
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      try {
        if (fs.statSync(file).mtimeMs < cutoff) { fs.unlinkSync(file); removed.push(`${prefix}/${name}`); }
      } catch {}
    }
    return removed.length;
  }
  const listUrl = `${URL_BASE}/storage/v1/object/list/${encodeURIComponent(BUCKET)}`;
  const res = await fetch(listUrl, {
    method: 'POST',
    headers: { ...authHeaders(), 'content-type': 'application/json' },
    body: JSON.stringify({ prefix, limit: 1000, offset: 0, sortBy: { column: 'created_at', order: 'asc' } })
  });
  if (!res.ok) return 0;
  const items = await res.json().catch(() => []);
  for (const item of Array.isArray(items) ? items : []) {
    const when = Date.parse(item.created_at || item.updated_at || 0);
    if (when && when < cutoff) {
      await remove(`${prefix}/${item.name}`);
      removed.push(`${prefix}/${item.name}`);
    }
  }
  return removed.length;
}

// How much the stored files take, for the panel readout.
async function totalBytes() {
  let total = 0;
  for (const prefix of ['voice', 'receipts']) {
    if (!remote) {
      const dir = LOCAL_ROOT[prefix];
      if (!dir || !fs.existsSync(dir)) continue;
      for (const name of fs.readdirSync(dir)) {
        try { total += fs.statSync(path.join(dir, name)).size; } catch {}
      }
      continue;
    }
    const res = await fetch(`${URL_BASE}/storage/v1/object/list/${encodeURIComponent(BUCKET)}`, {
      method: 'POST',
      headers: { ...authHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({ prefix, limit: 1000, offset: 0 })
    });
    if (!res.ok) continue;
    const items = await res.json().catch(() => []);
    for (const item of Array.isArray(items) ? items : []) {
      total += Number((item.metadata && item.metadata.size) || item.size || 0);
    }
  }
  return total;
}

module.exports = { put, get, remove, ensureBucket, sweep, totalBytes, remote, BUCKET };
