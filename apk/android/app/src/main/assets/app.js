const api = makeApi('customer');
const root = document.getElementById('root');
const state = {
  user: api.user(),
  broadcasters: [],
  conversations: [],
  conv: null,
  messages: [],
  ws: null,
  tab: 'broadcasters',
  sheet: null,
  quote: null,
  agreement: null,
  methods: [],
  recording: null,
  notice: ''
};

function mount(html) { root.innerHTML = html; }
function qs(sel) { return root.querySelector(sel); }
function qsa(sel) { return Array.from(root.querySelectorAll(sel)); }

// Push: the shell hands over the phone's Firebase token and we tie it to this
// customer account, so a reply, a confirmed payment or a ready call reaches the phone
// even with the app closed.
function sendPushToken(token) {
  if (!token) return;
  api.req('/api/push/token', { method: 'POST', body: { token } }).catch(() => {});
}

function wirePush() {
  window.JK_onFcmToken = sendPushToken;
  window.JK_openRoom = () => { if (api.token()) renderHome(); };
  try {
    if (window.JKNative && window.JKNative.getFcmToken) sendPushToken(window.JKNative.getFcmToken());
  } catch {}
}

async function boot() {
  if (!api.token()) return renderAuth();
  try {
    const me = await api.req('/api/auth/me');
    state.user = me.user;
    wirePush();
    await loadBroadcasters();
    renderHome();
  } catch (err) {
    const last = api.user();
    api.clear();
    renderAuth('login', err.status === 403 ? err.message : null, last && last.phone ? last.phone : '');
  }
}

async function loadBroadcasters() {
  const data = await api.req('/api/broadcasters');
  state.broadcasters = data.broadcasters;
}

async function loadConversations() {
  const data = await api.req('/api/conversations');
  state.conversations = data.conversations;
}

/* ---------- auth ---------- */
async function loadSupport() {
  if (state.supportPhone !== undefined) return state.supportPhone;
  try {
    const info = await api.req('/api/public/info');
    state.supportPhone = info.supportPhone || '';
    state.social = info.social || {};
  } catch { state.supportPhone = ''; state.social = {}; }
  return state.supportPhone;
}

function paintSocial() {
  loadSupport().then(() => {
    const box = qs('#social');
    if (box) box.innerHTML = socialLinks(state.social);
  });
}

// Support lives inside the app: one button, one screen. The number comes from the
// admin settings, so he can change it without a rebuild. With no number set the
// screen still opens and says it is coming, instead of failing.
function renderSupport() {
  mount(`
    <div class="app" style="min-height:100vh">
      <div class="chat-head">
        <button class="icon-btn" id="back" style="width:38px;height:38px">←</button>
        <div style="flex:1;min-width:0">
          <div class="name">الدعم</div>
          <div class="sub">إحنا هنا لو احتجت أي حاجة</div>
        </div>
      </div>
      <div class="content">
        <div class="card">
          <div class="muted small" style="font-weight:700">رقم الدعم</div>
          <div id="sup-body"><div class="muted small" style="margin-top:8px">جاري التحميل…</div></div>
        </div>
        <div id="social"></div>
      </div>
    </div>`);
  qs('#back').onclick = () => renderHome();
  paintSocial();
  loadSupport().then((phone) => {
    const box = qs('#sup-body');
    if (!box) return;
    if (!phone) {
      box.innerHTML = `<div class="empty" style="margin-top:10px">رقم الدعم قريباً — بنجهزه ليك.<br><span class="muted tiny">لو عندك مشكلة مستعجلة، جرّب تاني بعد شوية.</span></div>`;
      return;
    }
    box.innerHTML = `
      <div style="font-size:22px;font-weight:800;direction:ltr;text-align:right;margin-top:6px">${escapeHtml(phone)}</div>
      <a class="btn block wa" href="${waLink(phone, 'مرحبا، محتاج مساعدة في جخنون')}" target="_blank" rel="noopener" style="margin-top:12px">راسلنا على واتساب</a>
      <a class="btn block line" href="tel:${String(phone).replace(/[^\d+]/g, '')}" style="margin-top:8px">اتصل بالإدارة</a>`;
  });
}

function contactBlock(prefillPhone = '') {
  return `
    <div class="card" style="margin-top:14px">
      <h3 style="font-size:16px;margin-bottom:6px">محتاج تكلم الإدارة؟</h3>
      <p class="muted small" style="margin-bottom:12px">راسلنا على واتساب من برة التطبيق، أو ابعت طلب هنا وبنوصلك.</p>
      <a class="btn block wa hidden" id="wa-admin" href="#" target="_blank" rel="noopener">تواصل مع الإدارة على واتساب</a>
      <button class="btn block line" id="appeal-open" style="margin-top:8px">ابعت طلب فك الحظر</button>
      <div id="appeal-box" class="hidden" style="margin-top:12px">
        <div class="field"><label>اسمك</label><input class="input" id="ap-name" placeholder="اسمك"></div>
        <div class="field"><label>رقم التلفون</label><input class="input" id="ap-phone" inputmode="tel" value="${escapeHtml(prefillPhone)}"></div>
        <div class="field"><label>رسالتك</label><textarea class="input" id="ap-msg" rows="3" placeholder="اكتب ليه محتاج نراجع الحظر"></textarea></div>
        <div id="ap-err"></div>
        <button class="btn block" id="ap-send">ابعت</button>
      </div>
    </div>`;
}

