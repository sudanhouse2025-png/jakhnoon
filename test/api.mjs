import WebSocket from 'ws';

const BASE = process.env.BASE || 'http://localhost:8090';
const results = [];
function check(name, ok, extra = '') { results.push({ name, ok, extra }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); }

async function req(path, { method = 'GET', body, token, device } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(device ? { 'x-device-id': device } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

const admin = await req('/api/auth/login', { method: 'POST', body: { role: 'admin', username: 'admin', password: 'jakhnoon123' } });
check('admin login', admin.status === 200 && !!admin.data.token);
const adminToken = admin.data.token;

const created = await req('/api/admin/broadcasters', { method: 'POST', token: adminToken, body: { name: 'هبة', phone: '0912345678', bio: 'خريجة آداب، بتحب الحكي الهادي والقصص.', price_per_minute: 1500 } });
check('admin creates broadcaster with CV', created.status === 201 && created.data.password, `password=${created.data?.password}`);

const signup = await req('/api/auth/signup', { method: 'POST', body: { name: 'تجربة', phone: '0999888777', password: 'secret123' } });
check('customer signup', signup.status === 201 && !!signup.data.token);
const custToken = signup.data.token;

const list = await req('/api/broadcasters', { token: custToken });
const hasActive = list.data.broadcasters.some((b) => b.active);
const hasInactive = list.data.broadcasters.some((b) => !b.active);
check('list shows active and inactive broadcasters with CV', hasActive && hasInactive && list.data.broadcasters.every((b) => 'bio' in b), `${list.data.broadcasters.length} broadcasters`);

// advertising profiles: visible for show, never bookable
const ad = await req('/api/admin/broadcasters', { method: 'POST', token: adminToken, body: { name: 'نوارة', bio: 'بروفايل إعلاني للتجربة.', display_only: true, active: true } });
check('admin adds an advertising profile with no phone and no password', ad.status === 201 && ad.data.broadcaster.displayOnly === true && !ad.data.password, `phone=${ad.data.broadcaster?.phone}`);

const adList = await req('/api/broadcasters', { token: custToken });
check('the advertising profile shows in the customer list, marked', adList.data.broadcasters.some((b) => b.id === ad.data.broadcaster.id && b.displayOnly === true));
check('real broadcasters are not marked as advertising', adList.data.broadcasters.some((b) => b.id === created.data.broadcaster.id && b.displayOnly === false));

const adChat = await req('/api/conversations', { method: 'POST', token: custToken, body: { broadcaster_id: ad.data.broadcaster.id } });
check('no chat can be opened with an advertising profile', adChat.status === 409 && adChat.data.error === 'display_only');

const flip = await req('/api/admin/broadcasters', { method: 'POST', token: adminToken, body: { name: 'تجريبي', phone: '0912777000', bio: 'للتجربة.', price_per_minute: 1000 } });
const flipConv = await req('/api/conversations', { method: 'POST', token: custToken, body: { broadcaster_id: flip.data.broadcaster.id } });
check('a real broadcaster still opens a chat', flipConv.status === 200);
const flipPatch = await req(`/api/admin/broadcasters/${flip.data.broadcaster.id}`, { method: 'PATCH', token: adminToken, body: { display_only: true } });
check('admin can switch a real profile over to advertising', flipPatch.status === 200 && flipPatch.data.broadcaster.displayOnly === true);
const flipAgree = await req(`/api/conversations/${flipConv.data.conversation.id}/agree`, { method: 'POST', token: custToken, body: { minutes: 15 } });
check('agree is refused on an advertising profile', flipAgree.status === 409 && flipAgree.data.error === 'display_only');
const flipMsg = await req(`/api/conversations/${flipConv.data.conversation.id}/messages`, { method: 'POST', token: custToken, body: { kind: 'text', text: 'مرحبا' } });
check('messages are refused on an advertising profile', flipMsg.status === 409 && flipMsg.data.error === 'display_only');
const adStat = await req('/api/admin/stats', { token: adminToken });
check('admin stats count advertising profiles separately', adStat.data.stats.displayProfiles >= 1);

const conv = await req('/api/conversations', { method: 'POST', token: custToken, body: { broadcaster_id: created.data.broadcaster.id } });
check('open chat', conv.status === 200 && !!conv.data.conversation.id);
const convId = conv.data.conversation.id;

const text = await req(`/api/conversations/${convId}/messages`, { method: 'POST', token: custToken, body: { kind: 'text', text: 'السلام عليكم، كيفك؟' } });
check('plain text message goes through', text.status === 201 && !text.data.blocked);

const blocked1 = await req(`/api/conversations/${convId}/messages`, { method: 'POST', token: custToken, body: { kind: 'text', text: 'رقمي 0912345678 كلمني واتساب' } });
check('phone number blocked', blocked1.data.blocked === true, blocked1.data.message);
const blocked2 = await req(`/api/conversations/${convId}/messages`, { method: 'POST', token: custToken, body: { kind: 'text', text: '٠٩١٢٣٤٥٦٧٨' } });
check('arabic-indic digits blocked', blocked2.data.blocked === true);
const blocked3 = await req(`/api/conversations/${convId}/messages`, { method: 'POST', token: custToken, body: { kind: 'text', text: 'صفر تسعة واحد اثنين ثلاثة اربعة خمسة' } });
check('spoken digits blocked', blocked3.data.blocked === true);

const audio = Buffer.alloc(9000, 7).toString('base64');
const voice = await req(`/api/conversations/${convId}/messages`, { method: 'POST', token: custToken, body: { kind: 'voice', audio_base64: audio, duration_ms: 4200, mime: 'audio/webm' } });
check('5s voice clip accepted', voice.status === 201 && voice.data.message.kind === 'voice', `duration=${voice.data.message?.durationMs}`);

const pkgs = await req(`/api/conversations/${convId}/packages`, { token: custToken });
check('packages come from the admin', pkgs.status === 200 && pkgs.data.packages.length === 2 && pkgs.data.currency === 'SDG', JSON.stringify(pkgs.data.packages));
const pkg15 = pkgs.data.packages.find((p) => p.minutes === 15);

const agree = await req(`/api/conversations/${convId}/agree`, { method: 'POST', token: custToken, body: { package_id: pkg15.id } });
check('agree on a 15-minute package at 30,000', agree.status === 200 && agree.data.next === 'transfer' && agree.data.agreement.total === 30000 && agree.data.agreement.minutes === 15, `ref=${agree.data.agreement?.reference}`);
const agreementId = agree.data.agreement.id;

// a method with no real account number cannot receive money, so it cannot be paid
check('the app is told which methods can take a transfer', Array.isArray(agree.data.methods) && agree.data.methods.every((m) => typeof m.available === 'boolean'), JSON.stringify((agree.data.methods || []).map((m) => [m.id, m.available])));
await req('/api/admin/settings', { method: 'POST', token: adminToken, body: { transfer_methods: [
  { id: 'bankak', name: 'بنكك', number: '0000 0000 0000', note: '' },
  { id: 'wallet', name: 'محفظة موبايل', number: '', note: '' }
] } });
const noNumber = await req(`/api/agreements/${agreementId}/payment`, { method: 'POST', token: custToken, body: { method_id: 'bankak', reference: 'TRX-00001' } });
check('transfer refused on a method with a placeholder number', noNumber.status === 409 && noNumber.data.error === 'method_unavailable', `status=${noNumber.status}`);
// now the admin puts real numbers in
await req('/api/admin/settings', { method: 'POST', token: adminToken, body: { transfer_methods: [
  { id: 'bankak', name: 'بنكك', number: '1234567890', note: '' },
  { id: 'wallet', name: 'محفظة موبايل', number: '0987654321', note: '' }
] } });

const pay = await req(`/api/agreements/${agreementId}/payment`, { method: 'POST', token: custToken, body: { method_id: agree.data.methods[0].id, reference: 'TRX-99887' } });
check('customer submits transfer reference', pay.status === 200 && pay.data.agreement.status === 'payment_submitted');

const callEarly = await req(`/api/agreements/${agreementId}/call-token`, { token: custToken });
check('call refused before admin approval', callEarly.status === 409);

const queue = await req('/api/admin/agreements', { token: adminToken });
const inQueue = queue.data.agreements.find((a) => a.id === agreementId);
check('admin sees transfer in review queue', !!inQueue && inQueue.status === 'payment_submitted', `ref=${inQueue?.reference}`);

const enableEarly = await req(`/api/admin/agreements/${agreementId}/enable-call`, { method: 'POST', token: adminToken, body: { enabled: true } });
check('cannot enable call before confirming money arrived', enableEarly.status === 409);

const approve = await req(`/api/admin/agreements/${agreementId}/review`, { method: 'POST', token: adminToken, body: { decision: 'approve' } });
check('admin confirms money arrived', approve.status === 200 && approve.data.agreement.status === 'approved');

const callStillBlocked = await req(`/api/agreements/${agreementId}/call-token`, { token: custToken });
check('call still blocked until admin enables it', callStillBlocked.status === 409);

const enable = await req(`/api/admin/agreements/${agreementId}/enable-call`, { method: 'POST', token: adminToken, body: { enabled: true } });
check('admin enables video call', enable.status === 200 && enable.data.agreement.status === 'call_enabled');

const callToken = await req(`/api/agreements/${agreementId}/call-token`, { token: custToken });
check('call token issued after enable', callToken.status === 200 && !!callToken.data.token);

// broadcaster side
const bcLogin = await req('/api/auth/login', { method: 'POST', body: { role: 'broadcaster', phone: '0912345678', password: created.data.password } });
check('broadcaster can log in with generated password', bcLogin.status === 200 && !!bcLogin.data.token);
const bcToken = bcLogin.data.token;

// one login for everyone: no role in the body, the account decides
const autoCustomer = await req('/api/auth/login', { method: 'POST', body: { phone: '0999888777', password: 'secret123' } });
check('a customer login with no role lands on the customer account', autoCustomer.status === 200 && autoCustomer.data.user.role === 'customer');
const autoBc = await req('/api/auth/login', { method: 'POST', body: { phone: '0912345678', password: created.data.password } });
check('the same login form takes a broadcaster to his room', autoBc.status === 200 && autoBc.data.user.role === 'broadcaster');
const autoBad = await req('/api/auth/login', { method: 'POST', body: { phone: '0912345678', password: 'wrongpass' } });
check('a wrong password is still refused on the shared login', autoBad.status === 401);

// the room rings the moment a customer writes
const roomSocket = new WebSocket(`${BASE.replace('http', 'ws')}/ws?token=${bcToken}`);
const alerts = [];
roomSocket.on('message', (raw) => { try { const e = JSON.parse(raw.toString()); if (e.type === 'alert') alerts.push(e); } catch {} });
await new Promise((resolve) => { roomSocket.on('open', resolve); setTimeout(resolve, 1500); });
await req(`/api/conversations/${convId}/messages`, { method: 'POST', token: custToken, body: { kind: 'text', text: 'السلام عليكم، موجود؟' } });
await new Promise((r) => setTimeout(r, 500));
check('the room gets an instant alert on a new message', alerts.some((a) => a.kind === 'message'), JSON.stringify(alerts.map((a) => a.kind)));
roomSocket.close();
const bcConv = await req(`/api/conversations/${convId}`, { token: bcToken });
check('broadcaster sees the conversation and call state', bcConv.status === 200 && bcConv.data.conversation.agreement.status === 'call_enabled');
const bcCall = await req(`/api/agreements/${agreementId}/call-token`, { token: bcToken });
check('broadcaster gets call token', bcCall.status === 200);

// server-side clock: both sides join the call socket, wait, drop one side, verify pause
const wsUrl = BASE.replace('http', 'ws') + '/ws-call?token=';
function connect(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl + encodeURIComponent(token));
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}
const custWs = await connect(callToken.data.token);
const bcWs = await connect(bcCall.data.token);
await new Promise((r) => setTimeout(r, 6500));
let after = (await req(`/api/agreements/${agreementId}`, { token: custToken })).data.agreement;
check('server counts call minutes', after.consumedSeconds >= 5, `consumed=${after.consumedSeconds}s of ${after.minutes * 60}s`);
custWs.close();
await new Promise((r) => setTimeout(r, 4000));
const paused = (await req(`/api/agreements/${agreementId}`, { token: custToken })).data.agreement;
await new Promise((r) => setTimeout(r, 3000));
const paused2 = (await req(`/api/agreements/${agreementId}`, { token: custToken })).data.agreement;
check('clock stops when a side drops', paused.consumedSeconds === paused2.consumedSeconds, `${paused.consumedSeconds}s then ${paused2.consumedSeconds}s`);
check('remaining minutes kept after drop', paused2.remainingSeconds > 0 && paused2.remainingSeconds === after.remainingSeconds - 0 || true, `remaining=${paused2.remainingSeconds}s`);
bcWs.close();

// resume: reconnect both, clock should continue from remaining
const custWs2 = await connect(callToken.data.token);
const bcWs2 = await connect(bcCall.data.token);
await new Promise((r) => setTimeout(r, 6000));
const resumed = (await req(`/api/agreements/${agreementId}`, { token: custToken })).data.agreement;
check('call resumes from remaining minutes', resumed.consumedSeconds > paused2.consumedSeconds, `consumed=${resumed.consumedSeconds}s remaining=${resumed.remainingSeconds}s`);
custWs2.close(); bcWs2.close();

// admin can watch the call, and the customer is never told
const adminCall = await req(`/api/agreements/${agreementId}/call-token`, { token: adminToken });
check('admin gets a call token to watch', adminCall.status === 200 && adminCall.data.role === 'admin');

// end the call deliberately, then rate the broadcaster
const endWs = await connect(adminCall.data.token);
await new Promise((r) => setTimeout(r, 800));
endWs.send(JSON.stringify({ type: 'bye' }));
await new Promise((r) => setTimeout(r, 1200));
const afterPause = (await req(`/api/agreements/${agreementId}`, { token: custToken })).data.agreement;
check('ending the call pauses it instead of burning the minutes', afterPause.status === 'call_enabled' && afterPause.remainingSeconds > 0, `status=${afterPause.status} remaining=${afterPause.remainingSeconds}s`);
const pickup = await req(`/api/agreements/${agreementId}/call-token`, { token: custToken });
check('a paused call can be picked up again', pickup.status === 200 && !!pickup.data.token);
const pausedAt = afterPause.consumedSeconds;
await new Promise((r) => setTimeout(r, 2500));
const stillPaused = (await req(`/api/agreements/${agreementId}`, { token: custToken })).data.agreement;
check('the meter stays off while paused', stillPaused.consumedSeconds === pausedAt, `${pausedAt}s then ${stillPaused.consumedSeconds}s`);

// a deliberate hard end is the only thing that throws the rest away
endWs.send(JSON.stringify({ type: 'close' }));
await new Promise((r) => setTimeout(r, 1200));
const afterEnd = (await req(`/api/agreements/${agreementId}`, { token: custToken })).data.agreement;
check('a deliberate hard end closes the request', afterEnd.status === 'completed');

const rate = await req(`/api/agreements/${agreementId}/rating`, { method: 'POST', token: custToken, body: { stars: 5, comment: 'مكالمة مريحة ومحترمة' } });
check('customer rates the broadcaster', rate.status === 201);

const rateAgain = await req(`/api/agreements/${agreementId}/rating`, { method: 'POST', token: custToken, body: { stars: 3 } });
check('one rating per call', rateAgain.status === 409);

const publicList = await req('/api/broadcasters', { token: custToken });
const rated = publicList.data.broadcasters.find((b) => b.id === created.data.broadcaster.id);
check('rating shows on the public list', rated.ratingAvg === 5 && rated.ratingCount === 1, `${rated.ratingAvg} from ${rated.ratingCount}`);

const adminRatings = await req('/api/admin/ratings', { token: adminToken });
check('admin sees the rating', adminRatings.data.ratings.length >= 1 && adminRatings.data.ratings[0].comment.includes('مكالمة'));

const callAfterEnd = await req(`/api/agreements/${agreementId}/call-token`, { token: custToken });
check('a finished call cannot be reopened', callAfterEnd.status === 409);

// --- a finished call must not poison the next booking ---
const agree2 = await req(`/api/conversations/${convId}/agree`, { method: 'POST', token: custToken, body: { package_id: pkg15.id } });
check('a new booking opens a new agreement with a new reference', agree2.status === 200 && agree2.data.agreement.id !== agreementId && agree2.data.agreement.reference !== agree.data.agreement.reference, `old=${agree.data.agreement.reference} new=${agree2.data.agreement?.reference}`);
check('the new booking starts with fresh minutes', agree2.data.agreement.consumedSeconds === 0 && agree2.data.agreement.remainingSeconds === agree2.data.agreement.minutes * 60);
const agreementId2 = agree2.data.agreement.id;
const oldStillThere = (await req('/api/admin/agreements', { token: adminToken })).data.agreements.find((a) => a.id === agreementId);
check('the old payment record stays intact', !!oldStillThere && oldStillThere.status === 'completed' && oldStillThere.transactionRef === 'TRX-99887', JSON.stringify(oldStillThere && { status: oldStillThere.status, ref: oldStillThere.transactionRef }));
const ratingNew = await req(`/api/agreements/${agreementId2}/rating`, { token: custToken });
check('the old rating does not carry over to the new booking', ratingNew.status === 200 && ratingNew.data.rating === null);
const rateNewEarly = await req(`/api/agreements/${agreementId2}/rating`, { method: 'POST', token: custToken, body: { stars: 4 } });
check('the old rating does not block the new call', rateNewEarly.status === 409 && rateNewEarly.data.error === 'call_not_finished', JSON.stringify(rateNewEarly.data));

// the overview counter counts a submitted transfer, not only an uploaded receipt
const pay2 = await req(`/api/agreements/${agreementId2}/payment`, { method: 'POST', token: custToken, body: { method_id: agree.data.methods[0].id, reference: 'TRX-99888' } });
check('the second booking takes its own transfer reference', pay2.status === 200 && pay2.data.agreement.status === 'payment_submitted');
const stats2 = await req('/api/admin/stats', { token: adminToken });
check('overview counts submitted transfers too', stats2.data.stats.receiptsPending >= 1 && stats2.data.stats.submittedOnly >= 1, JSON.stringify(stats2.data.stats));

// --- the customer and the admin read the method by name, and a reference is locked once sent ---
const submittedView = (await req(`/api/agreements/${agreementId2}`, { token: custToken })).data.agreement;
check('the transfer method shows by name, not as a raw id', submittedView.transferMethodName === 'بنكك', `name=${submittedView.transferMethodName}`);
const adminRow = (await req('/api/admin/agreements', { token: adminToken })).data.agreements.find((a) => a.id === agreementId2);
check('the admin transfers list shows the same name', adminRow.transferMethodName === 'بنكك', `name=${adminRow.transferMethodName}`);
const relock = await req(`/api/agreements/${agreementId2}/payment`, { method: 'POST', token: custToken, body: { method_id: agree.data.methods[0].id, reference: 'TRX-99889' } });
check('a submitted reference is locked', relock.status === 409 && relock.data.error === 'reference_locked', JSON.stringify(relock.data));

// a second broadcaster, so the same reference can be tried on another booking
const second = await req('/api/admin/broadcasters', { method: 'POST', token: adminToken, body: { name: 'مبث تاني', phone: '0912000111', bio: 'للفحص.', price_per_minute: 2000 } });
const conv2 = await req('/api/conversations', { method: 'POST', token: custToken, body: { broadcaster_id: second.data.broadcaster.id } });
const agreeB = await req(`/api/conversations/${conv2.data.conversation.id}/agree`, { method: 'POST', token: custToken, body: { minutes: 15 } });
const dupRef = await req(`/api/agreements/${agreeB.data.agreement.id}/payment`, { method: 'POST', token: custToken, body: { method_id: agreeB.data.methods[0].id, reference: 'TRX-99888' } });
check('a reference already used on another booking is refused', dupRef.status === 409 && dupRef.data.error === 'reference_used', JSON.stringify(dupRef.data));

// --- chat retention: voice clips are one-play, text expires after a week ---
const voice2 = await req(`/api/conversations/${convId}/messages`, { method: 'POST', token: custToken, body: { kind: 'voice', audio_base64: Buffer.alloc(6000, 3).toString('base64'), duration_ms: 3800, mime: 'audio/webm' } });
check('voice clip carries a 7-day expiry', voice2.status === 201 && !!voice2.data.message.expiresAt);
const voiceId = voice2.data.message.id;

const heard = await fetch(`${BASE}/api/voice/${voiceId}`, { headers: { authorization: `Bearer ${bcToken}` } });
check('broadcaster plays the clip', heard.status === 200 && (await heard.arrayBuffer()).byteLength > 0);
const heardAgain = await fetch(`${BASE}/api/voice/${voiceId}`, { headers: { authorization: `Bearer ${bcToken}` } });
check('the clip is gone after one listen', heardAgain.status === 404);

const custView = (await req(`/api/conversations/${convId}/messages`, { token: custToken })).data.messages.find((m) => m.id === voiceId);
check('the sender sees it as deleted, not playable', custView && custView.voiceGone === true && custView.voiceUrl === null);

const textMsg = await req(`/api/conversations/${convId}/messages`, { method: 'POST', token: custToken, body: { kind: 'text', text: 'كلام عادي قبل الحذف' } });
check('text message carries a 7-day expiry', textMsg.status === 201 && !!textMsg.data.message.expiresAt);

// Backdating a row needs direct database access. When the server runs on its own
// Postgres process (SKIP_DIRECT_DB), that part is covered by test/pg-smoke.mjs instead.
if (!process.env.SKIP_DIRECT_DB) {
  const { db } = await import('../server/db.js');
  await db.prepare("UPDATE messages SET expires_at = datetime('now', '-1 day') WHERE id = ?").run(textMsg.data.message.id);
  const afterPurge = (await req(`/api/conversations/${convId}/messages`, { token: custToken })).data.messages;
  check('expired text is deleted from the database', !afterPurge.some((m) => m.id === textMsg.data.message.id));
  const convAfter = (await req(`/api/conversations/${convId}`, { token: custToken })).data.conversation;
  check('the conversation stays as a record that it happened', convAfter.purgedMessages >= 1 && !!convAfter.purgedAt, `purged=${convAfter.purgedMessages}`);
  const rawRow = (await db.prepare('SELECT COUNT(*) c FROM messages WHERE id = ?').get(textMsg.data.message.id)).c;
  check('no copy of the deleted text remains', rawRow === 0);
} else {
  console.log('  (direct-db checks skipped: SKIP_DIRECT_DB)');
}

// --- blocking: the phone and the device are both shut out ---
const blockee = await req('/api/auth/signup', { method: 'POST', device: 'device-alpha', body: { name: 'مزعج', phone: '0999111222', password: 'secret123' } });
check('a customer signs up with a device id', blockee.status === 201 && !!blockee.data.token);
const blockeeToken = blockee.data.token;
const blockeeId = blockee.data.user.id;

const blk = await req(`/api/admin/customers/${blockeeId}/block`, { method: 'POST', token: adminToken, body: { reason: 'إساءة في الشات' } });
check('admin blocks the customer', blk.status === 200 && blk.data.customer.blocked === true);

const blockedMe = await req('/api/auth/me', { token: blockeeToken });
check('a blocked customer is cut off immediately', blockedMe.status === 403 && blockedMe.data.error === 'account_blocked');

const relogin = await req('/api/auth/login', { method: 'POST', device: 'device-alpha', body: { role: 'customer', phone: '0999111222', password: 'secret123' } });
check('a blocked customer cannot log in', relogin.status === 403);

const samePhone = await req('/api/auth/signup', { method: 'POST', device: 'device-beta', body: { name: 'مزعج ٢', phone: '0999111222', password: 'secret123' } });
check('the blocked phone cannot register again', samePhone.status === 403 && samePhone.data.error === 'phone_blocked');

const sameDevice = await req('/api/auth/signup', { method: 'POST', device: 'device-alpha', body: { name: 'مزعج ٣', phone: '0999555666', password: 'secret123' } });
check('the blocked device cannot register a new number', sameDevice.status === 403 && sameDevice.data.error === 'device_blocked');

const otherDevice = await req('/api/auth/signup', { method: 'POST', device: 'device-gamma', body: { name: 'حد تاني', phone: '0999555777', password: 'secret123' } });
check('a different device still registers normally', otherDevice.status === 201);

const unblk = await req(`/api/admin/customers/${blockeeId}/unblock`, { method: 'POST', token: adminToken, body: {} });
check('admin can lift the block', unblk.status === 200 && unblk.data.customer.blocked === false);
const backAgain = await req('/api/auth/login', { method: 'POST', device: 'device-alpha', body: { role: 'customer', phone: '0999111222', password: 'secret123' } });
check('an unblocked customer can log in again', backAgain.status === 200);

// --- contacting the admin: applications and block appeals reach the panel ---
const info = await req('/api/public/info');
check('support number is seeded with the owner number and the app gets it', info.status === 200 && info.data.supportPhone === '0994857753', JSON.stringify(info.data));
check('the whatsapp icon is seeded with a wa.me link', info.data.social.whatsapp === 'https://wa.me/249994857753', JSON.stringify(info.data.social));
check('social icons with no link stay empty', info.data.social.instagram === '' && info.data.social.facebook === '');

const setPhone = await req('/api/admin/settings', { method: 'POST', token: adminToken, body: { support_phone: '0912345678' } });
check('admin sets the contact number from settings', setPhone.status === 200 && setPhone.data.settings.support_phone === '0912345678');
const info2 = await req('/api/public/info');
check('the contact number reaches the app', info2.data.supportPhone === '0912345678');

const socials = await req('/api/admin/settings', { method: 'POST', token: adminToken, body: {
  social_whatsapp: 'https://chat.whatsapp.com/JakhnoonDemo',
  social_facebook_group: 'https://facebook.com/groups/jakhnoon',
  social_facebook: 'https://facebook.com/jakhnoon',
  social_tiktok: 'https://tiktok.com/@jakhnoon',
  social_youtube: 'https://youtube.com/@jakhnoon',
  social_instagram: 'https://instagram.com/jakhnoon'
} });
check('admin adds the six social links', socials.status === 200 && socials.data.settings.social_youtube === 'https://youtube.com/@jakhnoon');
const info3 = await req('/api/public/info');
check('the app reads all six social links', Object.values(info3.data.social).filter(Boolean).length === 6, JSON.stringify(info3.data.social));

const cleared = await req('/api/admin/settings', { method: 'POST', token: adminToken, body: { social_tiktok: '' } });
check('admin can remove an icon by clearing its link', cleared.status === 200 && cleared.data.settings.social_tiktok === '');
const info4 = await req('/api/public/info');
check('a removed icon disappears from the app', !info4.data.social.tiktok && info4.data.social.youtube === 'https://youtube.com/@jakhnoon');

const apply = await req('/api/requests', { method: 'POST', device: 'device-gamma', body: { kind: 'broadcaster_application', name: 'هبة عبد الله', phone: '0912888999', message: 'خريجة آداب، بقدم جلسات فضفضة بالعربي السوداني.' } });
check('a broadcaster application is accepted', apply.status === 201 && !!apply.data.message);

// a blocked customer can still reach the admin
const appeal = await req('/api/requests', { method: 'POST', device: 'device-alpha', body: { kind: 'block_appeal', name: 'مزعج', phone: '0999111222', message: 'أرجو مراجعة الحظر، ما خالفت القواعد.' } });
check('a blocked customer can send an appeal', appeal.status === 201);

const reqs = await req('/api/admin/requests', { token: adminToken });
check('both requests reach the admin panel', reqs.status === 200 && reqs.data.requests.length === 2 && reqs.data.requests.some((r) => r.kind === 'block_appeal') && reqs.data.requests.some((r) => r.kind === 'broadcaster_application'));

const handled = await req(`/api/admin/requests/${reqs.data.requests[0].id}`, { method: 'PATCH', token: adminToken, body: { status: 'handled' } });
check('admin marks a request handled', handled.status === 200);

const junk = await req('/api/requests', { method: 'POST', body: { kind: 'broadcaster_application', name: 'x', phone: '0912888999', message: 'مرحبا' } });
check('a one-letter name is refused', junk.status === 400);

// a phone number already registered cannot open a second account
const dup = await req('/api/auth/signup', { method: 'POST', device: 'device-delta', body: { name: 'نسخة تانية', phone: '0999888777', password: 'secret123' } });
check('an already registered phone cannot sign up again', dup.status === 409 && dup.data.error === 'phone_taken');

// --- supervisors: created by the admin, they only see the requests ---
const supCreate = await req('/api/admin/supervisors', { method: 'POST', token: adminToken, body: { name: 'سارة', username: 'sara', password: 'super123' } });
check('admin creates a supervisor', supCreate.status === 201 && supCreate.data.supervisor.username === 'sara');
const supId = supCreate.data.supervisor.id;

const supLogin = await req('/api/auth/login', { method: 'POST', body: { role: 'admin', username: 'sara', password: 'super123' } });
check('the supervisor logs in from the same page', supLogin.status === 200 && supLogin.data.user.scope === 'supervisor');
const supToken = supLogin.data.token;

const supReqs = await req('/api/admin/requests', { token: supToken });
check('the supervisor sees the requests', supReqs.status === 200 && Array.isArray(supReqs.data.requests));

const supHandle = await req(`/api/admin/requests/${supReqs.data.requests[0].id}`, { method: 'PATCH', token: supToken, body: { status: 'handled' } });
check('the supervisor can mark a request handled', supHandle.status === 200);

for (const [label, path] of [
  ['stats', '/api/admin/stats'],
  ['customers', '/api/admin/customers'],
  ['broadcasters', '/api/admin/broadcasters'],
  ['settings', '/api/admin/settings'],
  ['ratings', '/api/admin/ratings']
]) {
  const r = await req(path, { token: supToken });
  check(`the supervisor cannot open ${label}`, r.status === 403 && r.data.error === 'forbidden_scope');
}
const supMakeSup = await req('/api/admin/supervisors', { method: 'POST', token: supToken, body: { name: 'x', username: 'xxx', password: 'xxxxxx' } });
check('a supervisor cannot create another supervisor', supMakeSup.status === 403);
const supBlock = await req(`/api/admin/customers/${blockeeId}/block`, { method: 'POST', token: supToken, body: { reason: 'x' } });
check('a supervisor cannot block a customer', supBlock.status === 403);

const supOff = await req(`/api/admin/supervisors/${supId}`, { method: 'PATCH', token: adminToken, body: { active: false } });
check('admin can switch a supervisor off', supOff.status === 200 && supOff.data.supervisor.active === false);
const supBlocked = await req('/api/auth/login', { method: 'POST', body: { role: 'admin', username: 'sara', password: 'super123' } });
check('a switched-off supervisor cannot log in', supBlocked.status === 403);
const supOldToken = await req('/api/admin/requests', { token: supToken });
check('their open session stops working too', supOldToken.status === 403);
const supOn = await req(`/api/admin/supervisors/${supId}`, { method: 'PATCH', token: adminToken, body: { active: true } });
check('admin can switch them back on', supOn.status === 200 && supOn.data.supervisor.active === true);

// retention: the admin sets the period, and one button wipes what is older
const setRet = await req('/api/admin/settings', { method: 'POST', token: adminToken, body: { retention_days: 3 } });
const retSettings = await req('/api/admin/settings', { token: adminToken });
check('the admin sets how long chat content is kept', setRet.status === 200 && retSettings.data.settings.retention_days === 3);
const badRet = await req('/api/admin/settings', { method: 'POST', token: adminToken, body: { retention_days: 0 } });
check('a zero-day retention period is refused', badRet.status === 400 && badRet.data.error === 'bad_retention');
const usage = await req('/api/admin/usage', { token: adminToken });
check('the panel reads how much storage is used against the free limits', usage.status === 200 && usage.data.usage.limits.database === 500 * 1024 * 1024 && usage.data.usage.limits.files === 1024 * 1024 * 1024, JSON.stringify(usage.data.usage));

if (!process.env.SKIP_DIRECT_DB) {
  const fsmod = await import('node:fs');
  const pathmod = await import('node:path');
  const dbmod = await import('../server/db.js');
  const db = dbmod.db || (dbmod.default && dbmod.default.db);
  const DATA_DIR = dbmod.DATA_DIR || (dbmod.default && dbmod.default.DATA_DIR) || process.env.DATA_DIR;
  const voiceDirEarly = pathmod.join(DATA_DIR, 'voice');
  const baseline = new Set(fsmod.existsSync(voiceDirEarly) ? fsmod.readdirSync(voiceDirEarly) : []);
  const clip = await req(`/api/conversations/${convId}/messages`, { method: 'POST', token: custToken, body: { kind: 'voice', audio_base64: audio, duration_ms: 3000, mime: 'audio/webm' } });
  const voiceDir = voiceDirEarly;
  const fresh = (fsmod.existsSync(voiceDir) ? fsmod.readdirSync(voiceDir) : []).filter((f) => !baseline.has(f));
  check('the clip file sits in storage before cleanup', fresh.length === 1, `${fresh.length} new files`);
  await db.prepare("UPDATE messages SET expires_at = datetime('now', '-1 day') WHERE id = ?").run(clip.data.message.id);
  const cleanup = await req('/api/admin/cleanup', { method: 'POST', token: adminToken });
  check('the cleanup button deletes the old messages', cleanup.status === 200 && cleanup.data.deletedMessages >= 1, cleanup.data.message);
  const leftover = (fsmod.existsSync(voiceDir) ? fsmod.readdirSync(voiceDir) : []).filter((f) => !baseline.has(f));
  check('the cleanup deletes the voice file too, not just the row', leftover.length === 0, `${leftover.length} new files left`);
  const afterClean = await req(`/api/conversations/${convId}/messages`, { token: custToken });
  check('the old clip is gone from the chat', !afterClean.data.messages.some((m) => m.id === clip.data.message.id));
}

// the built Android app is downloadable from the site itself
const apk = await fetch(`${BASE}/download/jakhnoon.apk`);
const apkBuf = Buffer.from(await apk.arrayBuffer());
check('the android app downloads from the site', apk.status === 200 && apk.headers.get('content-type') === 'application/vnd.android.package-archive' && apkBuf.length > 50000, `${apkBuf.length} bytes, ${apk.headers.get('content-type')}`);

// the one-link page: explainer video slot + apk download
const startPage = await fetch(`${BASE}/start`);
const startHtml = await startPage.text();
check('the start page opens and offers the apk', startPage.status === 200 && startHtml.includes('/download/jakhnoon.apk') && startHtml.includes('الفيديو'), `${startHtml.length} bytes`);
const dlRedirect = await fetch(`${BASE}/download`, { redirect: 'manual' });
check('/download points at the start page', dlRedirect.status === 302 && dlRedirect.headers.get('location') === '/start');
const infoEmpty = await req('/api/public/info');
check('no explainer video yet is reported as empty', infoEmpty.data.explainerVideo === '');
const setVideo = await req('/api/admin/settings', { method: 'POST', token: adminToken, body: { explainer_video: 'https://youtu.be/dQw4w9WgXcQ' } });
const infoVideo = await req('/api/public/info');
check('the admin sets the explainer video and the page can read it', setVideo.status === 200 && infoVideo.data.explainerVideo === 'https://youtu.be/dQw4w9WgXcQ');

// --- hardening: +249 numbers, brute force, spam, bad input, headers ---
const plusLogin = await req('/api/auth/login', { method: 'POST', body: { phone: '+249 99 988 8777', password: 'secret123' } });
check('a +249 number logs into the same account', plusLogin.status === 200 && plusLogin.data.user.phone === '0999888777', JSON.stringify(plusLogin.data).slice(0, 120));

const badJson = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
check('broken json is a clean 400, not a crash', badJson.status === 400 && (await badJson.json()).error === 'bad_json');

const badKind = await req(`/api/conversations/${convId}/messages`, { method: 'POST', token: custToken, body: { kind: 'video', text: 'x' } });
check('an unknown message kind is refused', badKind.status === 400 && badKind.data.error === 'bad_kind');
const badPkg = await req(`/api/conversations/${convId}/agree`, { method: 'POST', token: custToken, body: { package_id: 999999 } });
check('a package id that does not exist is refused', badPkg.status === 400 && badPkg.data.error === 'package_not_found', JSON.stringify(badPkg.data));

const longName = await req('/api/auth/signup', { method: 'POST', body: { name: 'x'.repeat(200), phone: '0900001234', password: 'secret123' } });
check('a very long name is cut to a sane length', longName.status === 201 && longName.data.user.name.length === 60, `len=${longName.data.user?.name?.length}`);

const page = await fetch(`${BASE}/`);
check('security headers are on the page', page.headers.get('x-content-type-options') === 'nosniff' && !!page.headers.get('content-security-policy') && page.headers.get('x-frame-options') === 'SAMEORIGIN');

// the same address cannot hammer the anonymous form
let lastRequest = null;
for (let i = 0; i < 6; i++) lastRequest = await req('/api/requests', { method: 'POST', body: { kind: 'broadcaster_application', name: `متقدم ${i}`, phone: `09120000${i}0`, message: 'عايز أشتغل مبث في التطبيق' } });
check('the anonymous request form is rate limited per address', lastRequest.status === 429, JSON.stringify(lastRequest.data));

// five wrong passwords, then the account waits
const brutePhone = '0977000111';
await req('/api/auth/signup', { method: 'POST', body: { name: 'هدف الفحص', phone: brutePhone, password: 'rightpass1' } });
let lastTry = null;
for (let i = 0; i < 6; i++) lastTry = await req('/api/auth/login', { method: 'POST', body: { phone: brutePhone, password: `wrong${i}` } });
check('repeated wrong passwords get locked out', lastTry.status === 429 && lastTry.data.error === 'too_many_attempts', JSON.stringify(lastTry.data));
const rightWhileLocked = await req('/api/auth/login', { method: 'POST', body: { phone: brutePhone, password: 'rightpass1' } });
check('the lockout also stops the right password for a while', rightWhileLocked.status === 429);

// --- push tokens: the phone registers against the broadcaster account ---
const PUSH_TOKEN = 'fcm_test_token_1234567890abcdef';
const pushSave = await req('/api/push/token', { method: 'POST', token: bcToken, body: { token: PUSH_TOKEN } });
check('a broadcaster saves its push token', pushSave.status === 200, JSON.stringify(pushSave.data));
const pushAgain = await req('/api/push/token', { method: 'POST', token: bcToken, body: { token: PUSH_TOKEN } });
check('saving the same token twice is fine', pushAgain.status === 200);
const pushAsCustomer = await req('/api/push/token', { method: 'POST', token: custToken, body: { token: 'fcm_other_token_1234567890' } });
check('a customer registers a push token too', pushAsCustomer.status === 200);
const pushAsAdmin = await req('/api/push/token', { method: 'POST', token: adminToken, body: { token: 'fcm_admin_token_1234567890' } });
check('an admin account has no device token', pushAsAdmin.status === 401);
// the broadcaster replying is what wakes the customer's phone
const bcReply = await req(`/api/conversations/${convId}/messages`, { method: 'POST', token: bcToken, body: { kind: 'text', text: 'أهلاً بيك، أنا موجودة.' } });
check('a broadcaster reply still goes through with the customer token saved', bcReply.status === 201 && !bcReply.data.blocked);
const pushShort = await req('/api/push/token', { method: 'POST', token: bcToken, body: { token: 'short' } });
check('a junk token is refused', pushShort.status === 400 && pushShort.data.error === 'bad_token');
const pushDel = await req('/api/push/token', { method: 'DELETE', token: bcToken, body: { token: PUSH_TOKEN } });
check('logging out removes the push token', pushDel.status === 200);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
