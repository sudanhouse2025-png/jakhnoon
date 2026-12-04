const params = new URLSearchParams(location.search);
const agreementId = Number(params.get('agreement'));
const $ = (id) => document.getElementById(id);

const state = { ws: null, pcs: new Map(), localStream: null, remaining: null, ended: false, role: params.get('role') || 'customer' };

function tokens() {
  const role = params.get('role');
  const order = role === 'admin' ? ['admin'] : role === 'broadcaster' ? ['broadcaster', 'customer'] : ['customer', 'broadcaster'];
  return order.map((r) => localStorage.getItem(`jk_token_${r}`)).filter(Boolean);
}

function overlay(title, text) {
  $('overlay').style.display = 'grid';
  $('ov-title').textContent = title;
  $('ov-text').textContent = text || '';
}
const hideOverlay = () => { $('overlay').style.display = 'none'; };
const setStatus = (text) => { $('status').textContent = text; };

function paintTimer() {
  if (state.remaining == null) { $('timer').textContent = '--:--'; return; }
  const total = Math.max(0, state.remaining);
  $('timer').textContent = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function addRemoteTile(stream, key) {
  const stage = document.querySelector('.stage');
  let video = document.querySelector(`video[data-peer="${key}"]`);
  if (!video) {
    video = document.createElement('video');
    video.dataset.peer = key;
    video.autoplay = true;
    video.playsInline = true;
    if (key === 'broadcaster' || key.startsWith('admin:')) { video.className = 'remote-main'; }
    else { video.className = 'remote-side'; }
    stage.insertBefore(video, stage.querySelector('.controls'));
  }
  video.srcObject = stream;
}

async function start() {
  if (!agreementId) return overlay('ما في طلب', 'افتح المكالمة من داخل المحادثة.');
  let callInfo = null;
  let lastError = null;
  for (const tk of tokens()) {
    try {
      const res = await fetch(`${API_BASE}/api/agreements/${agreementId}/call-token`, { headers: { authorization: `Bearer ${tk}` } });
      const data = await res.json();
      if (res.ok) { callInfo = data; break; }
      lastError = data;
    } catch { lastError = { message: 'مشكلة في الاتصال' }; }
  }
  if (!callInfo) return overlay('المكالمة مش متاحة', (lastError && lastError.message) || 'اتأكد من حالة الطلب.');
  state.role = callInfo.role;
  state.remaining = callInfo.agreement.remainingSeconds;
  paintTimer();

  const isAdmin = state.role === 'admin';
  if (isAdmin) {
    document.body.classList.add('observer');
    document.querySelector('.controls').style.display = 'none';
  }

  // the observer never publishes camera or mic
  if (!isAdmin) {
    try {
      state.localStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: true });
      $('local').srcObject = state.localStream;
    } catch {
      overlay('محتاجين إذن الكاميرا والمايك', 'افتح الإعدادات واسمح للتطبيق.');
      return;
    }
  }

  const base = API_BASE || `${location.protocol}//${location.host}`;
  const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws-call?token=${encodeURIComponent(callInfo.token)}`);
  state.ws = ws;
  ws.onopen = () => setStatus(isAdmin ? 'متابعة' : 'مستني الطرف التاني');
  ws.onclose = (e) => {
    if (state.ended) return;
    if (e.code === 4004) overlay('دقايق المكالمة خلصت', 'المكالمة اتقفلت.');
    else if (e.code === 4003) overlay('المكالمة مش متاحة', 'الإدارة لسه ما شغّلتها.');
    else overlay('المكالمة اتقطعت', 'الدقايق المتبقية محفوظة، تقدر ترجع تاني.');
  };
  ws.onmessage = async (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === 'peers') {
      if (typeof msg.remainingSeconds === 'number') { state.remaining = msg.remainingSeconds; paintTimer(); }
      if (msg.peers.length) { hideOverlay(); setStatus('متصل'); }
      // the newcomer calls everyone already in the room
      for (const peer of msg.peers) await connectTo(peer.key, true);
    }
    if (msg.type === 'peer-joined') {
      hideOverlay(); setStatus('متصل');
    }
    if (msg.type === 'offer') {
      const pc = await ensurePc(msg.from, false);
      await pc.setRemoteDescription(msg.sdp);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      ws.send(JSON.stringify({ type: 'answer', sdp: answer, to: msg.from }));
    }
    if (msg.type === 'answer') {
      const pc = state.pcs.get(msg.from);
      if (pc) await pc.setRemoteDescription(msg.sdp);
    }
    if (msg.type === 'ice' && msg.candidate) {
      const pc = state.pcs.get(msg.from);
      if (pc) { try { await pc.addIceCandidate(msg.candidate); } catch {} }
    }
    if (msg.type === 'tick') { state.remaining = msg.remainingSeconds; paintTimer(); }
    if (msg.type === 'expired') { state.ended = true; overlay('انتهت الدقايق', 'المكالمة اتقفلت لأن الدقايق خلصت.'); }
    if (msg.type === 'closed') { state.ended = true; overlay('المكالمة اتقفلت', 'الطرف التاني قفل المكالمة نهائياً.'); }
    if (msg.type === 'peer-left') {
      const video = document.querySelector(`video[data-peer="${msg.key}"]`);
      if (video) video.remove();
      const pc = state.pcs.get(msg.key);
      if (pc) { try { pc.close(); } catch {} state.pcs.delete(msg.key); }
      if (!state.pcs.size && !isAdmin) { state.ended = true; overlay('الطرف التاني خرج', 'الدقايق المتبقية محفوظة.'); }
    }
  };
}

function ensurePc(key, initiator) {
  if (state.pcs.has(key)) return state.pcs.get(key);
  const pc = new RTCPeerConnection({ iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] });
  state.pcs.set(key, pc);
  if (state.localStream) state.localStream.getTracks().forEach((t) => pc.addTrack(t, state.localStream));
  pc.onicecandidate = (e) => { if (e.candidate) state.ws.send(JSON.stringify({ type: 'ice', candidate: e.candidate, to: key })); };
  pc.ontrack = (e) => addRemoteTile(e.streams[0], key);
  return pc;
}

async function connectTo(key, initiator) {
  const pc = ensurePc(key, initiator);
  if (!initiator) return pc;
  const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
  await pc.setLocalDescription(offer);
  state.ws.send(JSON.stringify({ type: 'offer', sdp: offer, to: key }));
  return pc;
}

// End pauses the call. The minutes he paid are not lost: the clock stops, and he can
// pick the call up again from the chat until the paid minutes run out.
$('end').onclick = () => {
  const btn = $('end');
  if (!btn.dataset.armed) {
    btn.dataset.armed = '1';
    btn.textContent = '⏸؟';
    overlay('توقف المكالمة؟', 'الدقايق اللي دفعتها بتفضل محفوظة، وتقدر تكمل من المحادثة. المكالمة بتقفل بس لما الدقايق تخلص.');
    setTimeout(() => { btn.dataset.armed = ''; btn.textContent = '⏸'; }, 4000);
    return;
  }
  state.ended = true;
  try { state.ws && state.ws.send(JSON.stringify({ type: 'bye' })); } catch {}
  for (const pc of state.pcs.values()) { try { pc.close(); } catch {} }
  try { state.localStream && state.localStream.getTracks().forEach((t) => t.stop()); } catch {}
  overlay('المكالمة وقفت مؤقتاً', 'الدقايق الباقية محفوظة. ترجع تكمل من المحادثة في أي وقت قبل ما تخلص.');
  // the deliberate hard end lives here, after the pause, with the warning on the button
  const hard = $('hard-end');
  if (hard && state.role !== 'admin') {
    hard.style.display = 'inline-flex';
    hard.onclick = () => {
      if (!confirm('إغلاق المكالمة نهائياً؟ الدقايق الباقية مش هتترجع.')) return;
      try { state.ws && state.ws.send(JSON.stringify({ type: 'close' })); } catch {}
      overlay('المكالمة اتقفلت', 'الدقايق الباقية انتهت مع الإغلاق.');
      setTimeout(() => history.length > 1 ? history.back() : location.href = '/', 1600);
    };
  } else {
    setTimeout(() => history.length > 1 ? history.back() : location.href = '/', 1600);
  }
};

let muted = false;
$('mute').onclick = () => {
  if (!state.localStream) return;
  muted = !muted;
  state.localStream.getAudioTracks().forEach((t) => t.enabled = !muted);
  $('mute').classList.toggle('off', muted);
};
let camOff = false;
$('cam').onclick = () => {
  if (!state.localStream) return;
  camOff = !camOff;
  state.localStream.getVideoTracks().forEach((t) => t.enabled = !camOff);
  $('cam').classList.toggle('off', camOff);
};

// ---- anti-recording helpers (best effort in a browser; the Android shell adds FLAG_SECURE) ----
function veil(on) {
  document.body.classList.toggle('veiled', on);
  for (const v of [$('remote'), $('local')]) {
    if (!v) continue;
    if (on) v.pause(); else v.play().catch(() => {});
  }
}
document.addEventListener('visibilitychange', () => veil(document.hidden));
window.addEventListener('blur', () => veil(true));
window.addEventListener('focus', () => veil(false));
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('keyup', (e) => {
  const k = (e.key || '').toLowerCase();
  if (k === 'printscreen' || (e.metaKey && e.shiftKey) || (e.ctrlKey && e.shiftKey && ['s', '4', '3'].includes(k))) {
    try { navigator.clipboard.writeText(''); } catch {}
    veil(true);
    setTimeout(() => veil(false), 1200);
  }
});

start();