function wireContact() {
  loadSupport().then((phone) => {
    const link = qs('#wa-admin');
    if (!link) return;
    const href = waLink(phone, 'السلام عليكم، عندي استفسار عن جخنون');
    if (href) { link.href = href; link.classList.remove('hidden'); }
  });
  const open = qs('#appeal-open');
  if (open) open.onclick = () => { qs('#appeal-box').classList.toggle('hidden'); };
  const send = qs('#ap-send');
  if (send) send.onclick = async () => {
    const errBox = qs('#ap-err');
    errBox.innerHTML = '';
    try {
      const data = await api.req('/api/requests', { method: 'POST', body: { kind: 'block_appeal', name: qs('#ap-name').value.trim(), phone: qs('#ap-phone').value.trim(), message: qs('#ap-msg').value.trim() } });
      qs('#appeal-box').innerHTML = `<div class="notice" style="margin-top:8px">${escapeHtml(data.message)}</div>`;
    } catch (err) {
      errBox.innerHTML = `<div class="notice bad" style="margin-bottom:10px">${escapeHtml(err.message)}</div>`;
    }
  };
}

function renderAuth(mode = 'login', notice = null, prefillPhone = '') {
  mount(`
    <div class="topbar"><div class="brand"><img class="mark-img" src="${LOGO_SRC}" alt="جخنون"><div>جخنون<small>JAKHNOON</small></div></div></div>
    <div class="content">
      <div class="hero" style="padding:8px 0 18px">
        <h1>أهلاً بيك في جخنون</h1>
        <p>اتكلم مع مبثين، صوت وفيديو، بالطريقة اللي تريحك.</p>
      </div>
      <div class="card">
        <div class="tabs" style="padding:0 0 14px">
          <button class="tab ${mode === 'login' ? 'active' : ''}" data-mode="login">دخول</button>
          <button class="tab ${mode === 'signup' ? 'active' : ''}" data-mode="signup">حساب جديد</button>
        </div>
        ${mode === 'signup' ? `<div class="field"><label>الاسم</label><input class="input" id="name" placeholder="اسمك"></div>` : ''}
        <div class="field"><label>رقم التلفون</label><input class="input" id="phone" inputmode="tel" placeholder="09xxxxxxxx"></div>
        <div class="field"><label>كلمة السر</label><input class="input" id="password" type="password" placeholder="٦ حروف على الأقل"></div>
        <div id="auth-error">${notice ? `<div class="notice bad" style="margin-bottom:12px">${escapeHtml(notice)}</div>` : ''}</div>
        <button class="btn block" id="submit" style="margin-top:6px">${mode === 'signup' ? 'أنشئ الحساب' : 'دخول'}</button>
        ${mode === 'login' ? `<p class="muted small" style="margin-top:12px;text-align:center">نفس الدخول للمبث — الحساب بيعرف نفسه ويفتح غرفته.</p>` : ''}
        <p class="muted small" style="margin-top:6px;text-align:center">الرقم ده بيفضل داخل التطبيق، ما بنشاركه مع أي حد.</p>
      </div>
      <div class="card" style="margin-top:12px">
        <h3 style="font-size:16px;margin-bottom:6px">عايزة تسجلي كمبثة؟</h3>
        <p class="muted small" style="margin-bottom:12px">الحساب بيتفتح بعد مراجعة الإدارة. ابعتي طلبك من هنا وبنواصلك.</p>
        <button class="btn block line" id="apply-open">ابعت طلب تسجيل كمبثة</button>
        <div id="apply-box" class="hidden" style="margin-top:12px">
          <div class="field"><label>الاسم</label><input class="input" id="bap-name" placeholder="اسمك"></div>
          <div class="field"><label>رقم التلفون</label><input class="input" id="bap-phone" inputmode="tel" placeholder="09xxxxxxxx"></div>
          <div class="field"><label>السيرة (CV)</label><textarea class="input" id="bap-msg" rows="3" placeholder="اكتبي عن نفسك: خبرتك، وشنو بتقدمي"></textarea></div>
          <div id="bap-err"></div>
          <button class="btn block" id="bap-send">ابعت الطلب</button>
        </div>
      </div>
      <a class="btn block line" href="/download/jakhnoon.apk" download style="margin-top:12px">حمّل تطبيق أندرويد (APK)</a>
      ${notice ? contactBlock(prefillPhone) : `<div class="support-row"><a class="muted small hidden" id="wa-admin" href="#" target="_blank" rel="noopener">تواصل مع الإدارة على واتساب</a></div>`}
      <div id="social"></div>
    </div>
  `);
  wireContact();
  paintSocial();
  // a new broadcaster applies from here: one app, one login, no separate page
  const applyOpen = qs('#apply-open');
  if (applyOpen) applyOpen.onclick = () => qs('#apply-box').classList.toggle('hidden');
  const applySend = qs('#bap-send');
  if (applySend) applySend.onclick = async () => {
    const errBox = qs('#bap-err');
    errBox.innerHTML = '';
    try {
      const data = await api.req('/api/requests', { method: 'POST', body: { kind: 'broadcaster_application', name: qs('#bap-name').value.trim(), phone: qs('#bap-phone').value.trim(), message: qs('#bap-msg').value.trim() } });
      qs('#apply-box').innerHTML = `<div class="notice" style="margin-top:8px">${escapeHtml(data.message)}</div>`;
    } catch (err) {
      errBox.innerHTML = `<div class="notice bad" style="margin-bottom:10px">${escapeHtml(err.message)}</div>`;
    }
  };
  qsa('[data-mode]').forEach((b) => b.onclick = () => renderAuth(b.dataset.mode));
  qs('#submit').onclick = async () => {
    const errBox = qs('#auth-error');
    errBox.innerHTML = '';
    const phone = qs('#phone').value.trim();
    const password = qs('#password').value;
    try {
      if (mode === 'signup') {
        const name = qs('#name').value.trim();
        const data = await api.req('/api/auth/signup', { method: 'POST', body: { name, phone, password } });
        api.setSession(data.token, data.user);
      } else {
        const data = await api.req('/api/auth/login', { method: 'POST', body: { phone, password } });
        if (data.user && data.user.role === 'broadcaster') {
          // same phone and password for everyone: the account decides which screen opens
          try {
            localStorage.setItem('jk_token_broadcaster', data.token);
            localStorage.setItem('jk_user_broadcaster', JSON.stringify(data.user));
          } catch {}
          location.href = `${API_BASE}/room/?token=${encodeURIComponent(data.token)}`;
          return;
        }
        api.setSession(data.token, data.user);
      }
      state.user = api.user();
      wirePush();
      await loadBroadcasters();
      renderHome();
    } catch (err) {
      if (err.status === 403) return renderAuth(mode, err.message, phone);
      errBox.innerHTML = `<div class="notice bad" style="margin-bottom:12px">${escapeHtml(err.message)}</div>`;
    }
  };
}

