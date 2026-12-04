const api = makeApi('admin');
const root = document.getElementById('root');
const state = { user: api.user(), view: 'dashboard', broadcasters: [], customers: [], conversations: [], agreements: [], blocked: [], settings: null, stats: null };

const qs = (s) => root.querySelector(s);
const qsa = (s) => Array.from(root.querySelectorAll(s));
const mount = (html) => { root.innerHTML = html; };

async function boot() {
  if (!api.token()) return renderLogin();
  try {
    const me = await api.req('/api/auth/me');
    state.user = me.user;
    renderShell();
    await show('dashboard');
  } catch { api.clear(); renderLogin(); }
}

function renderLogin() {
  mount(`
    <div style="min-height:100vh;display:grid;place-items:center;padding:20px">
      <div class="card" style="width:100%;max-width:380px">
        <div class="brand" style="margin-bottom:16px"><img class="mark-img" src="/shared/logo-192.png" alt="جخنون"><div>جخنون<small>لوحة الإدارة</small></div></div>
        <div class="field"><label>اسم المستخدم</label><input class="input" id="username" value="admin"></div>
        <div class="field"><label>كلمة السر</label><input class="input" id="password" type="password"></div>
        <div id="err"></div>
        <button class="btn block" id="go">دخول</button>
      </div>
    </div>`);
  qs('#go').onclick = async () => {
    try {
      const data = await api.req('/api/auth/login', { method: 'POST', body: { role: 'admin', username: qs('#username').value.trim(), password: qs('#password').value } });
      api.setSession(data.token, data.user);
      state.user = data.user;
      renderShell();
      await show('dashboard');
    } catch (err) {
      qs('#err').innerHTML = `<div class="notice bad" style="margin-bottom:10px">${escapeHtml(err.message)}</div>`;
    }
  };
}

const NAV = [
  ['dashboard', 'نظرة عامة'],
  ['broadcasters', 'المبثين'],
  ['transfers', 'التحويلات'],
  ['customers', 'العملاء'],
  ['requests', 'الطلبات'],
  ['conversations', 'المحادثات'],
  ['ratings', 'التقييمات'],
  ['blocked', 'محاولات الأرقام'],
  ['supervisors', 'المشرفين'],
  ['settings', 'الإعدادات']
];

const SUPERVISOR_NAV = [['requests', 'الطلبات']];

function isSupervisor() { return state.user && state.user.scope === 'supervisor'; }

function renderShell() {
  const nav = isSupervisor() ? SUPERVISOR_NAV : NAV;
  mount(`
    <div class="shell">
      <aside class="side">
        <div class="brand"><img class="mark-img" src="/shared/logo-192.png" alt="جخنون"><div>جخنون<small style="color:#8fb3a8">ADMIN</small></div></div>
        <nav class="nav" id="nav">${nav.map(([id, label]) => `<button data-view="${id}">${label}</button>`).join('')}</nav>
        <div style="margin-top:24px"><button class="btn sm line" id="logout" style="width:100%;background:transparent;color:#c8dbd5;border-color:#26574a">خروج</button></div>
      </aside>
      <main class="main" id="main"></main>
    </div>`);
  qsa('[data-view]').forEach((b) => b.onclick = () => show(b.dataset.view));
  qs('#logout').onclick = () => { api.clear(); state.user = null; renderLogin(); };
}

