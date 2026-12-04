// Small API client shared by the three surfaces.
// API base: empty on the web (same origin). The Android shell sets window.__JK_API.
const API_BASE = (typeof window !== 'undefined' && window.__JK_API) ? window.__JK_API.replace(/\/$/, '') : '';
// the app icon ships inside the Android bundle, so the path is relative there
const LOGO_SRC = (typeof window !== 'undefined' && window.__JK_API) ? 'shared/logo-192.png' : '/shared/logo-192.png';

// A stable id for this install/device. The Android shell exposes the real
// ANDROID_ID through JKNative; the web falls back to a stored random id.
function deviceId() {
  try {
    if (typeof window !== 'undefined' && window.JKNative && window.JKNative.getDeviceId) {
      const native = window.JKNative.getDeviceId();
      if (native) return String(native);
    }
    if (typeof window !== 'undefined' && window.__JK_DEVICE) return String(window.__JK_DEVICE);
  } catch {}
  try {
    let id = localStorage.getItem('jk_device_id');
    if (!id) {
      id = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `d${Date.now()}${Math.random().toString(16).slice(2)}`;
      localStorage.setItem('jk_device_id', id);
    }
    return id;
  } catch { return ''; }
}

function makeApi(role) {
  const TOKEN_KEY = `jk_token_${role}`;
  const USER_KEY = `jk_user_${role}`;

  function token() { return localStorage.getItem(TOKEN_KEY) || ''; }
  function user() { try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch { return null; } }
  function setSession(t, u) { localStorage.setItem(TOKEN_KEY, t); localStorage.setItem(USER_KEY, JSON.stringify(u)); }
  function clear() { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); }

  async function req(path, options = {}) {
    const headers = { 'content-type': 'application/json' };
    const device = deviceId();
    if (device) headers['x-device-id'] = device;
    if (token()) headers.authorization = `Bearer ${token()}`;
    const res = await fetch(API_BASE + path, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok && !data.blocked) {
      const err = new Error(data.message || data.error || 'حصلت مشكلة');
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function connectWs(onMessage) {
    const base = API_BASE || `${location.protocol}//${location.host}`;
    const wsUrl = base.replace(/^http/, 'ws');
    const ws = new WebSocket(`${wsUrl}/ws?token=${encodeURIComponent(token())}`);
    ws.onmessage = (event) => {
      try { onMessage(JSON.parse(event.data)); } catch {}
    };
    return ws;
  }

  return { req, token, user, setSession, clear, connectWs };
}

function timeLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
}

function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function money(amount, currency) {
  const n = Number(amount || 0);
  const label = currency === 'SDG' ? 'ج.س' : currency === 'EGP' ? 'ج.م' : currency === 'USD' ? '$' : '';
  const decimals = currency === 'USD' ? 2 : 0;
  const text = n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return `${text} ${label}`.trim();
}