/* ---------- home ---------- */
function renderHome() {
  if (state.ws) { try { state.ws.close(); } catch {} }
  state.ws = api.connectWs(onWsEvent);
  mount(`
    <div class="topbar">
      <div class="brand"><img class="mark-img" src="${LOGO_SRC}" alt="جخنون"><div>جخنون<small>JAKHNOON</small></div></div>
      <div class="spacer"></div>
      <div class="avatar-chip">${escapeHtml((state.user?.name || '؟').slice(0, 2))}</div>
      <button class="btn sm line" id="support">الدعم</button>
      <button class="btn sm line" id="logout">خروج</button>
    </div>
    <div class="tabs">
      <button class="tab ${state.tab === 'broadcasters' ? 'active' : ''}" data-tab="broadcasters">المبثين</button>
      <button class="tab ${state.tab === 'chats' ? 'active' : ''}" data-tab="chats">محادثاتي</button>
    </div>
    <div class="content" id="list"></div>
    <div id="social"></div>
  `);
  paintSocial();
  qs('#logout').onclick = async () => {
    // a signed-out phone must stop getting pushes for this account
    try { const t = window.JKNative && window.JKNative.getFcmToken ? window.JKNative.getFcmToken() : ''; await api.req('/api/push/token', { method: 'DELETE', body: { token: t || '' } }); } catch {}
    api.clear(); state.user = null; renderAuth();
  };
  qs('#support').onclick = () => renderSupport();
  qsa('[data-tab]').forEach((b) => b.onclick = () => { state.tab = b.dataset.tab; renderHome(); });
  if (state.tab === 'broadcasters') renderBroadcasters();
  else renderConversations();
}