async function show(view) {
  if (isSupervisor() && !SUPERVISOR_NAV.some(([id]) => id === view)) view = 'requests';
  state.view = view;
  qsa('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  qs('#main').innerHTML = `<div class="empty">جاري التحميل…</div>`;
  try {
    if (view === 'dashboard') return renderDashboard();
    if (view === 'broadcasters') return renderBroadcasters();
    if (view === 'transfers') return renderTransfers();
    if (view === 'customers') return renderCustomers();
    if (view === 'requests') return renderRequests();
    if (view === 'conversations') return renderConversations();
    if (view === 'ratings') return renderRatings();
    if (view === 'blocked') return renderBlocked();
    if (view === 'supervisors') return renderSupervisors();
    if (view === 'settings') return renderSettings();
  } catch (err) {
    qs('#main').innerHTML = `<div class="notice bad">${escapeHtml(err.message)}</div>`;
  }
}

async function renderDashboard() {
  const [s, a, b] = await Promise.all([api.req('/api/admin/stats'), api.req('/api/admin/agreements'), api.req('/api/admin/broadcasters').catch(() => ({ broadcasters: [] }))]);
  state.stats = s.stats;
  state.agreements = a.agreements;
  const pending = a.agreements.filter((x) => x.status === 'payment_submitted');
  const testAccounts = (b.broadcasters || []).filter((x) => isTestAccount(x.name));
  const [settingsRes, usageRes] = await Promise.all([
    api.req('/api/admin/settings').catch(() => ({ settings: {} })),
    api.req('/api/admin/usage').catch(() => ({ usage: null }))
  ]);
  const cleanup = { retention_days: (settingsRes.settings || {}).retention_days || 7, usage: usageRes.usage };
  qs('#main').innerHTML = `
    <div class="head"><div><h1>نظرة عامة</h1><div class="sub">ملخص اليوم وحالة الطلبات</div></div></div>
    <div class="grid">
      <div class="stat"><div class="ico">◔</div><div class="n">${s.stats.broadcasters}</div><div class="l">مبثين (${s.stats.activeBroadcasters} متاح${s.stats.displayProfiles ? ` · ${s.stats.displayProfiles} إعلاني` : ''})</div></div>
      <div class="stat"><div class="ico">◔</div><div class="n">${s.stats.customers}</div><div class="l">عملاء</div></div>
      <div class="stat"><div class="ico">◔</div><div class="n">${s.stats.conversations}</div><div class="l">محادثات</div></div>
      <div class="stat"><div class="ico">◔</div><div class="n">${s.stats.receiptsPending}</div><div class="l">تحويلات بانتظار المراجعة</div></div>
      <div class="stat"><div class="ico">◔</div><div class="n">${s.stats.blocked}</div><div class="l">محاولات إرسال رقم</div></div>
      <div class="stat"><div class="ico">◔</div><div class="n">${s.stats.messages}</div><div class="l">رسائل</div></div>
    </div>
    <div class="card" style="margin-top:16px">
      <div class="row" style="justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap">
        <div style="flex:1;min-width:220px">
          <h3 style="font-size:16px">تنظيف المحادثات القديمة</h3>
          <div class="muted small" style="margin-top:4px">بيمسح الرسائل والتسجيلات الأقدم من المدة اللي تحت، ومعاها ملفاتها من التخزين. الباقي من المحادثة يفضل كسجل إن الشات حصل.</div>
        </div>
        <div class="row" style="gap:8px;align-items:flex-end">
          <div class="field" style="margin:0;width:130px"><label>مدة الاحتفاظ (أيام)</label><input class="input" id="retention" inputmode="numeric" value="${cleanup.retention_days || 7}"></div>
          <button class="btn" id="cleanup-btn" style="background:linear-gradient(180deg,#ef5350,#c62828);box-shadow:0 12px 22px -16px rgba(198,40,40,.95)">امسح القديم الآن</button>
        </div>
      </div>
      <div class="muted small" id="usage-line" style="margin-top:12px;padding-top:10px;border-top:1px solid var(--line)">${usageLine(cleanup.usage)}</div>
      <div id="cleanup-msg"></div>
    </div>
    ${testAccounts.length ? `<div class="notice bad" style="margin-top:16px">حسابات فحص لسه موجودة: <b>${testAccounts.map((x) => escapeHtml(x.name)).join(' · ')}</b> — تشيلها قبل الإطلاق.</div>` : ''}
    <div id="action-msg"></div>
    <div class="section"><h3>بانتظار المراجعة</h3><span class="count">${pending.length}</span></div>
    ${pending.length ? pending.map(transferCard).join('') : `<div class="empty">ما في تحويلات بانتظار المراجعة.</div>`}
  `;
  wireTransferActions();
  wireCleanup(cleanup);
}

// one compact line: how much the database and the files take, against the free tiers
function usageLine(usage) {
  if (!usage) return '';
  const mb = (bytes) => bytes == null ? '—' : (bytes >= 1024 * 1024 * 1024 ? (bytes / 1024 / 1024 / 1024).toFixed(2) + ' جيجا' : (bytes / 1024 / 1024).toFixed(1) + ' ميجا');
  const dbLimit = mb(usage.limits.database);
  const fileLimit = mb(usage.limits.files);
  return `الداتابيز: <b>${mb(usage.databaseBytes)}</b> من ${dbLimit} · الملفات: <b>${mb(usage.filesBytes)}</b> من ${fileLimit}`;
}

function wireCleanup(cleanup) {
  const input = qs('#retention');
  const msg = qs('#cleanup-msg');
  input.onchange = async () => {
    try {
      const days = Number(input.value);
      await api.req('/api/admin/settings', { method: 'POST', body: { retention_days: days } });
      msg.innerHTML = `<div class="notice ok" style="margin-top:10px">المدة اتحفظت: ${days} يوم.</div>`;
      setTimeout(() => { const m = qs('#cleanup-msg'); if (m) m.innerHTML = ''; }, 2500);
    } catch (err) {
      msg.innerHTML = `<div class="notice bad" style="margin-top:10px">${escapeHtml(err.message)}</div>`;
    }
  };
  // two presses: the first arms the button, the second deletes
  const btn = qs('#cleanup-btn');
  let armed = null;
  btn.onclick = async () => {
    if (!armed) {
      const days = Number(input.value) || cleanup.retention_days || 7;
      armed = setTimeout(() => { armed = null; btn.textContent = 'امسح القديم الآن'; btn.style.opacity = 1; }, 5000);
      btn.textContent = `متأكد؟ كل حاجة أقدم من ${days} يوم`;
      btn.style.opacity = 0.85;
      return;
    }
    clearTimeout(armed); armed = null;
    btn.disabled = true;
    try {
      const res = await api.req('/api/admin/cleanup', { method: 'POST' });
      msg.innerHTML = `<div class="notice ok" style="margin-top:10px">${escapeHtml(res.message)}</div>`;
      const fresh = await api.req('/api/admin/usage');
      const line = qs('#usage-line');
      if (line) line.innerHTML = usageLine(fresh.usage);
    } catch (err) {
      msg.innerHTML = `<div class="notice bad" style="margin-top:10px">${escapeHtml(err.message)}</div>`;
    }
    btn.disabled = false;
    btn.textContent = 'امسح القديم الآن';
    btn.style.opacity = 1;
  };
}

// accounts made for testing: flagged in the panel so they get removed before launch
function isTestAccount(name) {
  return /فحص|تجريبي|بروفايل تجريبي/.test(String(name || ''));
}

function transferCard(a) {
  const badge = {
    awaiting_payment: ['off', 'ما اتبعت'],
    payment_submitted: ['warn', 'بانتظار المراجعة'],
    approved: ['on', 'المبلغ وصل'],
    call_enabled: ['on', 'المكالمة مشغلة'],
    rejected: ['bad', 'مرفوض'],
    completed: ['off', 'منتهية']
  }[a.status] || ['off', a.status];
  return `
    <div class="transfer" data-agreement="${a.id}">
      <div class="top">
        <strong>${escapeHtml(a.reference)}</strong>
        <span class="badge ${badge[0]}">${badge[1]}</span>
        <div class="spacer"></div>
        <span class="muted small">${timeLabel(a.submittedAt || a.createdAt)}</span>
      </div>
      <div class="cols">
        <div><span>العميل</span>${escapeHtml(a.customerName)}</div>
        <div><span>المبث</span>${escapeHtml(a.broadcasterName)}</div>
        <div><span>المدة</span>${a.minutes} دقيقة</div>
        <div><span>المبلغ</span><b>${money(a.total, a.currency)}</b></div>
        <div><span>طريقة التحويل</span>${escapeHtml(a.transferMethodName || a.transferMethod || '—')}</div>
        <div><span>رقم العملية</span><b style="direction:ltr;display:inline-block">${escapeHtml(a.transactionRef || '—')}</b></div>
        <div><span>المتبقي من الدقايق</span>${Math.floor((a.remainingSeconds || 0) / 60)}:${String((a.remainingSeconds || 0) % 60).padStart(2, '0')}</div>
      </div>
      <div class="actions" style="margin-top:12px">
        ${a.status === 'payment_submitted' ? `<button class="btn sm" data-approve="${a.id}">تأكيد وصول المبلغ</button>` : ''}
        ${a.status === 'payment_submitted' ? `<button class="btn sm line" data-reject="${a.id}">رفض</button>` : ''}
        ${a.status === 'approved' ? `<button class="btn sm accent" data-enable="${a.id}">تشغيل المكالمة</button>` : ''}
        ${a.status === 'call_enabled' ? `<a class="btn sm accent" href="/shared/call.html?agreement=${a.id}&role=admin" target="_blank" rel="noopener">مراقبة المكالمة</a>` : ''}
        ${a.status === 'call_enabled' ? `<button class="btn sm line" data-disable="${a.id}">إيقاف المكالمة</button>` : ''}
      </div>
    </div>`;
}

// every press that fails says why, in place, instead of looking like nothing happened
function actionError(err) {
  const box = qs('#action-msg');
  if (box) {
    box.innerHTML = `<div class="notice bad" style="margin:10px 0">${escapeHtml(err.message || 'ما قدرنا ننفذ الطلب')}</div>`;
    box.scrollIntoView({ block: 'center' });
  }
}

function wireTransferActions() {
  qsa('[data-approve]').forEach((b) => b.onclick = async () => {
    if (!confirm('متأكد إن المبلغ وصل فعلاً؟')) return;
    b.disabled = true;
    try {
      await api.req(`/api/admin/agreements/${b.dataset.approve}/review`, { method: 'POST', body: { decision: 'approve' } });
      show(state.view);
    } catch (err) { actionError(err); b.disabled = false; }
  });
  qsa('[data-reject]').forEach((b) => b.onclick = async () => {
    const note = prompt('سبب الرفض (اختياري):') || '';
    b.disabled = true;
    try {
      await api.req(`/api/admin/agreements/${b.dataset.reject}/review`, { method: 'POST', body: { decision: 'reject', note } });
      show(state.view);
    } catch (err) { actionError(err); b.disabled = false; }
  });
  qsa('[data-enable]').forEach((b) => b.onclick = async () => {
    b.disabled = true;
    try {
      await api.req(`/api/admin/agreements/${b.dataset.enable}/enable-call`, { method: 'POST', body: { enabled: true } });
      show(state.view);
    } catch (err) { actionError(err); b.disabled = false; }
  });
  qsa('[data-disable]').forEach((b) => b.onclick = async () => {
    await api.req(`/api/admin/agreements/${b.dataset.disable}/enable-call`, { method: 'POST', body: { enabled: false } });
    show(state.view);
  });
}

async function renderTransfers() {
  const a = await api.req('/api/admin/agreements');
  state.agreements = a.agreements;
  qs('#main').innerHTML = `
    <div class="head"><div><h1>التحويلات</h1><div class="sub">راجع التحويلات وأكّد وصول المبلغ قبل تشغيل المكالمة</div></div><div class="spacer"></div><span class="muted small">${a.agreements.length} طلب</span></div>
    <p class="muted small" style="margin-bottom:14px">أول ما تتأكد إن المبلغ وصل، اضغط «تأكيد وصول المبلغ». بعدها بس تقدر تشغل المكالمة.</p>
    ${a.agreements.length ? a.agreements.map(transferCard).join('') : `<div class="empty">ما في طلبات بعد.</div>`}
  `;
  wireTransferActions();
}

async function renderBroadcasters() {
  const data = await api.req('/api/admin/broadcasters');
  state.broadcasters = data.broadcasters;
  qs('#main').innerHTML = `
    <div class="head"><div><h1>المبثين</h1><div class="sub">أنشئ حسابات المبثين وسيرهم وأسعارهم</div></div><div class="spacer"></div><button class="btn" id="add">+ مبث جديد</button></div>
    <div class="tbl-wrap"><table>
      <thead><tr><th>الاسم</th><th>التلفون</th><th>السيرة</th><th>الباقات</th><th>التقييم</th><th>الحالة</th><th>محادثات</th><th></th></tr></thead>
      <tbody>
        ${data.broadcasters.map((b) => `
          <tr>
            <td><strong>${escapeHtml(b.name)}</strong>${b.displayOnly ? ' <span class="badge warn">إعلاني</span>' : ''}${isTestAccount(b.name) ? ' <span class="badge bad">حساب فحص</span>' : ''}</td>
            <td style="direction:ltr;text-align:right">${b.displayOnly ? '<span class="muted">—</span>' : escapeHtml(b.phone)}</td>
            <td style="max-width:320px"><div class="small muted" style="display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${escapeHtml(b.bio || '—')}</div></td>
            <td class="small">${(b.packages || []).map((p) => `${p.minutes}د · ${money(p.price, b.currency)}`).join('<br>') || '—'}</td>
            <td>${b.ratingCount ? `<span class="stars-mini">${'★'.repeat(Math.round(b.ratingAvg))}</span> <b>${b.ratingAvg}</b> <span class="muted tiny">(${b.ratingCount})</span>` : `<span class="muted tiny">—</span>`}</td>
            <td>${b.displayOnly ? `<span class="badge warn">${b.active ? 'ظاهر للإعلان' : 'إعلان موقوف'}</span>` : (b.active ? `<span class="badge on">متاح</span>` : `<span class="badge off">موقوف</span>`)}</td>
            <td>${b.conversations}</td>
            <td class="actions">
              <button class="btn sm line" data-edit="${b.id}">تعديل</button>
              <button class="btn sm ${b.active ? 'line' : 'ghost'}" data-toggle="${b.id}">${b.active ? 'إيقاف' : 'تشغيل'}</button>
            </td>
          </tr>`).join('')}
      </tbody>
    </table></div>`;
  qs('#add').onclick = () => broadcasterModal(null);
  qsa('[data-edit]').forEach((b) => b.onclick = () => broadcasterModal(Number(b.dataset.edit)));
  qsa('[data-toggle]').forEach((b) => b.onclick = async () => {
    const row = state.broadcasters.find((x) => x.id === Number(b.dataset.toggle));
    await api.req(`/api/admin/broadcasters/${row.id}`, { method: 'PATCH', body: { active: !row.active } });
    renderBroadcasters();
  });
}

function broadcasterModal(id, prefill = null) {
  const b = id ? state.broadcasters.find((x) => x.id === id) : (prefill ? { ...prefill, active: true, packages: [] } : null);
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `
    <div class="modal">
      <h3 style="margin-bottom:14px">${id ? 'تعديل مبث' : 'مبث جديد'}</h3>
      <div class="field"><label>الاسم</label><input class="input" id="m-name" value="${b ? escapeHtml(b.name) : ''}"></div>
      <div class="field"><label>رقم التلفون (للدخول — اختياري لو بروفايل إعلاني)</label><input class="input" id="m-phone" inputmode="tel" value="${b && !b.displayOnly ? escapeHtml(b.phone) : ''}" placeholder="اتركه فاضي للبروفايل الإعلاني"></div>
      <div class="field"><label>السيرة (CV)</label><textarea class="input" id="m-bio" rows="5">${b ? escapeHtml(b.bio) : ''}</textarea></div>
      <label class="chk-line"><input type="checkbox" id="m-display" ${b && b.displayOnly ? 'checked' : ''}> <span><b>بروفايل إعلاني</b> — يظهر للعملاء في القايمة للعرض بس، وما حد يقدر يعمل معاه محادثة ولا يدفع ولا يتصل. بدون باقات.</span></label>
      <div class="row" style="gap:12px">
        <div class="field" id="m-pkg-field" style="flex:2"><label>الباقات (المدة والسعر بالجنيه)</label><div id="m-pkgs"></div><button class="btn sm ghost" id="m-add-pkg" type="button">+ باقة</button></div>
        <div class="field" style="flex:1"><label>الحالة</label>
          <select class="input" id="m-active"><option value="1" ${!b || b.active ? 'selected' : ''}>متاح</option><option value="0" ${b && !b.active ? 'selected' : ''}>موقوف</option></select>
        </div>
      </div>
      <div class="field"><label>${id ? 'كلمة سر جديدة (اختياري)' : 'كلمة السر (اختياري — بنولدها)'}</label><input class="input" id="m-pass" placeholder="اتركه فاضي"></div>
      <div id="m-msg"></div>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:8px">
        <button class="btn line" id="m-cancel">إلغاء</button>
        <button class="btn" id="m-save">حفظ</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  let pkgs = (b && b.packages && b.packages.length ? b.packages : [{ minutes: 15, price: 30000 }, { minutes: 30, price: 50000 }]).map((p) => ({ minutes: p.minutes, price: p.price }));
  function paintPkgs() {
    wrap.querySelector('#m-pkgs').innerHTML = pkgs.map((p, i) => `
      <div class="row" style="gap:8px;margin-bottom:8px">
        <input class="input" data-pk-min="${i}" inputmode="numeric" value="${p.minutes}" placeholder="دقيقة" style="width:90px">
        <input class="input" data-pk-price="${i}" inputmode="numeric" value="${p.price}" placeholder="السعر" style="flex:1">
        <button class="btn sm line" type="button" data-pk-del="${i}">حذف</button>
      </div>`).join('');
    wrap.querySelectorAll('[data-pk-min]').forEach((el) => el.oninput = () => { pkgs[Number(el.dataset.pkMin)].minutes = Number(el.value); });
    wrap.querySelectorAll('[data-pk-price]').forEach((el) => el.oninput = () => { pkgs[Number(el.dataset.pkPrice)].price = Number(el.value); });
    wrap.querySelectorAll('[data-pk-del]').forEach((el) => el.onclick = () => { pkgs.splice(Number(el.dataset.pkDel), 1); paintPkgs(); });
  }
  paintPkgs();
  wrap.querySelector('#m-add-pkg').onclick = () => { pkgs.push({ minutes: 60, price: 90000 }); paintPkgs(); };
  // an advertising profile has no packages: hide the block so the form matches what is saved
  const paintDisplay = () => {
    const on = wrap.querySelector('#m-display').checked;
    wrap.querySelector('#m-pkg-field').style.display = on ? 'none' : '';
    wrap.querySelector('#m-pass').closest('.field').style.display = on ? 'none' : '';
  };
  wrap.querySelector('#m-display').onchange = paintDisplay;
  paintDisplay();
  wrap.querySelector('#m-cancel').onclick = () => wrap.remove();
  wrap.addEventListener('click', (e) => { if (e.target === wrap) wrap.remove(); });
  wrap.querySelector('#m-save').onclick = async () => {
    const body = {
      name: wrap.querySelector('#m-name').value.trim(),
      phone: wrap.querySelector('#m-phone').value.trim(),
      bio: wrap.querySelector('#m-bio').value.trim(),
      packages: pkgs.filter((p) => p.minutes > 0 && p.price > 0),
      active: wrap.querySelector('#m-active').value === '1',
      display_only: wrap.querySelector('#m-display').checked
    };
    const pass = wrap.querySelector('#m-pass').value.trim();
    if (pass) body.password = pass;
    try {
      const res = id
        ? await api.req(`/api/admin/broadcasters/${id}`, { method: 'PATCH', body })
        : await api.req('/api/admin/broadcasters', { method: 'POST', body });
      if (res.password) {
        wrap.querySelector('#m-msg').innerHTML = `<div class="notice ok" style="margin-bottom:10px">كلمة السر: <b style="direction:ltr;display:inline-block">${escapeHtml(res.password)}</b> — ابعتا للمبث.</div>`;
        setTimeout(() => { wrap.remove(); renderBroadcasters(); }, 4000);
      } else { wrap.remove(); renderBroadcasters(); }
    } catch (err) {
      wrap.querySelector('#m-msg').innerHTML = `<div class="notice bad" style="margin-bottom:10px">${escapeHtml(err.message)}</div>`;
    }
  };
}

async function renderCustomers() {
  const data = await api.req('/api/admin/customers');
  state.customers = data.customers;
  qs('#main').innerHTML = `
    <div class="head"><h1>العملاء</h1><div class="spacer"></div><span class="muted small">${data.customers.length}</span></div>
    <div class="tbl-wrap"><table><thead><tr><th>الاسم</th><th>التلفون</th><th>الحالة</th><th>محادثات</th><th>أجهزة</th><th>تاريخ التسجيل</th><th></th></tr></thead><tbody>
      ${data.customers.map((c) => `<tr>
        <td><strong>${escapeHtml(c.name)}</strong></td>
        <td style="direction:ltr;text-align:right">${escapeHtml(c.phone)}</td>
        <td>${c.blocked ? `<span class="badge bad">محظور</span>` : `<span class="badge on">عادي</span>`}${c.blocked && c.blockedReason ? `<div class="muted small">${escapeHtml(c.blockedReason)}</div>` : ''}</td>
        <td>${c.conversations}</td>
        <td>${c.devices || 0}</td>
        <td class="muted small">${c.createdAt}</td>
        <td>${c.blocked ? `<button class="btn sm line" data-unblock="${c.id}">إلغاء الحظر</button>` : `<button class="btn sm line danger" data-block="${c.id}">حظر</button>`}</td>
      </tr>`).join('')}
    </tbody></table></div>`;
  qsa('[data-block]').forEach((b) => b.onclick = async () => {
    const reason = prompt('سبب الحظر (اختياري):') || '';
    await api.req(`/api/admin/customers/${b.dataset.block}/block`, { method: 'POST', body: { reason } });
    renderCustomers();
  });
  qsa('[data-unblock]').forEach((b) => b.onclick = async () => {
    await api.req(`/api/admin/customers/${b.dataset.unblock}/unblock`, { method: 'POST', body: {} });
    renderCustomers();
  });
}

async function renderConversations() {
  const data = await api.req('/api/admin/conversations');
  state.conversations = data.conversations;
  qs('#main').innerHTML = `
    <div class="head"><h1>المحادثات</h1><div class="spacer"></div><span class="muted small">${data.conversations.length}</span></div>
    <div class="tbl-wrap"><table><thead><tr><th>العميل</th><th>المبث</th><th>آخر رسالة</th><th>رسائل</th><th>الطلب</th><th></th></tr></thead><tbody>
      ${data.conversations.map((c) => `<tr>
        <td><strong>${escapeHtml(c.customer?.name || '')}</strong></td>
        <td>${escapeHtml(c.broadcaster?.name || '')}</td>
        <td class="muted small" style="max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${c.lastMessage ? (c.lastMessage.kind === 'voice' ? 'تسجيل صوتي' : escapeHtml(c.lastMessage.body)) : '—'}</td>
        <td>${c.messageCount}</td>
        <td>${c.agreement ? `<span class="badge ${['call_enabled', 'approved'].includes(c.agreement.status) ? 'on' : c.agreement.status === 'rejected' ? 'bad' : 'warn'}">${c.agreement.status}</span>` : '—'}</td>
        <td><button class="btn sm line" data-open="${c.id}">عرض</button></td>
      </tr>`).join('')}
    </tbody></table></div>
    <div id="transcript" style="margin-top:18px"></div>`;
  qsa('[data-open]').forEach((b) => b.onclick = () => showTranscript(Number(b.dataset.open)));
}

async function showTranscript(convId) {
  const data = await api.req(`/api/admin/conversations/${convId}/messages`);
  const box = qs('#transcript');
  box.innerHTML = `<div class="card"><h3 style="margin-bottom:10px;font-size:16px">نص المحادثة #${convId}</h3>
    ${data.messages.length ? data.messages.map((m) => `
      <div style="padding:8px 0;border-bottom:1px dashed var(--border)">
        <span class="badge ${m.senderRole === 'customer' ? 'warn' : 'on'}">${m.senderRole === 'customer' ? 'العميل' : 'المبث'}</span>
        <span style="margin:0 8px">${m.kind === 'voice' ? `<audio controls src="/api/voice/${m.id}" style="height:30px;vertical-align:middle"></audio>` : escapeHtml(m.body)}</span>
        <span class="muted tiny">${timeLabel(m.createdAt)}</span>
      </div>`).join('') : '<div class="empty">ما في رسائل.</div>'}
  </div>`;
  box.scrollIntoView({ behavior: 'smooth' });
}

async function renderRatings() {
  const data = await api.req('/api/admin/ratings');
  const rows = data.ratings || [];
  const avg = rows.length ? (rows.reduce((sum, r) => sum + r.stars, 0) / rows.length).toFixed(1) : '—';
  qs('#main').innerHTML = `
    <div class="head"><div><h1>التقييمات</h1><div class="sub">تقييم العملاء للمبثين بعد كل مكالمة</div></div><div class="spacer"></div><span class="muted small">${rows.length} تقييم · المتوسط ${avg}</span></div>
    ${rows.length ? `<div class="tbl-wrap"><table><thead><tr><th>المبث</th><th>العميل</th><th>النجوم</th><th>ملاحظة</th><th>الطلب</th><th>الوقت</th></tr></thead><tbody>
      ${rows.map((r) => `<tr>
        <td><strong>${escapeHtml(r.broadcasterName)}</strong></td>
        <td>${escapeHtml(r.customerName)}</td>
        <td><span class="stars-mini">${'★'.repeat(r.stars)}${'☆'.repeat(5 - r.stars)}</span></td>
        <td class="muted small" style="max-width:360px">${escapeHtml(r.comment || '—')}</td>
        <td class="muted tiny" style="direction:ltr;text-align:right">${escapeHtml(r.reference || '')}</td>
        <td class="muted tiny">${r.createdAt}</td>
      </tr>`).join('')}
    </tbody></table></div>` : `<div class="empty">ما في تقييمات بعد.</div>`}`;
}

async function renderSupervisors() {
  const data = await api.req('/api/admin/supervisors');
  qs('#main').innerHTML = `
    <div class="head"><h1>المشرفين</h1><div class="spacer"></div><button class="btn" id="add-sup">+ مشرف</button></div>
    <p class="muted small" style="margin-bottom:14px">المشرف بيدخل بنفس صفحة الدخول، ويشوف الطلبات بس: طلبات التسجيل وطلبات فك الحظر.</p>
    ${data.supervisors.length ? `<div class="tbl-wrap"><table><thead><tr><th>الاسم</th><th>اسم الدخول</th><th>الحالة</th><th>التاريخ</th><th></th></tr></thead><tbody>
      ${data.supervisors.map((v) => `<tr>
        <td><strong>${escapeHtml(v.name)}</strong></td>
        <td style="direction:ltr;text-align:right">${escapeHtml(v.username)}</td>
        <td>${v.active ? '<span class="badge on">شغال</span>' : '<span class="badge bad">موقوف</span>'}</td>
        <td class="muted small">${v.createdAt}</td>
        <td><button class="btn sm line" data-sup-toggle="${v.id}" data-active="${v.active ? 1 : 0}">${v.active ? 'إيقاف' : 'تشغيل'}</button></td>
      </tr>`).join('')}
    </tbody></table></div>` : `<div class="empty">ما في مشرفين بعد.</div>`}`;
  qsa('[data-sup-toggle]').forEach((b) => b.onclick = async () => {
    await api.req(`/api/admin/supervisors/${b.dataset.supToggle}`, { method: 'PATCH', body: { active: b.dataset.active !== '1' } });
    renderSupervisors();
  });
  qs('#add-sup').onclick = () => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = `
      <div class="modal">
        <h3 style="margin-bottom:14px">مشرف جديد</h3>
        <div class="field"><label>الاسم</label><input class="input" id="s-name" placeholder="اسم المشرف"></div>
        <div class="field"><label>اسم الدخول</label><input class="input" id="s-user" dir="ltr" placeholder="sara"></div>
        <div class="field"><label>كلمة السر</label><input class="input" id="s-pass" dir="ltr" placeholder="٦ حروف على الأقل"></div>
        <div id="s-msg"></div>
        <div class="row" style="justify-content:flex-end;gap:8px;margin-top:8px">
          <button class="btn line" id="s-cancel">إلغاء</button>
          <button class="btn" id="s-save">حفظ</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    wrap.querySelector('#s-cancel').onclick = () => wrap.remove();
    wrap.addEventListener('click', (e) => { if (e.target === wrap) wrap.remove(); });
    wrap.querySelector('#s-save').onclick = async () => {
      try {
        await api.req('/api/admin/supervisors', { method: 'POST', body: { name: wrap.querySelector('#s-name').value.trim(), username: wrap.querySelector('#s-user').value.trim(), password: wrap.querySelector('#s-pass').value } });
        wrap.remove(); renderSupervisors();
      } catch (err) {
        wrap.querySelector('#s-msg').innerHTML = `<div class="notice bad" style="margin-bottom:10px">${escapeHtml(err.message)}</div>`;
      }
    };
  };
}

