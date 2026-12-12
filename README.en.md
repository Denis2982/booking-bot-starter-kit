# BookingBot — online booking in Telegram (Mini App + bot)

[🇷🇺 Русский](README.md) · 🇬🇧 English

A ready-to-run product for **a single business**: salon, barbershop, freelancer, tutor. Clients book in a Telegram Mini App; masters and the admin manage bookings in the same Mini App and get notifications from the bot.

**Stack:** Next.js (App Router) · TypeScript strict · PostgreSQL · Drizzle ORM + SQL migrations · grammY (webhook) · Tailwind · Zustand · TanStack Query · Zod · Luxon · exceljs · Vitest · Docker Compose.

[Full deployment, verification and handover guide](docs/DEPLOYMENT.en.md).

## Features

| Role | Capabilities |
|---|---|
| **Client** | 4-step booking (services → master / "any" → date & slot → contact details), multiple services (duration and price add up), "My bookings", cancellation (no later than N hours before), single-transaction reschedule, RU/EN/UK from Telegram, light/dark theme, MainButton/BackButton, "Add to calendar" (.ics) |
| **Master** | `/master`: own bookings and schedule only; confirm / decline, "attended" / "no-show"; one-tap confirm buttons right in the chat; morning digest |
| **Admin** | `/admin`: dashboard, bookings (filters, manual creation, statuses), services & categories, masters & schedules (weekly, multiple intervals, breaks, days off, vacations), clients (history, notes, tags, blacklist), segmented broadcasts, Excel export (bookings & clients), settings, appoint other admins |

Out of scope on purpose: payments (a `PaymentProvider` interface stub is provided), multi-tenancy, Google Calendar, SMS, booking entirely inside the chat, promo codes and reviews.

---

## Quick start in 30 minutes (Docker)

You need: a server with Docker + Docker Compose and a domain with **HTTPS** (Telegram Mini Apps require https).

