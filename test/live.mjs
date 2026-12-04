// Read-only checks against the deployed app. Usage: node test/live.mjs https://host
const base = (process.argv[2] || '').replace(/\/+$/, '');
if (!base) { console.log('usage: node test/live.mjs https://host'); process.exit(2); }
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n, x ?? ''); } };
async function get(path, opts = {}) {
  const res = await fetch(base + path, { ...opts, redirect: 'manual' });
  const text = await res.text();
  return { status: res.status, text };
}

const health = await get('/api/health');
let healthBody = {};
try { healthBody = JSON.parse(health.text); } catch {}
ok('health answers 200', health.status === 200, health.status);
ok('health reports ok', healthBody.ok === true, health.text.slice(0, 160));
ok('database is connected', healthBody.connected === true, healthBody.error || 'connected=false');

const home = await get('/');
ok('customer shell loads', home.status === 200 && /جخنون/.test(home.text));
const appJs = await get('/app.js');
ok('customer app script loads', appJs.status === 200 && appJs.text.length > 2000, appJs.status + ' len=' + appJs.text.length);
const apiJs = await get('/shared/api.js');
ok('shared client loads', apiJs.status === 200 && apiJs.text.length > 200);
const admin = await get('/admin/');
ok('admin panel loads on the same port', admin.status === 200 && /<html/i.test(admin.text));
const adminJs = await get('/admin/app.js');
ok('admin script loads', adminJs.status === 200 && adminJs.text.length > 1000, adminJs.status + ' len=' + adminJs.text.length);

const wrongLogin = await get('/api/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'definitely-not-a-user', password: 'wrong-password-here' })
});
ok('a wrong login answers 401 (database reachable, not a 500)', wrongLogin.status === 401, wrongLogin.status + ' ' + wrongLogin.text.slice(0, 160));

const guarded = await get('/api/broadcasters');
ok('private route refuses without a token', guarded.status === 401, guarded.status);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