function broadcasterCard(b) {
  const rating = b.ratingCount
    ? `<div class="rating-line"><span class="stars-mini">${'★'.repeat(Math.round(b.ratingAvg))}${'☆'.repeat(5 - Math.round(b.ratingAvg))}</span><b>${b.ratingAvg}</b><span class="muted tiny">(${b.ratingCount} تقييم)</span></div>`
    : `<div class="rating-line muted tiny">ما في تقييمات بعد</div>`;
  if (b.displayOnly) {
    return `
    <div class="bcard ad">
      <div class="avatar">${escapeHtml(b.name.slice(0, 2))}</div>
      <div style="flex:1;min-width:0">
        <div class="row" style="gap:8px">
          <strong>${escapeHtml(b.name)}</strong>
          <span class="badge ad">إعلان</span>
        </div>
        <p class="bio">${escapeHtml(b.bio || 'ما في وصف')}</p>
        <div class="divider"></div>
        <div class="foot">
          <span class="ad-note">بروفايل إعلاني للعرض بس</span>
          <div class="spacer"></div>
          <span class="ad-pill">ما في حجز</span>
        </div>
      </div>
    </div>`;
  }
  return `
    <div class="bcard ${b.active ? '' : 'inactive'}">
      <div class="avatar">${escapeHtml(b.name.slice(0, 2))}</div>
      <div style="flex:1;min-width:0">
        <div class="row" style="gap:8px">
          <strong>${escapeHtml(b.name)}</strong>
          ${b.active ? `<span class="badge on"><span class="dot"></span>متاح</span>` : `<span class="badge off"><span class="dot"></span>مش متاح</span>`}
        </div>
        <p class="bio">${escapeHtml(b.bio || 'ما في وصف')}</p>
        ${rating}
        <div class="divider"></div>
        <div class="foot">
          <div class="price-block">
            <span class="per">من</span>
            <span class="price-tag">${b.packages && b.packages.length ? money(Math.min(...b.packages.map((p) => p.price)), b.currency) : '—'}</span>
          </div>
          <div class="spacer"></div>
          <button class="btn sm ${b.active ? '' : 'line'}" data-open="${b.id}">${b.active ? 'ابدا محادثة' : 'شوف المحادثة'}</button>
        </div>
      </div>
    </div>`;
}

function renderBroadcasters() {
  const box = qs('#list');
  if (!state.broadcasters.length) { box.innerHTML = `<div class="empty">ما في مبثين بعد.</div>`; return; }
  const real = state.broadcasters.filter((b) => !b.displayOnly);
  const ads = state.broadcasters.filter((b) => b.displayOnly);
  box.innerHTML = real.map(broadcasterCard).join('')
    + (ads.length ? `<div class="ads-head">بروفايلات إعلانية<small>للعرض بس — ما بتقدر تحجز أو تدفع معاها</small></div>` + ads.map(broadcasterCard).join('') : '');
  qsa('[data-open]').forEach((btn) => btn.onclick = () => openChat(Number(btn.dataset.open)));
}

async function renderConversations() {
  const box = qs('#list');
  box.innerHTML = `<div class="empty">جاري التحميل…</div>`;
  await loadConversations();
  if (!state.conversations.length) { box.innerHTML = `<div class="empty">ما في محادثات بعد. اختار مبث من تاب المبثين.</div>`; return; }
  box.innerHTML = state.conversations.map((c) => `
    <div class="list-item" data-conv="${c.id}" style="margin-bottom:10px">
      <div class="avatar sm">${escapeHtml((c.broadcaster?.name || '؟').slice(0, 2))}</div>
      <div style="flex:1;min-width:0">
        <div class="row"><strong>${escapeHtml(c.broadcaster?.name || '')}</strong>
        ${c.agreement ? agreementBadge(c.agreement) : ''}</div>
        <div class="muted small" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
          ${c.lastMessage ? (c.lastMessage.kind === 'voice' ? (c.lastMessage.voiceGone ? '🎤 تسجيل صوتي (اتحذف بعد السماع)' : '🎤 تسجيل صوتي') : escapeHtml(c.lastMessage.body)) : (c.purgedMessages ? 'محادثة سابقة — المحتوى اتحذف' : 'ما في رسائل')}
        </div>
      </div>
    </div>
  `).join('');
  qsa('[data-conv]').forEach((el) => el.onclick = async () => {
    const conv = state.conversations.find((c) => c.id === Number(el.dataset.conv));
    await openChat(conv.broadcaster.id);
  });
}

