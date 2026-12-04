const api = makeApi('broadcaster');
const root = document.getElementById('root');
const state = { user: api.user(), conversations: [], conv: null, messages: [], ws: null, agreement: null };

const qs = (s) => root.querySelector(s);
const qsa = (s) => Array.from(root.querySelectorAll(s));
const mount = (html) => { root.innerHTML = html; };

// Push: the shell hands over the phone's Firebase token. We post it against this
// broadcaster account so the server can wake the phone when a customer writes.
function sendPushToken(token) {
  if (!token) return;
  api.req('/api/push/token', { method: 'POST', body: { token } }).catch(() => {});
}

function wirePush() {
  window.JK_onFcmToken = sendPushToken;
  window.JK_openRoom = () => { if (api.token()) { renderInbox(); } };
  try {
    if (window.JKNative && window.JKNative.getFcmToken) sendPushToken(window.JKNative.getFcmToken());
  } catch {}
}

async function boot() {
  // the app hands the room its session after the single login screen
  try {
    const handed = new URLSearchParams(location.search).get('token');
    if (handed) {
      api.setSession(handed, null);
      history.replaceState({}, '', location.pathname);
    }
  } catch {}
  if (!api.token()) return renderAuth();
  try {
    const me = await api.req('/api/auth/me');
    state.user = me.user;
    wirePush();
    renderInbox();
  } catch { api.clear(); renderAuth(); }
}

function renderAuth() {
  mount(`
    <div class="topbar"><div class="brand"><img class="mark-img" src="/shared/logo-192.png" alt="جخنون"><div>جخنون<small>غرفة المبث</small></div></div></div>
    <div class="content">
      <div class="card">
        <h3 style="margin-bottom:12px">دخول المبثين</h3>
        <div class="field"><label>رقم التلفون</label><input class="input" id="phone" inputmode="tel" placeholder="09xxxxxxxx"></div>
        <div class="field"><label>كلمة السر</label><input class="input" id="password" type="password"></div>
        <div id="err"></div>
        <button class="btn block" id="go">دخول</button>
        <p class="muted tiny" style="margin-top:12px">الحساب بيتعمل من الإدارة.</p>
        <a class="btn block line" id="apply" style="margin-top:10px">عايزة تسجلي كمبثة؟</a>
        <div id="apply-box" class="hidden" style="margin-top:12px">
          <div class="notice" style="margin-bottom:10px">الحساب بيتفتح بعد مراجعة الإدارة. ابعتي طلبك، أو كلمي الإدارة على واتساب.</div>
          <a class="btn block wa hidden" id="wa-admin" href="#" target="_blank" rel="noopener">تواصل مع الإدارة على واتساب</a>
          <div class="field" style="margin-top:10px"><label>الاسم</label><input class="input" id="ap-name" placeholder="اسمك"></div>
          <div class="field"><label>رقم التلفون</label><input class="input" id="ap-phone" inputmode="tel" placeholder="09xxxxxxxx"></div>
          <div class="field"><label>السيرة (CV)</label><textarea class="input" id="ap-msg" rows="3" placeholder="اكتبي عن نفسك: خبرتك، وشنو بتقدمي"></textarea></div>
          <div id="ap-err"></div>
          <button class="btn block" id="ap-send">ابعت الطلب</button>
        </div>
      </div>
      <div id="social"></div>
    </div>`);
  qs('#apply').onclick = () => qs('#apply-box').classList.toggle('hidden');
  fetch('/api/public/info').then((r) => r.json()).then((info) => {
    const href = waLink(info.supportPhone, 'السلام عليكم، عايزة أسجل كمبثة في جخنون');
    const link = qs('#wa-admin');
    if (link && href) { link.href = href; link.classList.remove('hidden'); }
    const box = qs('#social');
    if (box) box.innerHTML = socialLinks(info.social);
  }).catch(() => {});
  qs('#ap-send').onclick = async () => {
    const errBox = qs('#ap-err');
    errBox.innerHTML = '';
    try {
      const data = await api.req('/api/requests', { method: 'POST', body: { kind: 'broadcaster_application', name: qs('#ap-name').value.trim(), phone: qs('#ap-phone').value.trim(), message: qs('#ap-msg').value.trim() } });
      qs('#apply-box').innerHTML = `<div class="notice" style="margin-top:10px">${escapeHtml(data.message)}</div>`;
    } catch (err) {
      errBox.innerHTML = `<div class="notice bad" style="margin-bottom:10px">${escapeHtml(err.message)}</div>`;
    }
  };
  qs('#go').onclick = async () => {
    try {
      const data = await api.req('/api/auth/login', { method: 'POST', body: { phone: qs('#phone').value.trim(), password: qs('#password').value } });
      api.setSession(data.token, data.user);
      state.user = data.user;
      if (data.user.role !== 'broadcaster') {
        api.clear();
        return (qs('#err') || {}).innerHTML = '<div class="notice bad" style="margin-bottom:10px">الحساب ده حساب عميل، دخّل من تطبيق العملاء.</div>';
      }
      renderInbox();
    } catch (err) {
      qs('#err').innerHTML = `<div class="notice bad" style="margin-bottom:10px">${escapeHtml(err.message)}</div>`;
    }
  };
}