async function renderRequests() {
  const data = await api.req('/api/admin/requests');
  const kindLabel = { broadcaster_application: 'طلب تسجيل كمبث', block_appeal: 'طلب فك حظر' };
  const newCount = data.requests.filter((r) => r.status === 'new').length;
  qs('#main').innerHTML = `
    <div class="head"><h1>الطلبات</h1><div class="spacer"></div><span class="muted small">${newCount} جديد من ${data.requests.length}</span></div>
    ${data.requests.length ? `<div class="tbl-wrap"><table><thead><tr><th>النوع</th><th>الاسم</th><th>التلفون</th><th>الرسالة</th><th>الوقت</th><th>الحالة</th><th></th></tr></thead><tbody>
      ${data.requests.map((r) => `<tr>
        <td><span class="badge ${r.kind === 'broadcaster_application' ? 'warn' : 'bad'}">${kindLabel[r.kind] || r.kind}</span></td>
        <td><strong>${escapeHtml(r.name)}</strong></td>
        <td style="direction:ltr;text-align:right">${escapeHtml(r.phone)}</td>
        <td class="muted small" style="max-width:380px">${escapeHtml(r.message)}</td>
        <td class="muted tiny">${r.createdAt}</td>
        <td>${r.status === 'new' ? '<span class="badge warn">جديد</span>' : r.status === 'handled' ? '<span class="badge on">تم</span>' : '<span class="badge bad">مرفوض</span>'}</td>
        <td style="white-space:nowrap">
          ${r.kind === 'broadcaster_application' ? `<button class="btn sm line" data-newbc="${r.id}">فتح حساب</button>` : ''}
          ${r.status === 'new' ? `<button class="btn sm line" data-done="${r.id}">تم</button>` : ''}
        </td>
      </tr>`).join('')}
    </tbody></table></div>` : `<div class="empty">ما في طلبات.</div>`}`;
  qsa('[data-done]').forEach((b) => b.onclick = async () => {
    await api.req(`/api/admin/requests/${b.dataset.done}`, { method: 'PATCH', body: { status: 'handled' } });
    renderRequests();
  });
  qsa('[data-newbc]').forEach((b) => b.onclick = () => {
    const r = data.requests.find((x) => x.id === Number(b.dataset.newbc));
    broadcasterModal(null, { name: r.name, phone: r.phone, bio: r.message });
  });
}