function agreementBadge(a) {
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

/* ---------- chat ---------- */
async function openChat(broadcasterId) {
  const data = await api.req('/api/conversations', { method: 'POST', body: { broadcaster_id: broadcasterId } });
  state.conv = data.conversation;
  state.agreement = data.conversation.agreement;
  const msgs = await api.req(`/api/conversations/${state.conv.id}/messages`);
  state.messages = msgs.messages;
  renderChat();
  if (state.ws && state.ws.readyState === 1) state.ws.send(JSON.stringify({ type: 'sub', conversationId: state.conv.id }));
}

function renderChat() {
  const c = state.conv;
  const b = c.broadcaster;
  mount(`
    <div class="app" style="height:100vh">
      <div class="chat-head">
        <button class="icon-btn" id="back" style="width:38px;height:38px">←</button>
        <div class="avatar sm">${escapeHtml(b.name.slice(0, 2))}</div>
        <div style="flex:1;min-width:0">
          <div class="name">${escapeHtml(b.name)}</div>
          <div class="sub">${b.active ? 'متاح' : 'مش متاح'} · الشات مجاني</div>
        </div>
        <button class="agree-btn" id="agree">موافق</button>
      </div>
      ${state.agreement ? `<div class="agr-strip" id="agr-strip" role="button" style="cursor:pointer">${agreementText(state.agreement)} <span style="opacity:.7">· اضغط للتفاصيل</span></div>` : ''}
      <div class="chat-body" id="msgs"></div>
      <div id="chat-notice"></div>
      <div class="chat-input">
        <button class="icon-btn rec" id="rec" title="اضغط واستمر للتسجيل">🎤</button>
        <input class="input" id="text" placeholder="اكتب رسالة…" autocomplete="off">
        <button class="icon-btn send" id="send">➤</button>
      </div>
    </div>
  `);
  qs('#back').onclick = () => { renderHome(); };
  qs('#agree').onclick = openPriceSheet;
  const strip = qs('#agr-strip');
  if (strip) strip.onclick = () => { if (state.agreement) openStatusSheet(state.agreement); };
  qs('#send').onclick = sendText;
  qs('#text').onkeydown = (e) => { if (e.key === 'Enter') sendText(); };
  setupRecorder();
  paintMessages();
}

function agreementText(a) {
  if (!a) return '';
  const ref = a.reference ? ` · رقم الطلب ${a.reference}` : '';
  switch (a.status) {
    case 'awaiting_payment': return `باقي الدفع${ref}`;
    case 'payment_submitted': return `طلبك قيد المراجعة${ref}`;
    case 'approved': return `تم تأكيد وصول المبلغ. المكالمة بتتشغل من الإدارة${ref}`;
    case 'call_enabled': return `المكالمة جاهزة${ref}`;
    case 'rejected': return `الطلب اترفض${a.reviewNote ? ': ' + a.reviewNote : ''}`;
    case 'completed': return `المكالمة انتهت${ref}`;
    default: return a.status;
  }
}

function paintMessages() {
  const box = qs('#msgs');
  if (!box) return;
  if (!state.messages.length) {
    box.innerHTML = `<div class="empty">ابدا الكلام. لو عايز مكالمة، اتفقو وورّيه «موافق».</div>`;
    return;
  }
  box.innerHTML = state.messages.map((m) => messageHtml(m)).join('');
  box.scrollTop = box.scrollHeight;
  box.querySelectorAll('[data-play]').forEach((btn) => btn.onclick = () => playVoice(btn));
}

function messageHtml(m) {
  const cls = m.mine ? 'mine' : 'theirs';
  if (m.kind === 'voice' && m.voiceGone) {
    return `<div class="bubble ${cls}" style="white-space:normal">
      <div class="voice-bubble gone">
        <span class="icon-btn" style="width:32px;height:32px;background:${m.mine ? 'rgba(255,255,255,.18)' : 'var(--primary-soft)'};color:${m.mine ? '#fff' : 'var(--primary-dark)'}">🔇</span>
        <span class="small">تسجيل صوتي — اتحذف بعد ما اتسمع</span>
      </div>
      <span class="meta">${timeLabel(m.createdAt)}</span>
    </div>`;
  }
  if (m.kind === 'voice') {
    return `<div class="bubble ${cls}" style="white-space:normal">
      <div class="voice-bubble" data-play="${m.id}">
        <span class="icon-btn" style="width:32px;height:32px;background:${m.mine ? 'rgba(255,255,255,.18)' : 'var(--primary-soft)'};color:${m.mine ? '#fff' : 'var(--primary-dark)'}">▶</span>
        <div class="wave">${`<i style="height:${6 + (m.id * 7) % 14}px"></i>`.repeat(9)}</div>
        <span class="small">${Math.max(1, Math.round((m.durationMs || 0) / 1000))}ث</span>
      </div>
      <span class="meta">${timeLabel(m.createdAt)}</span>
    </div>`;
  }
  return `<div class="bubble ${cls}" style="white-space:normal">${escapeHtml(m.body)}<span class="meta">${timeLabel(m.createdAt)}</span></div>`;
}

function playVoice(btn) {
  const id = Number(btn.dataset.play);
  const audio = new Audio(`/api/voice/${id}`);
  // the clip is deleted on the server the moment the other side listens to it
  const burn = () => {
    const m = state.messages.find((x) => x.id === id);
    if (m) { m.voiceGone = true; m.voiceUrl = null; paintMessages(); }
  };
  audio.onended = burn;
  audio.onerror = burn;
  audio.play().then(() => setTimeout(burn, 400)).catch(() => showNotice('ما قدرنا نشغل التسجيل', true));
}

async function sendText() {
  const input = qs('#text');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  const data = await api.req(`/api/conversations/${state.conv.id}/messages`, { method: 'POST', body: { kind: 'text', text } });
  if (data.blocked) { showNotice(data.message, true); return; }
  if (data.message && !state.messages.some((m) => m.id === data.message.id)) {
    state.messages.push(data.message);
    paintMessages();
  }
}

function showNotice(text, bad = false) {
  const box = qs('#chat-notice');
  if (!box) return;
  box.innerHTML = `<div class="banner">⚠️ ${escapeHtml(text)}</div>`;
  setTimeout(() => { if (box) box.innerHTML = ''; }, 6000);
}

/* ---------- voice recording ---------- */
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
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      showNotice('محتاجين إذن المايك عشان تسجل', true);
      return;
    }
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
      if (duration < 500) { showNotice('التسجيل قصير شديد', true); return; }
      await uploadVoice(blob, duration, type);
    };
    startedAt = Date.now();
    recorder.start();
    btn.classList.add('recording');
    timer = setTimeout(stop, 5200);
  }

  function stop() {
    clearTimeout(timer);
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  }

  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); start(); });
  btn.addEventListener('pointerup', (e) => { e.preventDefault(); stop(); });
  btn.addEventListener('pointerleave', () => stop());
  btn.addEventListener('pointercancel', () => stop());
}