function waLink(phone, text) {
  const digits = String(phone || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  const withCountry = digits.startsWith('0') ? `249${digits.slice(1)}` : digits;
  return `https://wa.me/${withCountry}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

const SOCIAL_ICONS = {
  facebook: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 12a10 10 0 1 0-11.6 9.9v-7H7.9V12h2.5V9.8c0-2.5 1.5-3.9 3.8-3.9 1.1 0 2.2.2 2.2.2v2.4h-1.2c-1.2 0-1.6.8-1.6 1.6V12h2.7l-.4 2.9h-2.3v7A10 10 0 0 0 22 12z"/></svg>',
  tiktok: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.6 5.8a5 5 0 0 1-1.1-3.3h-3v12.4a2.7 2.7 0 1 1-1.9-2.6V9.2a5.7 5.7 0 1 0 4.9 5.6V9.1a8 8 0 0 0 4 1.1V7.2a4.9 4.9 0 0 1-2.9-1.4z"/></svg>',
  facebook_group: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 13a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm8 0a3 3 0 1 0-3-3 3 3 0 0 0 3 3zM9 15c-2.7 0-5 1.3-5 3v1h10v-1c0-1.7-2.3-3-5-3zm8 0c-.3 0-.7 0-1 .1.6.6 1 1.4 1 2.4V19h5v-1c0-1.7-2.2-3-5-3z"/></svg>',
  whatsapp: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15L2 22l5.2-1.4A10 10 0 1 0 12 2zm0 2a8 8 0 1 1-4.1 14.8l-.3-.2-3 .8.8-2.9-.2-.3A8 8 0 0 1 12 4zm-2.3 4.2c-.2 0-.5 0-.7.3-.3.3-.9.9-.9 2.1s.9 2.5 1 2.6c.1.2 1.7 2.8 4.2 3.8 2 .8 2.4.7 2.9.6.4 0 1.4-.6 1.6-1.1.2-.6.2-1 .1-1.1l-1.6-.8c-.2-.1-.4-.1-.6.1l-.7.9c-.1.2-.3.2-.5.1-.2-.1-1-.4-1.9-1.2-.7-.6-1.2-1.4-1.3-1.6-.1-.2 0-.3.1-.4l.5-.6c.1-.2.1-.3 0-.5l-.7-1.7c-.1-.3-.3-.3-.5-.3z"/></svg>',
  instagram: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c2.7 0 3 0 4.1.1 1.1 0 1.8.2 2.4.5.6.2 1.1.6 1.6 1s.8 1 1 1.6c.2.6.4 1.3.5 2.4C21.7 8.7 21.7 9 21.7 12s0 3.3-.1 4.4c0 1.1-.2 1.8-.5 2.4-.2.6-.6 1.1-1 1.6s-1 .8-1.6 1c-.6.2-1.3.4-2.4.5-1.1.1-1.4.1-4.1.1s-3 0-4.1-.1c-1.1 0-1.8-.2-2.4-.5-.6-.2-1.1-.6-1.6-1s-.8-1-1-1.6c-.2-.6-.4-1.3-.5-2.4C2.3 15.3 2.3 15 2.3 12s0-3.3.1-4.4c0-1.1.2-1.8.5-2.4.2-.6.6-1.1 1-1.6s1-.8 1.6-1c.6-.2 1.3-.4 2.4-.5C9 2 9.3 2 12 2zm0 1.8c-2.6 0-2.9 0-4 .1-.9 0-1.4.2-1.7.3-.4.2-.7.4-1 .7-.3.3-.5.6-.7 1-.1.3-.3.8-.3 1.7-.1 1.1-.1 1.4-.1 4s0 2.9.1 4c0 .9.2 1.4.3 1.7.2.4.4.7.7 1 .3.3.6.5 1 .7.3.1.8.3 1.7.3 1.1.1 1.4.1 4 .1s2.9 0 4-.1c.9 0 1.4-.2 1.7-.3.4-.2.7-.4 1-.7.3-.3.5-.6.7-1 .1-.3.3-.8.3-1.7.1-1.1.1-1.4.1-4s0-2.9-.1-4c0-.9-.2-1.4-.3-1.7-.2-.4-.4-.7-.7-1-.3-.3-.6-.5-1-.7-.3-.1-.8-.3-1.7-.3-1.1-.1-1.4-.1-4-.1zm0 3.1a5.1 5.1 0 1 1 0 10.2 5.1 5.1 0 0 1 0-10.2zm0 1.8a3.3 3.3 0 1 0 0 6.6 3.3 3.3 0 0 0 0-6.6zm5.3-3.1a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4z"/></svg>',
  youtube: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.6 7.2a2.5 2.5 0 0 0-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4A2.5 2.5 0 0 0 2.4 7.2 26 26 0 0 0 2 12a26 26 0 0 0 .4 4.8 2.5 2.5 0 0 0 1.8 1.8C5.8 19 12 19 12 19s6.2 0 7.8-.4a2.5 2.5 0 0 0 1.8-1.8A26 26 0 0 0 22 12a26 26 0 0 0-.4-4.8zM10 15V9l5.2 3z"/></svg>'
};

function socialLinks(social) {
  const items = [['whatsapp', 'واتساب'], ['facebook', 'فيسبوك'], ['tiktok', 'تيك توك'], ['youtube', 'يوتيوب'], ['instagram', 'إنستقرام'], ['facebook_group', 'قروب فيسبوك']]
    .filter(([key]) => social && social[key]);
  if (!items.length) return '';
  return `<div class="social">${items.map(([key, label]) =>
    `<a class="social-btn ${key}" href="${escapeHtml(social[key])}" target="_blank" rel="noopener" title="${label}" aria-label="${label}">${SOCIAL_ICONS[key]}</a>`).join('')}</div>`;
}