async function renderBlocked() {
  const data = await api.req('/api/admin/blocked');
  qs('#main').innerHTML = `
    <div class="head"><h1>محاولات إرسال أرقام</h1><div class="spacer"></div><span class="muted small">${data.blocked.length}</span></div>
    <p class="muted small" style="margin-bottom:14px">الرسائل دي ما وصلت للطرف التاني.</p>
    <div class="tbl-wrap"><table><thead><tr><th>المرسل</th><th>المحادثة</th><th>الرسالة</th><th>الوقت</th></tr></thead><tbody>
      ${data.blocked.map((b) => `<tr><td>${b.senderRole === 'customer' ? 'العميل' : 'المبث'} — ${escapeHtml(b.senderRole === 'customer' ? b.customerName : b.broadcasterName)}</td><td>#${b.conversationId}</td><td style="max-width:420px">${escapeHtml(b.body)}</td><td class="muted small">${b.createdAt}</td></tr>`).join('')}
    </tbody></table></div>`;
}

async function renderSettings() {
  const data = await api.req('/api/admin/settings');
  state.settings = data.settings;
  const s = data.settings;
  qs('#main').innerHTML = `
    <div class="head"><h1>الإعدادات</h1></div>
    <div class="card">
      <h3 style="font-size:16px;margin-bottom:10px">خطوة «موافق»</h3>
      <label class="list-item" style="margin-bottom:8px">
        <input type="radio" name="flow" value="confirm_then_pay" ${s.payment_flow === 'confirm_then_pay' ? 'checked' : ''}>
        <div><strong>بعد «موافق» يدفع العميل</strong><div class="muted small">المسار الحالي: مدة وسعر ← تحويل ← مراجعة ← تشغيل المكالمة</div></div>
      </label>
      <label class="list-item">
        <input type="radio" name="flow" value="call_first" ${s.payment_flow === 'call_first' ? 'checked' : ''}>
        <div><strong>المكالمة تبدا علطول بدون دفع</strong><div class="muted small">للتجربة الداخلية بس.</div></div>
      </label>
    </div>
    <div class="card">
      <h3 style="font-size:16px;margin-bottom:10px">طرق التحويل</h3>
      <div id="methods"></div>
      <button class="btn sm ghost" id="add-method" style="margin-top:8px">+ طريقة</button>
      <div class="field" style="margin-top:14px"><label>عملة الأسعار</label>
        <select class="input" id="currency">${['SDG', 'USD', 'EGP'].map((c) => `<option value="${c}" ${s.currency === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
      </div>
      <div class="field"><label>ملاحظة عامة للتحويل</label><input class="input" id="transfer_note" value="${escapeHtml(s.transfer_note || '')}"></div>
      <h3 style="font-size:16px;margin:18px 0 10px;padding-top:14px;border-top:1px solid var(--line)">التواصل وروابط السوشيال</h3>
      <div class="field"><label>رقم الدعم (زرار «الدعم» جوه التطبيق + واتساب العميل المحظور + طلبات المبثين)</label>
        <input class="input" id="support_phone" inputmode="tel" value="${escapeHtml(s.support_phone || '')}" placeholder="مثال: 0912345678">
        <div class="muted tiny" style="margin-top:6px">الرقم ده هو اللي بيظهر في شاشة الدعم جوه التطبيق، بواتساب وزر اتصال. لو فاضي، الشاشة بتقول «رقم الدعم قريباً». غيّره من هنا في أي وقت، بدون ما نعمل نسخة جديدة من التطبيق.</div>
      </div>
      <div class="field"><label>واتساب (قناة أو قروب — لينك كامل)</label><input class="input" id="social_whatsapp" dir="ltr" value="${escapeHtml(s.social_whatsapp || '')}" placeholder="https://wa.me/249xxxxxxxxx"><div class="muted tiny" style="margin-top:6px">أي أيقونة بدون لينك ما تظهرش للعميل. الأيقونات بتظهر تحت قايمة المبثين وفي شاشة الدعم.</div></div>
      <div class="field"><label>قروب فيسبوك</label><input class="input" id="social_facebook_group" dir="ltr" value="${escapeHtml(s.social_facebook_group || '')}" placeholder="https://facebook.com/groups/..."></div>
      <div class="field"><label>فيسبوك</label><input class="input" id="social_facebook" dir="ltr" value="${escapeHtml(s.social_facebook || '')}" placeholder="https://facebook.com/..."></div>
      <div class="field"><label>تيك توك</label><input class="input" id="social_tiktok" dir="ltr" value="${escapeHtml(s.social_tiktok || '')}" placeholder="https://tiktok.com/@..."></div>
      <div class="field"><label>يوتيوب</label><input class="input" id="social_youtube" dir="ltr" value="${escapeHtml(s.social_youtube || '')}" placeholder="https://youtube.com/@..."></div>
      <div class="field"><label>إنستقرام</label><input class="input" id="social_instagram" dir="ltr" value="${escapeHtml(s.social_instagram || '')}" placeholder="https://instagram.com/..."></div>
      <div class="field"><label>رابط فيديو الشرح (يوتيوب أو ملف mp4) — يظهر في صفحة /start</label>
        <input class="input" id="explainer_video" dir="ltr" value="${escapeHtml(s.explainer_video || '')}" placeholder="https://youtu.be/...">
        <div class="muted tiny" style="margin-top:6px">لو فاضي، الصفحة بتورّي مكان الفيديو مكتوب عليه «قريباً».</div>
      </div>
      <div id="save-msg"></div>
      <button class="btn" id="save-settings">حفظ</button>
    </div>`;
  let methods = (s.transfer_methods || []).slice();
  function paintMethods() {
    qs('#methods').innerHTML = methods.map((m, i) => `
      <div class="row" style="gap:8px;margin-bottom:8px">
        <input class="input" data-m-name="${i}" value="${escapeHtml(m.name)}" placeholder="الاسم" style="flex:1">
        <input class="input" data-m-number="${i}" value="${escapeHtml(m.number)}" placeholder="الرقم" style="flex:1.4;direction:ltr">
        <button class="btn sm line" data-m-del="${i}">حذف</button>
      </div>`).join('');
    qsa('[data-m-name]').forEach((el) => el.oninput = () => { methods[Number(el.dataset.mName)].name = el.value; });
    qsa('[data-m-number]').forEach((el) => el.oninput = () => { methods[Number(el.dataset.mNumber)].number = el.value; });
    qsa('[data-m-del]').forEach((el) => el.onclick = () => { methods.splice(Number(el.dataset.mDel), 1); paintMethods(); });
  }
  paintMethods();
  qs('#add-method').onclick = () => { methods.push({ id: `m${Date.now()}`, name: '', number: '', note: '' }); paintMethods(); };
  qs('#save-settings').onclick = async () => {
    const flow = root.querySelector('input[name="flow"]:checked').value;
    try {
      await api.req('/api/admin/settings', { method: 'POST', body: { payment_flow: flow, currency: qs('#currency').value, transfer_note: qs('#transfer_note').value, transfer_methods: methods, support_phone: qs('#support_phone').value.trim(), social_whatsapp: qs('#social_whatsapp').value.trim(), social_facebook_group: qs('#social_facebook_group').value.trim(), social_facebook: qs('#social_facebook').value.trim(), social_tiktok: qs('#social_tiktok').value.trim(), social_youtube: qs('#social_youtube').value.trim(), social_instagram: qs('#social_instagram').value.trim(), explainer_video: qs('#explainer_video').value.trim() } });
      qs('#save-msg').innerHTML = `<div class="notice ok" style="margin-bottom:10px">اتحفظ.</div>`;
      setTimeout(() => { const m = qs('#save-msg'); if (m) m.innerHTML = ''; }, 2500);
    } catch (err) {
      qs('#save-msg').innerHTML = `<div class="notice bad" style="margin-bottom:10px">${escapeHtml(err.message)}</div>`;
    }
  };
}

boot();