async function uploadVoice(blob, duration, mime) {
  const base64 = await blobToBase64(blob);
  try {
    const data = await api.req(`/api/conversations/${state.conv.id}/messages`, {
      method: 'POST',
      body: { kind: 'voice', audio_base64: base64, duration_ms: duration, mime: mime.split(';')[0] }
    });
    if (data.message && !state.messages.some((m) => m.id === data.message.id)) { state.messages.push(data.message); paintMessages(); }
  } catch (err) {
    showNotice(err.message, true);
  }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/* ---------- sheets: price -> transfer -> status ---------- */
function closeSheet() { state.sheet = null; const el = document.getElementById('sheet-root'); if (el) el.remove(); }

function openSheet(html) {
  closeSheet();
  const wrap = document.createElement('div');
  wrap.id = 'sheet-root';
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet"><div class="grab"></div>${html}</div>`;
  document.body.appendChild(wrap);
  wrap.addEventListener('click', (e) => { if (e.target === wrap) closeSheet(); });
  return wrap;
}

async function openPriceSheet() {
  const data = await api.req(`/api/conversations/${state.conv.id}/packages`);
  const packages = data.packages || [];
  if (!packages.length) { showNotice('المبث ما عندو باقات. كلم الإدارة.', true); return; }
  state.packages = packages;
  let chosen = packages[0];
  const wrap = openSheet(`
    <h3>اتفقنا؟</h3>
    <p class="muted small" style="margin-bottom:14px">الشات مجاني. الدفع للمكالمة بس. اختار الباقة.</p>
    <div class="stack" id="packages">
      ${packages.map((p) => `
        <label class="list-item package ${p.id === chosen.id ? 'active' : ''}" data-pkg="${p.id}">
          <input type="radio" name="pkg" ${p.id === chosen.id ? 'checked' : ''} style="margin-top:4px">
          <div style="flex:1">
            <div class="row"><strong>${p.minutes} دقيقة</strong><div class="spacer"></div><span class="price-tag">${money(p.price, data.currency)}</span></div>
          </div>
        </label>`).join('')}
    </div>
    <div id="agree-err"></div>
    <button class="btn block" id="to-transfer" style="margin-top:16px">موافق، كمّل</button>
  `);
  wrap.querySelectorAll('[data-pkg]').forEach((el) => el.onclick = () => {
    chosen = packages.find((p) => p.id === Number(el.dataset.pkg));
    wrap.querySelectorAll('[data-pkg]').forEach((x) => x.classList.toggle('active', x === el));
    const radio = el.querySelector('input');
    if (radio) radio.checked = true;
  });
  wrap.querySelector('#to-transfer').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await api.req(`/api/conversations/${state.conv.id}/agree`, { method: 'POST', body: { package_id: chosen.id } });
      state.agreement = res.agreement;
      if (res.next === 'transfer') {
        state.methods = res.methods || [];
        openTransferSheet(res.agreement);
      } else {
        openStatusSheet(res.agreement);
      }
    } catch (err) {
      const box = wrap.querySelector('#agree-err');
      if (box) box.innerHTML = `<div class="notice bad" style="margin-bottom:10px">${escapeHtml(err.message || 'ما قدرنا نكمل الطلب')}</div>`;
      btn.disabled = false;
    }
  };
}

