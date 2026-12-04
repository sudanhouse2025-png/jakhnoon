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
      authorization: `Bearer ${KEY}`,
      apikey: KEY,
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
  const res = await fetch(objectUrl(key), {
    headers: { authorization: `Bearer ${KEY}`, apikey: KEY }
  });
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
    await fetch(objectUrl(key), { method: 'DELETE', headers: { authorization: `Bearer ${KEY}`, apikey: KEY } });
  } catch {}
}

module.exports = { put, get, remove, remote, BUCKET };
