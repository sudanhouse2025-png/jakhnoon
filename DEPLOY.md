# Deploying Jakhnoon

One Node 22 process, one port. **WebSockets** are required. Nothing durable is kept on the
server itself: the database is Postgres on Supabase and the voice clips and receipt images are
Supabase Storage objects. That is what makes the free host usable - Render's free filesystem is
wiped on every deploy and every idle spin-down.

## What has to exist first

1. A Supabase project (free tier), region eu-west-1.
2. Nothing else. The storage bucket `jakhnoon-files` is created by the server on first boot
   if it is missing (private, 8 MB per file, audio and image types only), so there is no
   bucket to create by hand.
3. Three values from Supabase → Project Settings:
   - `DATABASE_URL` - the pooled Postgres connection string (port 6543, "Session pooler" or
     "Transaction pooler" both work; the app opens at most 8 connections).
   - `SUPABASE_URL` - `https://<project-ref>.supabase.co`
   - `SUPABASE_SERVICE_KEY` - the project's **secret** key (`sb_secret_...`, the replacement for
     the old `service_role` key; legacy JWT keys still work). Secret: it goes straight into the
     host's environment, never into chat or the repository. It also creates the bucket.
   - The publishable key (`sb_publishable_...`, the old `anon`) is **not needed**: every page is
     served by this server, and nothing in the browser talks to Supabase directly.

The schema is created automatically on first boot (`server/schema.sql`), and first-run data
(one admin, default settings, four sample broadcasters) is seeded if the tables are empty.
The first admin is `admin`, and its password comes from `JAKHNOON_ADMIN_PASSWORD` on first boot.
Production refuses to start without it (no known default on a live app); local runs fall back to
`jakhnoon123`. Sample broadcasters are seeded only outside production or with `SEED_SAMPLES=1`.

## Render (free)

1. https://dashboard.render.com → **New → Web Service** → **Deploy from a Git repository** →
   paste `https://github.com/sudanhouse2025-png/jakhnoon`.
2. Language **Node**, build `npm ci --omit=dev`, start `node server/index.js`, instance **Free**.
3. Environment:
   - `SINGLE_PORT=1` (admin panel on the same URL at `/admin/`)
   - `NODE_ENV=production`
   - `DATA_DIR=/tmp/jakhnoon` (scratch only: schema files and any local fallback)
   - `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_BUCKET=jakhnoon-files`
4. **Create Web Service**. First build ~2 minutes. URL: `https://<name>.onrender.com`.

Free plan behaviour to expect: it sleeps after 15 minutes idle and takes about a minute to wake,
so the first request of the day is slow. Nothing is lost while it sleeps.

## Local run

    npm ci
    node server/index.js            # SQLite in ./data, the original path
    DB_BACKEND=pg node server/index.js   # in-process Postgres in ./data/pg

## Tests

    node test/pg-smoke.mjs                    # Postgres data layer (in-process Postgres)
    node test/storage.mjs                     # bucket creation + file round-trip (stub API)
    node test/api.mjs                         # API + chat + calls against a running server
    SKIP_DIRECT_DB=1 node test/api.mjs        # same, against a server on its own Postgres

## After it is live

Rebuild the APK against the hosted URL (~5 seconds):

    JAVA_HOME=~/jdk-17.0.21.1+2 PATH=$JAVA_HOME/bin:$PATH bash apk/build.sh https://<name>.onrender.com