function openTransferSheet(agreement) {
  // a method with no real account number cannot take a transfer: it stays visible but
  // marked unavailable, with no number to copy, and the server refuses it anyway
  const all = state.methods || [];
  const usable = all.filter((m) => m.available);
  const none = usable.length === 0;
  const wrap = openSheet(`
    <h3>التحويل</h3>
    ${none
      ? `<div class="notice bad" style="margin:6px 0 12px">التحويل ما متاح حالياً — الإدارة لسه ما حطّت رقم الحساب. طلبك محفوظ، وكلم الإدارة من زر «الدعم» وبنرجعلك.</div>`
      : `<p class="muted small" style="margin-bottom:12px">حوّل ${money(agreement.total, agreement.currency)} وبعدها اكتب رقم العملية.</p>`}
    <div class="field"><label>طريقة التحويل</label>
      <div class="stack" id="methods">
        ${all.map((m, i) => (m.available ? `
          <label class="list-item" style="align-items:flex-start">
            <input type="radio" name="method" value="${escapeHtml(m.id)}" ${i === 0 ? 'checked' : ''} style="margin-top:4px">
            <div style="flex:1">
              <div class="row"><strong>${escapeHtml(m.name)}</strong></div>
              <div class="copy" style="margin-top:6px">${escapeHtml(m.number)}</div>
              ${m.note ? `<div class="muted tiny" style="margin-top:4px">${escapeHtml(m.note)}</div>` : ''}
            </div>
          </label>` : `
          <label class="list-item" style="align-items:flex-start;opacity:.62">
            <div style="flex:1">
              <div class="row"><strong>${escapeHtml(m.name)}</strong><div class="spacer"></div><span class="badge off">غير متاح</span></div>
              <div class="muted tiny" style="margin-top:4px">ما في رقم حساب متسجل لطريقة التحويل دي، فما بتقدر تحوّل عليها.</div>
            </div>
          </label>`)).join('')}
      </div>
    </div>
    ${none ? '' : `
    <div class="field"><label>رقم عملية التحويل</label>
      <input class="input" id="ref" placeholder="مثال: 123456789" autocomplete="off">
    </div>
    <div id="pay-error"></div>
    <button class="btn block" id="submit-pay">أرسل الطلب</button>
    <p class="muted tiny" style="margin-top:10px;text-align:center">بنراجع التحويل وبنفعّل المكالمة بعد التأكد من المبلغ.</p>`}
    ${none ? `<div class="card" style="box-shadow:none;background:#f8faf9;margin-top:4px">
        <div class="kv"><span>رقم الطلب</span><b>${escapeHtml(agreement.reference || '')}</b></div>
        <div class="kv"><span>المبلغ</span><b>${money(agreement.total, agreement.currency)}</b></div>
        <div class="kv"><span>الحالة</span><b><span class="badge warn">بانتظار رقم الحساب</span></b></div>
      </div>
      <button class="btn block line" id="close-transfer" style="margin-top:12px">تمام</button>` : ''}
  `);
  const closeBtn = wrap.querySelector('#close-transfer');
  if (closeBtn) closeBtn.onclick = () => { closeSheet(); if (state.conv) refreshConversation(); };
  const submitBtn = wrap.querySelector('#submit-pay');
  if (submitBtn) submitBtn.onclick = async () => {
    const method = wrap.querySelector('input[name="method"]:checked');
    const reference = wrap.querySelector('#ref').value.trim();
    const errBox = wrap.querySelector('#pay-error');
    errBox.innerHTML = '';
    if (!method) { errBox.innerHTML = `<div class="notice bad" style="margin-bottom:10px">اختار طريقة التحويل</div>`; return; }
    if (reference.length < 3) { errBox.innerHTML = `<div class="notice bad" style="margin-bottom:10px">اكتب رقم عملية التحويل</div>`; return; }
    try {
      const res = await api.req(`/api/agreements/${agreement.id}/payment`, { method: 'POST', body: { method_id: method.value, reference } });
      state.agreement = res.agreement;
      openStatusSheet(res.agreement, res.message);
    } catch (err) {
      errBox.innerHTML = `<div class="notice bad" style="margin-bottom:10px">${escapeHtml(err.message)}</div>`;
    }
  };
}

