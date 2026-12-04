# Prototype deployment: server + desktop .exe

What runs where (TD §3):

```
Server, e.g. a Vultr instance (https://<ip-with-dashes>.sslip.io)   Accountant's Windows PC
  Caddy (HTTPS) → API (accounts, sign-in, licenses)  ◀──────  AI Accounting Assistant.exe ──COM──▶ 1C
  PostgreSQL, daily backups                                    (the books stay on the PC)
```

No domain is needed yet. `sslip.io` turns the server's IP into a name
(`203.0.113.5` → `203-0-113-5.sslip.io`), so Caddy gets a real Let's Encrypt certificate. When a
domain is bought, put it in `SITE_ADDRESS` in `/opt/platform/.env` and run the deploy again.

## 1. Let GitHub reach the server (once)

On **your laptop** (PowerShell or a terminal):

```bash
ssh-keygen -t ed25519 -f platform-deploy -N ""      # makes platform-deploy and platform-deploy.pub
```

Add the public key to the server. Either paste `platform-deploy.pub` in the hosting's SSH keys when
creating the server (Vultr: Products → SSH Keys), or run:

```bash
ssh root@<SERVER_IP> "cat >> ~/.ssh/authorized_keys" < platform-deploy.pub
```

On GitHub, go to the repository → **Settings → Secrets and variables → Actions → New repository
secret** and add:

| Secret           | Value                                                             |
| ---------------- | ----------------------------------------------------------------- |
| `DEPLOY_HOST`    | the server's IP                                                   |
| `DEPLOY_SSH_KEY` | the whole content of the `platform-deploy` file (the private key) |

## 2. Deploy the server

GitHub → **Actions → Deploy server → Run workflow**. The workflow:

1. builds the API image and pushes it to GitHub Container Registry;
2. copies `deploy/` to `/opt/platform` on the server;
3. the first time: installs Docker, opens only ports 22, 80 and 443, and writes
   `/opt/platform/.env` with new secrets (database password, JWT secret, the license signing key);
4. starts PostgreSQL, the API and Caddy, and waits until `https://<ip>.sslip.io/health` answers.

The address is printed at the end of the run. Every push to `main` that changes the API deploys again.

> **Back up `/opt/platform/.env`.** `LICENSE_PRIVATE_KEY` signs every desktop license.

## 2a. Turn on the AI assistant (optional)

1. At **console.anthropic.com**: add billing, set a monthly spend limit (Settings → Limits), and
   create an API key.
2. Add it on GitHub as the repository secret **`ANTHROPIC_API_KEY`** (same page as above).
3. Run **Deploy server** again. The key is copied into `/opt/platform/.env` on the server; it never
   goes into the desktop app.

Limits: each trial account may use 1 000 000 tokens (about $1–3 of Claude usage) and at most
`AI_DAILY_TOKENS` (default 1 000 000) per day. Cached prompt tokens (re-read on every step of an
answer) count a tenth, as they cost a tenth. To give a customer more, open them in the admin
dashboard and use **Recharge AI tokens**: the tokens are added to this period's quota and to
today's limit at once, and the recharge is written to the audit log. Usage per request is in the `ai_usage` table:

```bash
docker compose exec postgres psql -U platform platform -c \
  "select a.name, count(*), sum(cost_usd) from ai_usage u join accounts a on a.id = u.account_id group by 1"
```

## 3. Build the Windows installer

GitHub → **Actions → Desktop app (Windows .exe) → Run workflow**, with the address from step 2,
e.g. `https://203-0-113-5.sslip.io`. When it finishes, download **platform-desktop-windows** from
the run page. It contains `AI-Accounting-Assistant-Setup-0.1.<run number>.exe`.

After that, every push to the default branch that changes the app builds it again (the address comes
from the `PLATFORM_API_URL` repository variable, else from `DEPLOY_HOST`).

### Updates

Installed apps update themselves; nobody downloads a new installer:

1. Each build gets a new version, `0.1.<run number>` (change major/minor in
   `apps/desktop/package.json`).
2. With the deploy secrets set, the workflow puts the installer, its `.blockmap` and `latest.yml` in
   `https://<server>/download/` (`latest.yml` last, so apps never see a half-uploaded version).
3. The app reads `latest.yml` at start and every 4 hours, downloads a newer version in the background
   (only the changed parts when it can), and shows _"Version … is ready"_ with **Restart and update**.
   If the user ignores it, the update installs when the app is closed.

Clicking the version in the app's header checks right away. Versions installed before auto-update
existed (0.1.0) need one manual install of a new build.

The installer is not code-signed yet (TD §14), so Windows shows _"Windows protected your PC"_.
Click **More info → Run anyway**.

## 4. Try it

1. Install and open **AI Accounting Assistant**.
2. Click **Create one (prototype)**, enter your name, the firm name, email and a password of at
   least 10 characters. The account gets a 14-day trial and this PC is activated. The header shows
   _Trial · until …_.
3. **Connect company**: the 1C infobase folder, 1C user and password. This needs the PlatformAPI
   extension and the registered `comcntr.dll` (see `docs/phase-0.md`).

To try the app without 1C, start it with the demo base: in PowerShell,
`$env:PLATFORM_DEMO_1C=1; & "$env:LOCALAPPDATA\Programs\AI Accounting Assistant\AI-Accounting-Assistant.exe"`.

## 5. Website on Vercel

