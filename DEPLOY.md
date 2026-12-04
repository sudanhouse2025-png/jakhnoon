# Deploying Jakhnoon

**Live now: https://jakhnoon.ethiodeploy.app** (admin panel at /admin/). Host: EthioDeploy free
plan, code from https://github.com/sudanhouse2025-png/jakhnoon, data in Supabase project
`qvzwkempcvfvvjnepjij` (eu-west-1) reached through the session pooler
`aws-1-eu-west-1.pooler.supabase.com:5432`. Health and database state: `/api/health`.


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

## EthioDeploy (free, no card) - the current host

Their docs: https://ethiodeploy.com/deploy/nodejs . They detect the Dockerfile, route traffic to port
3000 and require the app to listen on `PORT`. The Dockerfile sets `PORT=3000`, `EXPOSE 3000` and
`SINGLE_PORT=1`, and the server binds `0.0.0.0`. (Without the Dockerfile they would detect
`package.json`, run `npm ci` then `npm start`, which also works.)

1. https://ethiodeploy.com -> Sign in with GitHub (his account, sudanhouse2025-png).
2. Authorize the EthioDeploy GitHub app and give it access to the `jakhnoon` repo only.
3. Dashboard -> New Project -> pick `jakhnoon` -> Deploy.
4. Settings -> Environment: add
   - `NODE_ENV=production` (also skips dev dependencies at build time)
   - `SINGLE_PORT=1`
   - `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_BUCKET=jakhnoon-files`
   - `JAKHNOON_ADMIN_PASSWORD`
   - `DATA_DIR=/tmp/jakhnoon`
5. Redeploy so the new variables are picked up.

Free plan: one project, 256 MB RAM, half a core, sleeps after 30 minutes idle and wakes on the next
request, free `*.ethiodeploy.app` subdomain, custom domains on Pro ($10/mo).

## Render (free, needs a card at signup)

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