function openStatusSheet(agreement, note) {
  const a = agreement;
  const map = {
    awaiting_payment: { title: 'باقي الدفع', text: 'اختر طريقة التحويل وابعت رقم العملية.', badge: 'warn' },
    payment_submitted: { title: 'طلبك قيد المراجعة', text: 'وصلنا طلبك. الإدارة بتراجع التحويل وبتأكد وصول المبلغ.', badge: 'warn' },
    approved: { title: 'تم تأكيد وصول المبلغ', text: 'الإدارة أكدت المبلغ. المكالمة بتتشغل بعد شوية.', badge: 'on' },
    call_enabled: { title: 'المكالمة جاهزة', text: 'الإدارة فعّلت المكالمة. تقدر تبدأ هسي.', badge: 'on' },
    rejected: { title: 'الطلب اترفض', text: 'راجع رقم العملية وأرسل تاني، أو كلم الدعم.', badge: 'bad' },
    completed: { title: 'المكالمة انتهت', text: 'شكراً لاستخدامك جخنون.', badge: 'off' }
  };
  const info = map[a.status] || { title: a.status, text: '', badge: 'off' };
  const wrap = openSheet(`
    <h3>${info.title}</h3>
    <p class="muted small" style="margin:6px 0 14px">${info.text}</p>
    ${note ? `<div class="notice ok" style="margin-bottom:12px">${escapeHtml(note)}</div>` : ''}
    <div class="card" style="box-shadow:none;background:#f8faf9">
      <div class="kv"><span>رقم الطلب</span><b>${escapeHtml(a.reference || '')}</b></div>
      <div class="kv"><span>المدة</span><b>${a.minutes} دقيقة</b></div>
      <div class="kv"><span>المبلغ</span><b>${money(a.total, a.currency)}</b></div>
      ${a.transferMethodName || a.transferMethod ? `<div class="kv"><span>طريقة التحويل</span><b>${escapeHtml(a.transferMethodName || a.transferMethod)}</b></div>` : ''}
      ${a.transactionRef ? `<div class="kv"><span>رقم العملية</span><b>${escapeHtml(a.transactionRef)}</b></div>` : ''}
      <div class="kv"><span>الحالة</span><b><span class="badge ${info.badge}">${info.title}</span></b></div>
    </div>
    ${a.status === 'call_enabled' ? `<a class="btn block" style="margin-top:14px" href="${API_BASE ? 'call.html' : '/shared/call.html'}?agreement=${a.id}&role=customer">ابدأ المكالمة</a>` : ''}
    ${a.status === 'completed' ? `<button class="btn block accent" id="rate" style="margin-top:14px">قيّم المبث</button>` : ''}
    ${a.status === 'rejected' ? `<button class="btn block ghost" id="retry" style="margin-top:14px">أرسل رقم عملية تاني</button>` : ''}
    <button class="btn block line" id="close-status" style="margin-top:10px">تمام</button>
  `);
  const retry = wrap.querySelector('#retry');
  if (retry) retry.onclick = () => openTransferSheet(a);
  const rateBtn = wrap.querySelector('#rate');
  if (rateBtn) rateBtn.onclick = () => openRatingSheet(a);
  wrap.querySelector('#close-status').onclick = () => { closeSheet(); if (state.conv) refreshConversation(); };
}

async function refreshConversation() {
  if (!state.conv) return;
  const data = await api.req(`/api/conversations/${state.conv.id}`);
  state.agreement = data.conversation.agreement;
  const strip = qs('#agr-strip');
  if (strip && state.agreement) strip.textContent = agreementText(state.agreement);
}

function openRatingSheet(a) {
  const wrap = openSheet(`
    <h3>قيّم المبث</h3>
    <p class="muted small" style="margin:6px 0 16px">المكالمة خلصت. تقييمك بيساعدنا نحسّن الخدمة.</p>
    <div class="stars" id="stars" style="display:flex;gap:10px;justify-content:center;margin:6px 0 18px">
      ${[1, 2, 3, 4, 5].map((n) => `<button class="star" data-star="${n}" style="font-size:34px;line-height:1;color:#dbe3ef">★</button>`).join('')}
    </div>
    <div class="field"><label>ملاحظة (اختياري)</label><textarea class="input" id="comment" rows="3" placeholder="شنو عجبك أو شنو نقدر نحسن؟"></textarea></div>
    <div id="rate-msg"></div>
    <button class="btn block" id="send-rate">أرسل التقييم</button>
  `);
  let stars = 0;
  wrap.querySelectorAll('.star').forEach((btn) => btn.onclick = () => {
    stars = Number(btn.dataset.star);
    wrap.querySelectorAll('.star').forEach((s2) => s2.style.color = Number(s2.dataset.star) <= stars ? '#f5a524' : '#dbe3ef');
  });
  wrap.querySelector('#send-rate').onclick = async () => {
    const msg = wrap.querySelector('#rate-msg');
    if (!stars) { msg.innerHTML = `<div class="notice bad" style="margin-bottom:10px">اختار عدد النجوم</div>`; return; }
    try {
      const res = await api.req(`/api/agreements/${a.id}/rating`, { method: 'POST', body: { stars, comment: wrap.querySelector('#comment').value.trim() } });
      msg.innerHTML = `<div class="notice ok" style="margin-bottom:10px">${escapeHtml(res.message || 'تم')}</div>`;
      setTimeout(() => { closeSheet(); refreshConversation(); }, 1200);
    } catch (err) {
      msg.innerHTML = `<div class="notice bad" style="margin-bottom:10px">${escapeHtml(err.message)}</div>`;
    }
  };
}

/* ---------- live events ---------- */
function onWsEvent(evt) {
  if (!state.conv) return;
  if (evt.type === 'message' && evt.conversationId === state.conv.id) {
    if (state.messages.some((m) => m.id === evt.message.id)) return;
    state.messages.push(evt.message);
    paintMessages();
  }
  if (evt.type === 'message_purged' && evt.conversationId === state.conv.id) {
    const m = state.messages.find((x) => x.id === evt.messageId);
    if (m) { m.voiceGone = true; m.voiceUrl = null; paintMessages(); }
  }
  if (evt.type === 'agreement' && evt.conversationId === state.conv.id) {
    state.agreement = evt.agreement;
    const strip = qs('#agr-strip');
    if (strip) strip.textContent = agreementText(state.agreement);
  }
}

boot();
