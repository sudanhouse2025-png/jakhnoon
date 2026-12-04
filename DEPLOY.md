# Deploying Jakhnoon

One Node 22 process. It needs **WebSockets** and a **persistent disk** (SQLite + the voice clips and
receipt images live under `DATA_DIR`).

## Render (free) — the simplest that runs it

1. Open https://dashboard.render.com/register and click **Google**, then choose
   sudanhousetv@gmail.com. No card for the free plan.
2. In the dashboard: **New → Web Service**.
3. **Deploy from a public Git repository** and paste the repository URL (the code has to be on
   GitHub/GitLab first — see "Repo" below).
4. Settings:
   - Language: **Node**
   - Build command: `npm ci --omit=dev`
   - Start command: `node server/index.js`
   - Instance type: **Free**
   - Environment variables: `SINGLE_PORT=1`, `DATA_DIR=/var/data`
5. **Create Web Service**. First build takes ~2 minutes. The URL is `https://<name>.onrender.com`.

Free plan limits that matter here: it **spins down after 15 minutes idle** (about a minute to wake),
and **the local filesystem is wiped on every redeploy and every spin-down**. So the free instance is
fine to show and test the app, but every account, request, rating and paid minute is lost on restart.
For a real service, switch the instance to **Starter ($7/mo)** and add a **1 GB disk mounted at
/var/data** ($0.25/GB) — same code, no changes.

## Repo

The project is a git repo at `/downloads/jakhnoon` (one commit, no remote yet). Create an empty
repository on GitHub (or GitLab) under his account, then from this folder:

    git remote add origin <repo-url>
    git push -u origin HEAD

## After it is live

Rebuild the APK against the hosted URL (about 5 seconds):

    JAVA_HOME=~/jdk-17.0.21.1+2 PATH=$JAVA_HOME/bin:$PATH bash apk/build.sh https://<name>.onrender.com

The API is the same origin as the web app, so the APK only needs that one URL. Admin panel:
`https://<name>.onrender.com/admin/` (default login `admin` / `jakhnoon123` — change it).