The marketing site and customer cabinet (`apps/web`, Astro) are static pages on Vercel. Vercel forwards
`/api/*` to the server (`apps/web/vercel.json`), so the browser never talks to another domain.

1. At **vercel.com**, sign in with GitHub and choose **Add New → Project**. Import
   `1C_integration` (allow Vercel access to the repository if it asks).
2. Set **Root Directory** to `apps/web`. Vercel detects Astro; the install and build commands come from
   `vercel.json`. Leave the environment variables empty.
3. Click **Deploy**. The site first gets an address such as `https://<project>.vercel.app`; this product's own domain,
   `https://aibuxgalter.com`, is added under the project's **Settings → Domains**. Every push to the production branch (the
   repository's default branch) deploys again.
4. Tell the server the address: it is where the app's **Open the cabinet** button and the card payments' return lead
   (`SITE_URL/cabinet`). `deploy/docker-compose.yml` has the default, `https://aibuxgalter.com`; to use another address, set a
   repository **variable** `SITE_URL` (Settings → Secrets and variables → Actions → _Variables_; an address like
   `https://example.uz`, a malformed one fails the deploy with a message) and run the deploy again. Without the variable, a
   `SITE_URL` set by hand in the server's `.env` is left alone; to go back to the default, delete that line from `.env`.

The Download page links to `https://<server>/download/AI-Accounting-Assistant-Setup.exe` (the old name `1C-Platform-Setup.exe` still works). The **Desktop app
(Windows .exe)** workflow puts the installer there after each build (it uses the same deploy secrets).

When the server address changes (a domain is bought), update the `destination` in
`apps/web/vercel.json` and `DOWNLOAD_URL` in `apps/web/src/lib/config.ts`.

## 6. Admin dashboard

Our staff's dashboard is served by the server itself at `https://<server>/admin/` (no separate
hosting). It shows customers (plan, status, end date, PCs, companies, last activity), each customer's
users, PCs and AI use, AI cost per day and per customer, and a log of every admin action.

1. GitHub → **Settings → Secrets and variables → Actions → New repository secret**, twice:
   - `ADMIN_EMAIL`: the owner's email, e.g. `you@yourcompany.uz`
   - `ADMIN_PASSWORD`: at least 10 characters, without the `'` character
2. Push any change, or run **Actions → Deploy server → Run workflow**.
3. Open `https://<server>/admin/` and sign in.

Changing `ADMIN_PASSWORD` and deploying again resets the owner's password. Owners add more admins on
the **Admins** page: _support_ admins can look up customers, extend licenses and remove or restore
PCs; only owners can block accounts and manage admins.

**Extend** adds days to the end date (from today if it has passed) and reactivates a suspended
account; PCs pick it up at their next license check (every 6 hours, or when the app starts).
**Remove** on a PC frees its seat. **Block account** signs the customer out of the app and the
assistant until unblocked. Revenue reports come with Payme payments.

## Useful commands on the server

```bash
cd /opt/platform
docker compose ps                    # what runs
docker compose logs -f api           # API log
docker compose exec postgres psql -U platform platform -c "select email, created_at from users"
ls backups/                          # daily database dumps, 14 days
```

Turning off open sign-up (later, when the website takes it over): set `ALLOW_REGISTRATION=false`
in `.env`, then run `docker compose up -d`.

## Server hosting

The deploy only needs an Ubuntu 24.04 LTS server with SSH as root: it is not tied to one hosting company.
The production server is a Vultr Cloud Compute instance (1 vCPU, 2 GB, Frankfurt, automatic backups on).
The earlier DigitalOcean server was destroyed by the host for an unpaid balance, with its database and
`/opt/platform/.env`; no dump was kept off the server, so its accounts, licenses and billing records are gone and
the users register again. Keep payment on automatic, and copy the `backups/` dumps off the server.

### When the server is replaced (in this order)

1. Create the server, set the `DEPLOY_HOST` and `DEPLOY_SSH_KEY` secrets, run **Deploy server**. A new server writes a
   new `LICENSE_PRIVATE_KEY`. (Re-using a server whose IP changed: set `SITE_ADDRESS` in `/opt/platform/.env` to the new
   `<ip-with-dashes>.sslip.io`, the script keeps the one already there.)
2. Take the new public key from `https://<site>/v1/license/public-key` and put it in the `PLATFORM_LICENSE_PUBLIC_KEY`
   repository variable. A desktop built with the old key rejects every license the new server signs.
   Also check the `PLATFORM_API_URL` repository variable: when it is set it wins over `DEPLOY_HOST` in the desktop build, so
   clear it or set it to the new address.
3. Run **Desktop app (Windows .exe)** by hand (Actions → Run workflow, from `main`, `api_url` = the new address) once the
   variables of step 2 are set: it publishes the installer to the new server's `/download`. Check that
   `https://<site>/download/AI-Accounting-Assistant-Setup.exe` downloads.
4. Only then update `apps/web/vercel.json` and `apps/web/src/lib/config.ts` (the site's `/api` rewrite and the installer
   link) and merge: the site switches to the new server at once, so the link must already work. That change does not build
   the desktop. Do not announce the server earlier.
5. Installed apps keep the old address and the old update feed: they must be reinstalled from the website. After the
   reinstall, **Sign out** (it clears the saved session within 15 seconds even when the old host is dead) and sign in again
   on the new server.
