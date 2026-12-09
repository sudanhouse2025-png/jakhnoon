# جخنون (Jakhnoon) — v2 build

Paid video-call app for Sudan: admin creates broadcasters with a CV, customers sign up and browse
them, chat is free, and the video call is paid by minutes and unlocked by the admin.

## Run

    node server/index.js          # app on :8090, admin on :8091
    node test/api.mjs             # 27 API checks (fresh db)
    node test/ui.mjs              # drives the real UI, writes shots/

Ports are env-configurable: PORT, ADMIN_PORT.

Seed logins (dev only, created by `SEED_TEST=1`): admin `admin`, broadcasters `0912000001..4`,
customer `0999000001`. The seeder prints the passwords it generated; they are never valid in
production, where the first admin password comes from `JAKHNOON_ADMIN_PASSWORD` and the server
refuses to start without it.

## Surfaces

- Customer app: `/` (web), wrapped by the Android shell in `apk/`.
- Broadcaster room: `/room/`.
- Admin panel: separate server on :8091 (own login, own site).
- Call page: `/shared/call.html?agreement=ID&role=customer|broadcaster`.

## Flow

admin creates broadcaster (name, phone, CV, packages, active) → customer signs up → browses all
broadcasters, active and inactive, with CVs and public ratings → opens a chat (free, unlimited) →
text is checked for phone numbers (Arabic-Indic digits and spelled-out digits included) and blocked
before delivery → 5-second voice clips allowed → customer taps «موافق» → picks one of the
broadcaster's packages (minutes + price in SDG, set by the admin) → picks a transfer method, sees
the number, enters the transaction reference → admin «تأكيد وصول المبلغ» → admin «تشغيل المكالمة» →
WebRTC call → customer rates the broadcaster.

## Where things live

- `server/index.js` — HTTP API, static serving, chat websocket, call signalling, minute clock.
- `server/db.js` — schema + seed (SQLite via node:sqlite; Postgres/Supabase schema is a port away).
- `server/phone.js` — phone-number detection.
- `server/payments.js` — payment seam (`createIntent`), currently manual transfer.
- `server/auth.js` — scrypt passwords, HMAC session tokens.
- `web/*` — the three surfaces, vanilla JS, no build step.
- `apk/` — Android shell (WebView, FLAG_SECURE on call pages, hide on background).

## Rules that are enforced in code

- Chat is free; only the call is paid.
- Prices are packages the admin defines per broadcaster (`broadcaster_packages`), in SDG. There is no
  per-minute price on any screen. `/api/conversations/:id/packages` returns them; `/agree` takes a
  `package_id`.
- Phone numbers never reach the other side; attempts are logged for the admin.
- The call cannot be enabled before the money is confirmed (two separate admin actions).
- Minutes are counted on the server; a drop pauses the clock and keeps the remainder; the call
  closes when the paid minutes are gone.
- Chat retention: a voice clip is deleted the moment the other side plays it (the file is unlinked
  and the row loses its file, so a second play 404s). Text messages carry a 7-day expiry and are
  deleted by `purgeExpired()` (on start, every 5 minutes, and before any message list). The
  conversation row stays, with `purged_messages` and `purged_at`, so the admin and the customer keep
  a record that a chat happened without its content. Unopened clips expire at 7 days too.
- Blocking: the admin blocks a customer (`blocked_phones` + `blocked_devices` + `customers.blocked`).
  A blocked customer is cut off mid-session, cannot log in, their phone cannot sign up again, and
  every device they used cannot sign up with a new number. The Android shell exposes the real
  ANDROID_ID (`JKNative.getDeviceId()`), which survives a reinstall; the web falls back to a stored
  id, so clearing browser storage or reinstalling on web resets it. Device blocking is a strong
  speed bump, not a hardware attestation.
- Contact and social links are admin settings, not code: `support_phone` (WhatsApp button on the
  blocked screen and on the broadcaster entry), and `social_whatsapp` (group), `social_facebook_group`,
  `social_facebook` (page), `social_tiktok`, `social_youtube`. Only the ones with a link are rendered;
  clearing a field removes its icon. The buttons open outside the app (`wa.me/...`, target=_blank).
- Two request kinds reach the admin panel (`admin_requests`): `broadcaster_application` (someone asking
  to broadcast; «فتح حساب» opens the new-broadcaster form pre-filled from the request) and
  `block_appeal` (a blocked customer asking for review, sent from the blocked screen). The submit
  endpoint is public and rate-limited to 3 per phone per hour, so a blocked account can still use it.
- The call page veils itself when the app goes to the background or loses focus; the Android shell
  adds FLAG_SECURE on call pages and hides the WebView in onPause. Neither stops someone filming the
  screen with another phone.

## Hosting

The app is one Node 22 process: HTTP API, WebSockets, SQLite, and the uploaded files all live in
`DATA_DIR` (default `./data`). It needs a host that gives it a **persistent disk** and WebSockets.

- Single port: with `SINGLE_PORT=1` (or `ADMIN_PORT=PORT`) the admin panel is served at `/admin/`
  of the same server, so one port is enough. Without it, admin listens on its own port (8091).
- Env: `PORT`, `DATA_DIR`, `SINGLE_PORT`.
- `Dockerfile` builds the whole thing (`docker run -p 8080:8080 -v jakhnoon:/data jakhnoon`).
- `render.yaml` is a Render blueprint; the free plan has an **ephemeral** disk, so SQLite and the
  uploads are wiped on every deploy or restart. A persistent disk needs a paid instance.
- Cloudflare Workers/Pages cannot run this code as-is (no `node:sqlite`, no persistent filesystem,
  no long-lived WebSocket server). That would be a port to D1 + R2 + Durable Objects.

## Android

`apk/build.sh <API_BASE_URL>` builds and signs the APK. It needs JDK 17 and the Android SDK
(`platforms;android-34`, `build-tools;34.0.0`) under `$HOME/android-sdk`; the script reads
`$JAVA_HOME`/`$PATH`. The signing key is `apk/keystore.jks` (alias `jakhnoon`). Its password is never stored in this
repository: the build scripts read `JK_KS_PASS` and `JK_KEY_PASS` from the environment. Keep the
keystore file itself safe and backed up — every future update must be signed with the same key. The API base URL is
baked into `assets/index.html` at build time.

## Not done yet

- Live hosting (waiting on his account) — see Hosting above.
- APK against the hosted URL (the build works; it needs the final URL).
- Real payment gateway (manual transfer + admin review is the working path).
- Production auth hardening: rate limits, OTP by SMS, password reset.
