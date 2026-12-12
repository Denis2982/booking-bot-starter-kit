# BookingBot deployment and handover

This guide is for the owner of an installation or the person deploying it for one business.

## Choose a hosting option

- **Docker Compose on a VPS** is the recommended production setup. The app, PostgreSQL and scheduled tasks run as containers on one server. You need an HTTPS domain and regular backups.
- **Vercel + Neon** is suitable for a demo, testing, or hosting the app with managed PostgreSQL. Reminders and other background work require a separate scheduler that calls the API every minute.

Each business needs its own app, database, Telegram bot, domain and secrets. This project is not a multi-tenant SaaS platform.

## Requirements

- A Telegram bot created with [@BotFather](https://t.me/BotFather).
- A public HTTPS domain. Telegram Mini Apps do not work over HTTP.
- Docker Engine with Docker Compose v2 for the Docker option.
- Hosting and PostgreSQL provider accounts for Vercel; this guide uses Vercel and Neon.
- The Telegram ID of the first administrator. It can be obtained from a Telegram ID bot such as [@userinfobot](https://t.me/userinfobot).

## Prepare the Telegram bot

1. Create a bot in BotFather with `/newbot`.
2. Save its token and username. The token is a secret: do not publish or send it in chats or support tickets.
3. Get the first administrator's Telegram ID.
4. Do not register the webhook until the app is available at its final HTTPS URL and all required environment variables are set.

## Docker Compose production deployment

### 1. Prepare the server and project files

Install Docker Engine with `docker compose` support. Copy the project files to the server and open the project root. Point the domain's DNS record to the server.

Create `.env` from the template:

```bash
cp .env.example .env
```

`.env` contains secrets. Do not put it in Git, a source archive, or public logs.

### 2. Generate separate secrets

On a server with OpenSSL, run the following command separately for each secret:

```bash
openssl rand -hex 32
```

Put separate results in `WEBHOOK_SECRET`, `CRON_SECRET`, `APP_SECRET` and `POSTGRES_PASSWORD`. Do not reuse a value for multiple variables. A hexadecimal `POSTGRES_PASSWORD` avoids characters that can interfere with Docker Compose interpolation.

### 3. Fill in `.env`

Set:

| Variable | Value |
|---|---|
| `BOT_TOKEN` | Token from BotFather |
| `BOT_USERNAME` | Bot username without `@` |
| `APP_URL` | Public HTTPS app URL with no trailing `/` |
| `WEBHOOK_SECRET` | Random webhook secret |
| `CRON_SECRET` | Separate random secret for the scheduled endpoint |
| `APP_SECRET` | Separate random secret used to sign calendar and export links |
| `ADMIN_IDS` | Comma-separated Telegram IDs of administrators |
| `POSTGRES_PASSWORD` | Strong random PostgreSQL password |
| `ACTIVE_LANGUAGES` | Enabled locales, e.g. `ru,en` or `ru,en,uk` |

`POSTGRES_USER` and `POSTGRES_DB` can keep their `.env.example` values or be customized. Docker Compose overrides `DATABASE_URL` to point to the PostgreSQL container. Keep `DEV_AUTH=false` and `DEMO_MODE=false` in production.

Never put real secret values in documentation or Git. For Vercel, set variables in the project's environment settings, not in a committed `.env` file.

### 4. Start the containers

```bash
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 migrate app cron
```

Compose starts:

- `postgres` — PostgreSQL with the persistent Docker volume `pgdata`;
- `migrate` — applies SQL migrations and exits;
- `app` — the Next.js application;
- `cron` — calls the app's background endpoint every minute.

The app starts after migrations succeed. Check the app and its database connection:

```bash
curl --fail http://localhost:3000/api/health
```

The response should contain `"ok":true`.

### 5. Configure HTTPS and network access

Telegram requires HTTPS. Configure a reverse proxy such as Caddy on ports 80/443 and proxy requests to `localhost:3000`:

```text
booking.example.com {
    reverse_proxy localhost:3000
}
```

Expose only the required web ports. Do not expose PostgreSQL to the internet, and configure the firewall so port `3000` cannot be accessed directly from the public network. Check `/api/health` through the HTTPS domain.

### 6. Register the webhook

From the project root, run:

```bash
docker compose run --rm app node scripts/set-webhook.mjs
```

The script registers the Telegram webhook, bot commands and an initial menu button. After the user's first `/start`, the bot sets the menu button to that user's language. If the domain, bot token or webhook secret changes, update the environment and register the webhook again.

### 7. Configure the business

Open the bot, send `/start`, then open the admin panel.

1. Set the business name, address, phone, currency and IANA timezone, e.g. `Europe/Kyiv` or `Europe/London`.
2. Make sure the business's default language is included in `ACTIVE_LANGUAGES`.
3. Create service categories and services; set duration, price and translations for enabled languages.
4. Add masters, assign services and configure schedules, breaks, days off and vacations.
5. Link each master to Telegram using a one-time invitation link or Telegram ID. A master needs an available Telegram chat with the bot to receive notifications and digests.
6. Check booking confirmation mode, cancellation deadline, reminders, minimum notice, maximum booking horizon and timezone.
7. Hand over access securely. Make sure the customer owns their accounts and tokens.

`ACTIVE_LANGUAGES` is an environment variable, not an admin setting. After changing it, update the deployment environment and restart or redeploy the app.

## Vercel + Neon demo and testing

Use separate Vercel and Neon projects and a test Telegram bot. Do not point the demo bot or test data at a production database. Configure preview and production environment variables separately.

1. Connect the Git repository to Vercel and create a separate Neon PostgreSQL project.
2. Add the variables from `.env.example` to Vercel. At minimum: `DATABASE_URL`, `BOT_TOKEN`, `BOT_USERNAME`, `APP_URL`, `WEBHOOK_SECRET`, `CRON_SECRET`, `APP_SECRET`, `ADMIN_IDS` and `ACTIVE_LANGUAGES`. Keep `DEV_AUTH` and `DEMO_MODE` disabled in production.
3. Set `APP_URL` to the exact public HTTPS domain used by the Mini App and Telegram webhook.
4. Apply migrations to the intended database with `npm run db:migrate`. The script reads `DATABASE_URL` from the local `.env`; for Neon migrations, set it to the target database's direct (non-pooled) URL. Then set the Vercel runtime connection to the same database. Do not run `seed --reset` on a database containing data you need.
5. Deploy to Vercel and check `https://your-domain/api/health`.
6. After environment variables and the URL are set, register the webhook from an environment that has `BOT_TOKEN`, `WEBHOOK_SECRET` and `APP_URL`:

   ```bash
   npm run webhook:set
   ```

   This command reads values from `.env`; do not create or commit a file containing production secrets. If the Vercel project has no local `.env`, run the equivalent script from a trusted environment with the required variables.

### Background tasks on Vercel

Reminders and the broadcast queue require regular `POST /api/cron/tick` calls. Configure Vercel Cron or an external scheduler to run **every minute**. Check that the selected platform and plan allow this frequency.

Pass `CRON_SECRET` in the `x-cron-secret` HTTP header. Never put it in the URL, source code or public logs. Check scheduler logs and the endpoint after setup. If calls are more than one minute apart, reminders and broadcasts may be delayed.

## Pre-handover and production checklist

- [ ] `docker compose ps` shows healthy `postgres` and `app`; migrations completed successfully.
- [ ] The HTTPS domain opens and `/api/health` returns `"ok":true`.
- [ ] `/start` opens the Mini App; the user's language and menu button are correct.
- [ ] A client can select a service, master, date and available slot, create a booking and see it under “My bookings”.
- [ ] The admin can see the booking and change its status.
- [ ] The master receives a notification and sees only their own bookings.
- [ ] Cancellation and rescheduling within the allowed window work; late actions are rejected.
- [ ] The scheduler calls the cron endpoint and sends the secret only in the header; test reminders and the digest with test data.
- [ ] `npm run lint`, `npm run typecheck` and `npm run build` pass; integration tests use a separate test PostgreSQL database.
- [ ] `.env`, database dumps and secrets are not included in the archive, Git or customer-facing logs.

Use a test user and test bookings for manual checks. Removing a test database or its data is irreversible; confirm the target environment and backup before doing so.

## Backups and recovery

For Docker on a Linux server, the project includes:

```bash
./scripts/backup.sh
./scripts/restore.sh backups/bookingbot-YYYYMMDD-HHMMSS.sql.gz
```

The scripts create a gzipped PostgreSQL dump, retain the latest 14 local copies and require explicit confirmation before restoring. They are intended for Bash and Docker Compose. The dump contains the database, not `.env`; store configuration and secrets separately and securely.

Example daily host cron job (03:30 in the server's timezone):

```cron
30 3 * * * cd /opt/bookingbot && ./scripts/backup.sh >> backups/backup.log 2>&1
```

Copy backups off the server and periodically test a restore to a separate database. Before restoring production, stop the app and verify the database name and backup file: restore replaces the current data.

For Neon, configure and verify the backups and recovery options available for the specific project. Automated backups do not replace restore testing or an independent copy of critical data.

## Updates and ongoing operations

1. Identify the current project version and create a database backup.
2. Update only from a verified release. Do not replace `.env`, the persistent PostgreSQL volume or unknown local data.
3. For a Git installation, fetch the update and rebuild with `docker compose up -d --build`. The `migrate` service automatically applies new versioned migrations.
4. For an archive installation, extract the new release separately, transfer only the required `.env`, then start Compose after confirming the expected volume and database are selected.
5. After updating, check migration logs, `/api/health`, creating and changing a test booking, notifications and cron.

The installation owner is responsible for hosting, domain and database accounts, Telegram bot access, current contact details, backups, access control and an update plan.

## Troubleshooting

| Symptom | Check |
|---|---|
| App does not start | `docker compose ps`, `docker compose logs app migrate`; check `.env`, database access and migration completion |
| `/api/health` returns an error | `DATABASE_URL`, PostgreSQL status and app logs |
| Bot does not respond | `BOT_TOKEN`, `WEBHOOK_SECRET`, `APP_URL`, app logs and Telegram webhook status |
| Mini App does not open | Public HTTPS URL, menu button, `/start` and domain configuration |
| No reminders or broadcasts | Docker cron or external scheduler logs, call frequency and `x-cron-secret` header |
| No available slots | Business timezone, master schedule, assigned services, days off/vacations, existing bookings and service durations |
| Wrong language | `ACTIVE_LANGUAGES`, business default language and the user's saved language |