### 1. Create the bot (3 min)
1. In [@BotFather](https://t.me/BotFather): `/newbot` → get the **token** and the bot **username**.
2. Get your Telegram ID from [@userinfobot](https://t.me/userinfobot) — you'll be the first admin.

### 2. Configure `.env` (5 min)
```bash
git clone <repo> bookingbot && cd bookingbot
cp .env.example .env
openssl rand -hex 24   # → WEBHOOK_SECRET
openssl rand -hex 24   # → CRON_SECRET
openssl rand -hex 24   # → APP_SECRET
openssl rand -hex 16   # → POSTGRES_PASSWORD
```
Fill in `BOT_TOKEN`, `BOT_USERNAME` (without @), `APP_URL` (https://your-domain), `ADMIN_IDS` (your ID; comma-separated for several), `WEBHOOK_SECRET`, `CRON_SECRET`, `APP_SECRET`, `POSTGRES_PASSWORD`.
Keep `DEV_AUTH` and `DEMO_MODE` set to `false` — in production the app **refuses to start** if either is enabled.

### 3. Run (5 min)
```bash
docker compose up -d --build
```
Four services start: `postgres`, `migrate` (one-shot, applies migrations and exits), `app` (port 3000) and `cron` (calls `POST /api/cron/tick` every minute).
Check: `curl http://localhost:3000/api/health` → `{"ok":true,...}`.

### 4. HTTPS (10 min)
Any reverse proxy to `localhost:3000`. Example with Caddy (automatic certificates):
```
booking.example.com {
    reverse_proxy localhost:3000
}
```

### 5. Register the webhook (1 min)
```bash
docker compose run --rm app node scripts/set-webhook.mjs
```
This registers the webhook (with the secret), the bot commands and the menu button. After `/start`, its text follows the user's language; `/lang` updates it when the language changes.

### 6. First-time setup (5 min)
Open the bot → `/start` → "⚙️ Admin panel":
1. **Settings:** name, address, timezone (IANA, e.g. `Europe/London`), slot step, buffer, cancellation rules, confirmation mode (auto/manual), reminders.
2. **Services:** categories and services (duration, price, optional EN name).
3. **Masters:** add a master, tick his services, set the **schedule** (multiple intervals and breaks per day, days off, vacations).
4. **Link a master to Telegram:** "🔗 Create invite link" → send the one-time link `t.me/<bot>?start=master_…` to the master (or type his Telegram ID into the master card). He gets a "🧰 Master panel" button.
5. **Admins:** `ADMIN_IDS` in `.env` + Settings → Administrators (add/remove).

### Demo data (optional)
```bash
docker compose run --rm app npx tsx scripts/seed.ts          # demo barbershop (empty DB only)
docker compose run --rm app npx tsx scripts/seed.ts --reset  # WARNING: wipes all data and re-seeds
```

---

## Local development
```bash
cp .env.example .env     # DATABASE_URL → local Postgres; DEV_AUTH=true to sign in from a browser
npm ci
npm run db:migrate
npm run seed
npm run dev              # http://localhost:3000?as=admin  (as=client | master | admin)
npm test                 # Vitest (needs Postgres: tests create a temporary database themselves)
```
`DEV_AUTH=true` (any Telegram ID, `?dev=123`) or `DEMO_MODE=true` (demo IDs only, `?as=…`) work **outside production only**.
Tests use `TEST_DATABASE_URL` or `DATABASE_URL`; the user needs the `CREATE DATABASE` privilege.

## Environment variables
| Variable | Purpose |
|---|---|
| `DATABASE_URL` | connection string (set automatically by compose) |
| `POSTGRES_USER / PASSWORD / DB` | credentials and DB of the postgres container |
| `BOT_TOKEN`, `BOT_USERNAME` | the bot from BotFather |
| `APP_URL` | public https URL of the app |
| `WEBHOOK_SECRET` | Telegram webhook secret (verified on every update) |
| `CRON_SECRET` | secret for `POST /api/cron/tick` (≥16 chars) |
| `APP_SECRET` | signs one-time `.ics`/`.xlsx` download links |
| `ADMIN_IDS` | comma-separated Telegram IDs of super-admins |
| `ACTIVE_LANGUAGES` | Languages available in the Mini App and `/lang`: `ru,en`, `uk,en`, or `ru,en,uk` (default: `ru,en`) |
| `DEV_AUTH`, `DEMO_MODE` | development only; forbidden in production |
| `OUTBOX_PER_TICK` | max messages per cron tick (default 500; broadcasts are sent in batches of 25) |

Secrets live **only** in `.env` (git-ignored and docker-ignored).

### Languages
Russian, English, and Ukrainian locales are included. `ACTIVE_LANGUAGES` is a comma-separated list of unique language codes from `ru,en,uk`; an empty or invalid value prevents startup. Configure it in the deployment environment (for example, Vercel Environment Variables), not in the admin panel. The business default language must be enabled. A new user receives their Telegram language if it is supported and enabled; otherwise, the business default is used. A user's later manual selection is saved in their profile.

Service and category names, as well as service descriptions, can be translated into languages in `ACTIVE_LANGUAGES`. The business default language is used for the primary value; translation fields are shown only for enabled languages. If a translation is missing, clients see the primary value. The Ukrainian locale also translates system UI, bot messages, notifications, Excel headers, and calendar event text.

---

## Architecture

```
src/
  app/               pages (/, /admin, /master) and API (/api/client|master|admin|cron|telegram|dl|health)
  components/        Mini App, admin and master UI
  locales/           ALL texts (ru, en, admin) — no user-facing strings in code
  server/services/   ALL business logic (slots, booking, cron, broadcast, export, …)
  server/bot/        thin grammY adapter → services
  db/                Drizzle schema;  drizzle/ — SQL migrations
tests/               Vitest: pure functions, permissions, races, cron
```

### Slots
* `computeSlots(data, now)` (`src/server/services/slots/compute-slots.ts`) is a **pure function**: no DB, no `Date.now()`; everything arrives as arguments. It works in business-local wall-clock time with an IANA timezone via Luxon and handles **DST** (a non-existent hour is skipped; a repeated hour yields distinct UTC instants).
* `slots.service.ts` is a separate wrapper that reads the DB (schedule, days off, vacations, busy intervals).
* The DB stores `timestamptz` (UTC); the schedule is stored as local `HH:mm`.
* A slot honours: schedule, breaks, days off/vacations, `min_notice`, `max_advance_days`, step, buffer and existing bookings; with "any master" the least loaded master is chosen.

### Double booking is impossible
A PostgreSQL-level constraint (`btree_gist`, migration `0001_exclusion.sql`):
```sql
EXCLUDE USING gist (master_id WITH =, tstzrange(start_at, blocked_until, '[)') WITH &&)
WHERE (status IN ('pending','confirmed'))
```
`blocked_until = end + buffer`. With 20 parallel requests exactly one succeeds and the rest get `SLOT_TAKEN` (tested at both service and HTTP level). With "any master", a lost race falls through to the next free master. Rescheduling is a single transaction: row lock → re-check the slot → `UPDATE`.

### Authorization
Only the signature of Telegram `initData` (HMAC-SHA256, `auth_date` ≤ 24 h) in `Authorization: tma <initData>`. A user id in the body/query is **never accepted** (extra fields are stripped by Zod). Permissions are enforced server-side: client / master (own bookings & schedule only) / admin.

### No long-running process: cron
The `cron` sidecar calls `POST /api/cron/tick` with the secret (`x-cron-secret`) every minute. One tick does:
1. auto-cancel unconfirmed bookings (`pending_autocancel_min`);
2. reminders 24 h and 2 h before;
3. morning digest to masters;
4. expand broadcasts into the queue (chunks of 1000 users);
5. send the queue in batches of 25 messages (up to `OUTBOX_PER_TICK`).

No duplicates: rows are claimed with `FOR UPDATE SKIP LOCKED`, notifications are idempotent by `dedupe_key`, and messages stuck after a crash are picked up again once their lock expires. Two parallel ticks and a restart in between are safe (covered by tests). Without Docker, trigger the tick from any scheduler: `curl -X POST -H "x-cron-secret: $CRON_SECRET" https://domain/api/cron/tick`.

### Business settings
IANA timezone, slot step 15/30/60, buffer, minimum notice, max days ahead, cancel-before hours, auto/manual confirmation, 24 h / 2 h reminders, active-bookings limit per client, auto-cancel of unconfirmed bookings, digest hour, currency.

## Backups
```bash
./scripts/backup.sh                        # dump to ./backups/*.sql.gz, last 14 kept
./scripts/restore.sh backups/<file>.sql.gz # restore (asks for confirmation)
```
Daily host cron: `30 3 * * * cd /opt/bookingbot && ./scripts/backup.sh >> backups/backup.log 2>&1`. Copy `backups/` off the server.

## Updating
```bash
git pull && docker compose up -d --build   # migrate applies new migrations automatically
```
Migrations: `npm run db:generate` (after editing `src/db/schema.ts`). The exclusion constraint lives in a hand-written migration — do not delete it.

## Extending: payments
`src/server/services/payment/payment-provider.ts` defines the `PaymentProvider` interface (default: `DisabledPaymentProvider`). Implement it and call it from `booking.service.ts`.

## Troubleshooting
* **Mini App says "Open inside Telegram"** — the page was opened in a regular browser (a Telegram signature is required).
* **401 inside Telegram** — wrong `BOT_TOKEN` in `.env`, or the device clock is far off (initData older than 24 h).
* **Bot is silent** — check `docker compose logs app`, re-run `set-webhook.mjs`, make sure `APP_URL` is reachable over https.
* **No reminders** — `docker compose logs cron`; `CRON_SECRET` must match in `.env` and the `cron` container.
* **App won't start in production** — turn off `DEV_AUTH` and `DEMO_MODE`.