async function renderInbox() {
  if (state.ws) { try { state.ws.close(); } catch {} }
  state.ws = api.connectWs(onWsEvent);
  const data = await api.req('/api/conversations');
  state.conversations = data.conversations;
  const u = state.user;
  mount(`
    <div class="topbar">
      <div class="brand"><img class="mark-img" src="/shared/logo-192.png" alt="جخنون"><div>جخنون<small>غرفة المبث</small></div></div>
      <div class="spacer"></div>
      <button class="btn sm line" id="logout">خروج</button>
    </div>
    <div class="content">
      <div class="card profile">
        <div class="avatar">${escapeHtml(u.name.slice(0, 2))}</div>
        <div style="flex:1">
          <div class="row"><strong>${escapeHtml(u.name)}</strong>
            ${u.active ? `<span class="badge on"><span class="dot"></span>متاح</span>` : `<span class="badge off"><span class="dot"></span>مش متاح</span>`}
          </div>
          <div class="muted small">${(u.packages || []).length ? 'الباقات: ' + u.packages.map((p) => `${p.minutes} دقيقة = ${money(p.price, u.currency)}`).join(' · ') : 'ما في باقات محددة'}</div>
        </div>
      </div>
      <div class="card">
        <div class="muted small" style="font-weight:700;margin-bottom:6px">السيرة (CV)</div>
        <div class="small">${escapeHtml(u.bio || 'ما في سيرة بعد. الإدارة بتضيفها.')}</div>
      </div>
      <h3 style="margin:18px 0 10px;font-size:16px">المحادثات</h3>
      ${state.conversations.length ? state.conversations.map((c) => `
        <div class="list-item" data-conv="${c.id}" style="margin-bottom:10px">
          <div class="avatar sm">${escapeHtml((c.customer?.name || '؟').slice(0, 2))}</div>
          <div style="flex:1;min-width:0">
            <div class="row"><strong>${escapeHtml(c.customer?.name || '')}</strong>${c.agreement ? badge(c.agreement) : ''}</div>
            <div class="muted small" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
              ${c.lastMessage ? (c.lastMessage.kind === 'voice' ? (c.lastMessage.voiceGone ? '🎤 تسجيل صوتي (اتحذف بعد السماع)' : '🎤 تسجيل صوتي') : escapeHtml(c.lastMessage.body)) : (c.purgedMessages ? 'محادثة سابقة — المحتوى اتحذف' : 'ما في رسائل')}
            </div>
          </div>
        </div>`).join('') : `<div class="empty">ما في محادثات بعد.</div>`}
    </div>`);
  qs('#logout').onclick = async () => {
    // the phone must stop getting pushes for an account that signed out
    try { const t = window.JKNative && window.JKNative.getFcmToken ? window.JKNative.getFcmToken() : ''; await api.req('/api/push/token', { method: 'DELETE', body: { token: t || '' } }); } catch {}
    api.clear(); state.user = null; renderAuth();
  };
  qsa('[data-conv]').forEach((el) => el.onclick = () => openChat(Number(el.dataset.conv)));
}

function badge(a) {
  const map = {
    awaiting_payment: ['warn', 'باقي الدفع'],
    payment_submitted: ['warn', 'قيد المراجعة'],
    approved: ['on', 'المبلغ وصل'],
    call_enabled: ['on', 'المكالمة جاهزة'],
    rejected: ['bad', 'مرفوض'],
    completed: ['off', 'انتهت']
  };
  const [cls, label] = map[a.status] || ['off', a.status];
  return `<span class="badge ${cls}">${label}</span>`;
}

async function openChat(convId) {
  const data = await api.req(`/api/conversations/${convId}`);
  state.conv = data.conversation;
  state.agreement = data.conversation.agreement;
  const msgs = await api.req(`/api/conversations/${convId}/messages`);
  state.messages = msgs.messages;
  renderChat();
  if (state.ws && state.ws.readyState === 1) state.ws.send(JSON.stringify({ type: 'sub', conversationId: convId }));
}

