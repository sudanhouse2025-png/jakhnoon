// Checks the Supabase Storage path against a stub that speaks the same endpoints,
// so bucket creation and file round-trips are proven without the real project.
import http from 'http';

const seen = [];
const buckets = new Set();
const objects = new Map();
const calls = [];

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const url = new URL(req.url, 'http://x');
    calls.push(`${req.method} ${url.pathname}`);
    seen.push({ ua: req.headers['user-agent'] || '', auth: req.headers.authorization || '' });
    if (req.method === 'GET' && url.pathname.startsWith('/storage/v1/bucket/')) {
      const name = decodeURIComponent(url.pathname.split('/').pop());
      if (!buckets.has(name)) { res.writeHead(404); res.end('{"error":"not found"}'); return; }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"id":"' + name + '"}'); return;
    }
    if (req.method === 'POST' && url.pathname === '/storage/v1/bucket') {
      const spec = JSON.parse(body.toString());
      buckets.add(spec.name);
      res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"name":"' + spec.name + '"}'); return;
    }
    if (url.pathname.startsWith('/storage/v1/object/')) {
      const key = decodeURIComponent(url.pathname.replace('/storage/v1/object/', ''));
      if (req.method === 'POST' || req.method === 'PUT') { objects.set(key, body); res.writeHead(200); res.end('{"ok":true}'); return; }
      if (req.method === 'GET') {
        if (!objects.has(key)) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'content-type': 'audio/webm' }); res.end(objects.get(key)); return;
      }
      if (req.method === 'DELETE') { objects.delete(key); res.writeHead(200); res.end('{}'); return; }
    }
    res.writeHead(400); res.end('{}');
  });
});

await new Promise((r) => server.listen(0, r));
const port = server.address().port;
process.env.SUPABASE_URL = `http://127.0.0.1:${port}`;
process.env.SUPABASE_SERVICE_KEY = 'test-service-key';
process.env.SUPABASE_BUCKET = 'jakhnoon-files';
process.env.DATA_DIR = '/tmp/storage-test';

const storage = await import('../server/storage.js?v=' + Date.now());

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name, extra ?? ''); } };

ok('remote mode is on with a key present', storage.remote === true);

const first = await storage.ensureBucket();
ok('bucket is created when missing', first.created === true, first);
ok('creation went through the storage API', calls.includes('POST /storage/v1/bucket'), calls);

const second = await storage.ensureBucket();
ok('second boot does not create it again', second.created === false && !second.error, second);

const audio = Buffer.from('fake-webm-bytes');
await storage.put('voice/clip.webm', audio, 'audio/webm');
ok('upload landed in the bucket', objects.get('jakhnoon-files/voice/clip.webm')?.equals(audio) === true);

const back = await storage.get('voice/clip.webm');
ok('download returns the same bytes', back && back.equals(audio));

await storage.remove('voice/clip.webm');
ok('delete removes the object', !objects.has('jakhnoon-files/voice/clip.webm'));
ok('missing object reads as null', (await storage.get('voice/gone.webm')) === null);

ok('every call names a non-browser user agent', seen.every((x) => x.ua.startsWith('jakhnoon-server')), seen.map((x) => x.ua));
ok('every call carries the secret as a bearer token', seen.every((x) => x.auth === 'Bearer test-service-key'), seen.map((x) => x.auth));

console.log(`\n${pass} passed, ${fail} failed`);
server.close();
process.exit(fail ? 1 : 0);
