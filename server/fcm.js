// Firebase Cloud Messaging, HTTP v1.
//
// The service account is a server secret: it comes from the FCM_SERVICE_ACCOUNT
// environment variable, or from the settings table when the host has no env editor.
// It is never written to the repo, the app assets or any page.
const crypto = require('crypto');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

let cache = { key: null, token: null, exp: 0 };

function readAccount() {
  const raw = process.env.FCM_SERVICE_ACCOUNT || '';
  if (!raw.trim()) return null;
  try {
    const acc = JSON.parse(raw);
    return acc && acc.private_key && acc.client_email ? acc : null;
  } catch { return null; }
}

function b64url(input) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function accessToken(account) {
  const key = account.client_email + '|' + account.private_key_id;
  const now = Math.floor(Date.now() / 1000);
  if (cache.key === key && cache.token && cache.exp > now + 60) return cache.token;

  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: account.private_key_id }));
  const claims = b64url(JSON.stringify({
    iss: account.client_email,
    scope: SCOPE,
    aud: account.token_uri || TOKEN_URL,
    iat: now,
    exp: now + 3600
  }));
  const signature = crypto.createSign('RSA-SHA256').update(`${header}.${claims}`).sign(account.private_key, 'base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const assertion = `${header}.${claims}.${signature}`;

  const res = await fetch(account.token_uri || TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString()
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(`fcm auth failed: ${res.status} ${JSON.stringify(data).slice(0, 200)}`);
  cache = { key, token: data.access_token, exp: now + (Number(data.expires_in) || 3600) };
  return cache.token;
}

/**
 * Sends one message. Returns { ok } or { ok:false, gone:true } when FCM says the
 * token is no longer registered, which means the row should go.
 */
async function send(account, { token, title, body, data }) {
  const auth = await accessToken(account);
  const url = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`;
  const payload = {
    message: {
      token,
      notification: { title, body },
      data: Object.fromEntries(Object.entries(data || {}).map(([k, v]) => [k, String(v)])),
      android: {
        priority: 'high',
        notification: { channel_id: 'jakhnoon_alerts', sound: 'default', default_vibrate_timings: true }
      }
    }
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const text = await res.text();
  if (res.ok) return { ok: true, id: (JSON.parse(text || '{}').name || '') };
  const gone = /UNREGISTERED|INVALID_ARGUMENT|NOT_FOUND|registration-token-not-registered/i.test(text);
  return { ok: false, gone, status: res.status, error: text.slice(0, 300) };
}

module.exports = { readAccount, send };