function renderChat() {
  const c = state.conv;
  mount(`
    <div class="app" style="height:100vh">
      <div class="chat-head">
        <button class="icon-btn" id="back" style="width:38px;height:38px">←</button>
        <div class="avatar sm">${escapeHtml((c.customer?.name || '؟').slice(0, 2))}</div>
        <div style="flex:1;min-width:0">
          <div class="name">${escapeHtml(c.customer?.name || '')}</div>
          <div class="sub">عميل</div>
        </div>
        <button class="call-btn hidden" id="call">ابدأ المكالمة</button>
      </div>
      <div class="agr-strip" id="strip"></div>
      <div class="chat-body" id="msgs"></div>
      <div id="notice"></div>
      <div class="chat-input">
        <button class="icon-btn rec" id="rec" title="اضغط واستمر للتسجيل">🎤</button>
        <input class="input" id="text" placeholder="اكتب رسالة…" autocomplete="off">
        <button class="icon-btn send" id="send">➤</button>
      </div>
    </div>`);
  qs('#back').onclick = () => renderInbox();
  qs('#send').onclick = sendText;
  qs('#text').onkeydown = (e) => { if (e.key === 'Enter') sendText(); };
  setupRecorder();
  paint();
  updateStrip();
}

function updateStrip() {
  const strip = qs('#strip');
  const call = qs('#call');
  if (!strip) return;
  const a = state.agreement;
  if (!a) { strip.style.display = 'none'; if (call) call.classList.add('hidden'); return; }
  strip.style.display = 'block';
  const ref = a.reference ? ` · ${a.reference}` : '';
  const text = {
    awaiting_payment: `العميل لسه ما دفع${ref}`,
    payment_submitted: `العميل أرسل التحويل، قيد مراجعة الإدارة${ref}`,
    approved: `الإدارة أكدت وصول المبلغ. المكالمة بتتشغل قريب${ref}`,
    call_enabled: `المكالمة جاهزة${ref} · باقي ${Math.floor((a.remainingSeconds || 0) / 60)}:${String((a.remainingSeconds || 0) % 60).padStart(2, '0')}`,
    rejected: `الطلب اترفض${a.reviewNote ? ': ' + a.reviewNote : ''}`,
    completed: `المكالمة انتهت${ref}`
  }[a.status] || a.status;
  strip.textContent = text;
  if (call) {
    if (a.status === 'call_enabled' && (a.remainingSeconds || 0) > 0) {
      call.classList.remove('hidden');
      call.onclick = () => { location.href = `/shared/call.html?agreement=${a.id}&role=broadcaster`; };
    } else call.classList.add('hidden');
  }
}

function paint() {
  const box = qs('#msgs');
  if (!box) return;
  if (!state.messages.length) { box.innerHTML = `<div class="empty">ما في رسائل بعد.</div>`; return; }
  box.innerHTML = state.messages.map((m) => m.kind === 'voice' && m.voiceGone
    ? `<div class="bubble ${m.mine ? 'mine' : 'theirs'}" style="white-space:normal">
         <div class="voice-bubble gone">
           <span class="icon-btn" style="width:32px;height:32px;background:${m.mine ? 'rgba(255,255,255,.18)' : 'var(--primary-soft)'};color:${m.mine ? '#fff' : 'var(--primary-dark)'}">🔇</span>
           <span class="small">تسجيل صوتي — اتحذف بعد ما اتسمع</span>
         </div><span class="meta">${timeLabel(m.createdAt)}</span></div>`
    : m.kind === 'voice'
    ? `<div class="bubble ${m.mine ? 'mine' : 'theirs'}" style="white-space:normal">
         <div class="voice-bubble" data-play="${m.id}">
           <span class="icon-btn" style="width:32px;height:32px;background:${m.mine ? 'rgba(255,255,255,.18)' : 'var(--primary-soft)'};color:${m.mine ? '#fff' : 'var(--primary-dark)'}">▶</span>
           <div class="wave">${`<i style="height:${6 + (m.id * 7) % 14}px"></i>`.repeat(9)}</div>
           <span class="small">${Math.max(1, Math.round((m.durationMs || 0) / 1000))}ث</span>
         </div><span class="meta">${timeLabel(m.createdAt)}</span></div>`
    : `<div class="bubble ${m.mine ? 'mine' : 'theirs'}" style="white-space:normal">${escapeHtml(m.body)}<span class="meta">${timeLabel(m.createdAt)}</span></div>`).join('');
  box.scrollTop = box.scrollHeight;
  box.querySelectorAll('[data-play]').forEach((btn) => btn.onclick = () => {
    const id = Number(btn.dataset.play);
    const audio = new Audio(`/api/voice/${id}`);
    const burn = () => {
      const m = state.messages.find((x) => x.id === id);
      if (m) { m.voiceGone = true; m.voiceUrl = null; paint(); }
    };
    audio.onended = burn;
  audio.onerror = burn;
    audio.play().then(() => setTimeout(burn, 400)).catch(() => {});
  });
}

async function sendText() {
  const input = qs('#text');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  const data = await api.req(`/api/conversations/${state.conv.id}/messages`, { method: 'POST', body: { kind: 'text', text } });
  if (data.blocked) { notice(data.message); return; }
  if (data.message && !state.messages.some((m) => m.id === data.message.id)) { state.messages.push(data.message); paint(); }
}

function notice(text) {
  const box = qs('#notice');
  if (!box) return;
  box.innerHTML = `<div class="banner">⚠️ ${escapeHtml(text)}</div>`;
  setTimeout(() => { if (box) box.innerHTML = ''; }, 6000);
}

function pickMime() {
  const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  for (const o of options) if (window.MediaRecorder && MediaRecorder.isTypeSupported(o)) return o;
  return '';
}

function setupRecorder() {
  const btn = qs('#rec');
  if (!btn) return;
  let stream, recorder, chunks = [], startedAt = 0, timer = null;
  async function start() {
    if (recorder) return;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { notice('محتاجين إذن المايك'); return; }
    const mime = pickMime();
    recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    chunks = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = async () => {
      const duration = Date.now() - startedAt;
      const type = recorder.mimeType || 'audio/webm';
      const blob = new Blob(chunks, { type });
      recorder = null;
      btn.classList.remove('recording');
      stream.getTracks().forEach((t) => t.stop());
      if (duration < 500) return notice('التسجيل قصير شديد');
      const base64 = await blobToBase64(blob);
      try {
        const data = await api.req(`/api/conversations/${state.conv.id}/messages`, { method: 'POST', body: { kind: 'voice', audio_base64: base64, duration_ms: duration, mime: type.split(';')[0] } });
        if (data.message && !state.messages.some((m) => m.id === data.message.id)) { state.messages.push(data.message); paint(); }
      } catch (err) { notice(err.message); }
    };
    startedAt = Date.now();
    recorder.start();
    btn.classList.add('recording');
    timer = setTimeout(stop, 5200);
  }
  function stop() { clearTimeout(timer); if (recorder && recorder.state !== 'inactive') recorder.stop(); }
  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); start(); });
  btn.addEventListener('pointerup', (e) => { e.preventDefault(); stop(); });
  btn.addEventListener('pointerleave', stop);
  btn.addEventListener('pointercancel', stop);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// instant alert: a sound, a buzz and a line on screen the moment a request lands
function alertPing() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(660, ctx.currentTime + 0.14);
    gain.gain.value = 0.09;
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
    setTimeout(() => { try { ctx.close(); } catch {} }, 700);
  } catch {}
  try { if (navigator.vibrate) navigator.vibrate([120, 70, 120]); } catch {}
}

let lastInboxRefresh = 0;
function alertToast(evt) {
  let box = document.getElementById('alert-toast');
  if (!box) {
    box = document.createElement('div');
    box.id = 'alert-toast';
    box.className = 'alert-toast';
    document.body.appendChild(box);
  }
  const title = evt.kind === 'request' ? 'طلب مكالمة جديد' : evt.kind === 'chat' ? 'محادثة جديدة' : 'رسالة جديدة';
  box.innerHTML = `<b>${title}</b><span>${(evt.customerName || evt.preview || evt.text || '').replace(/[<>&]/g, '')}</span>`;
  box.classList.add('show');
  clearTimeout(alertToast.timer);
  alertToast.timer = setTimeout(() => box.classList.remove('show'), 5000);
}

function onWsEvent(evt) {
  if (evt.type === 'alert') {
    alertPing();
    alertToast(evt);
    if (!state.conv && Date.now() - lastInboxRefresh > 1500) { lastInboxRefresh = Date.now(); renderInbox(); }
    return;
  }
  if (!state.conv) return;
  if (evt.type === 'message' && evt.conversationId === state.conv.id) {
    if (state.messages.some((m) => m.id === evt.message.id)) return;
    state.messages.push(evt.message);
    paint();
  }
  if (evt.type === 'message_purged' && evt.conversationId === state.conv.id) {
    const m = state.messages.find((x) => x.id === evt.messageId);
    if (m) { m.voiceGone = true; m.voiceUrl = null; paint(); }
  }
  if (evt.type === 'agreement' && evt.conversationId === state.conv.id) {
    state.agreement = evt.agreement;
    updateStrip();
  }
}

boot();
