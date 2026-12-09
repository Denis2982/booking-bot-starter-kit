# BookingBot — онлайн-запись в Telegram (Mini App + бот)

🇷🇺 Русский · [🇬🇧 English](README.en.md)

Готовое решение для **одного бизнеса**: салон, барбершоп, мастер, репетитор. Клиенты записываются в Telegram Mini App, мастера и админ управляют записями в Mini App и получают уведомления от бота.

**Стек:** Next.js (App Router) · TypeScript strict · PostgreSQL · Drizzle ORM + SQL-миграции · grammY (webhook) · Tailwind · Zustand · TanStack Query · Zod · Luxon · exceljs · Vitest · Docker Compose.

## Что внутри

| Роль | Возможности |
|---|---|
| **Клиент** | запись за 4 шага (услуги → мастер/«любой» → дата и слот → контакты), несколько услуг (время и цена суммируются), «Мои записи», отмена (не позднее N часов), перенос одной транзакцией, RU/EN из Telegram, светлая/тёмная тема, MainButton/BackButton, кнопка «в календарь» (.ics) |
| **Мастер** | `/master`: только свои записи и график; подтвердить / отклонить, «пришёл» / «не пришёл»; быстрые кнопки подтверждения прямо в чате; утренний дайджест |
| **Админ** | `/admin`: дашборд, записи (фильтры, ручное создание, статусы), услуги и категории, мастера и графики (неделя, несколько интервалов, перерывы, выходные, отпуск), клиенты (история, заметки, теги, чёрный список), рассылка по сегментам, Excel (записи и клиенты), настройки, назначение админов |

Не входит (осознанно): оплата (есть интерфейс-заглушка `PaymentProvider`), мультитенантность, Google Calendar, SMS, запись целиком в чате, промокоды, отзывы, Vercel.

---

## Быстрый старт за 30 минут (Docker)

Нужно: сервер с Docker + Docker Compose, домен с **HTTPS** (Telegram Mini App работает только по https).

### 1. Создайте бота (3 мин)
1. В [@BotFather](https://t.me/BotFather): `/newbot` → получите **токен** и **username** бота.
2. Узнайте свой Telegram ID в [@userinfobot](https://t.me/userinfobot) — это будет первый админ.

### 2. Настройте `.env` (5 мин)
```bash
git clone <repo> bookingbot && cd bookingbot
cp .env.example .env
# сгенерируйте секреты:
openssl rand -hex 24   # → WEBHOOK_SECRET
openssl rand -hex 24   # → CRON_SECRET
openssl rand -hex 24   # → APP_SECRET
openssl rand -hex 16   # → POSTGRES_PASSWORD
```
Заполните в `.env`: `BOT_TOKEN`, `BOT_USERNAME` (без @), `APP_URL` (https://ваш-домен), `ADMIN_IDS` (ваш ID, через запятую — несколько), `WEBHOOK_SECRET`, `CRON_SECRET`, `APP_SECRET`, `POSTGRES_PASSWORD`.
`DEV_AUTH` и `DEMO_MODE` оставьте `false` — в production приложение **откажется стартовать**, если они включены.

### 3. Запустите (5 мин)
```bash
docker compose up -d --build
```
Поднимутся 4 сервиса: `postgres`, `migrate` (одноразово применяет миграции и завершается), `app` (порт 3000), `cron` (раз в минуту вызывает `POST /api/cron/tick`).
Проверка: `curl http://localhost:3000/api/health` → `{"ok":true,...}`.

### 4. HTTPS (10 мин)
Любой реверс-прокси на `localhost:3000`. Пример с Caddy (`/etc/caddy/Caddyfile`, сертификат выпускается автоматически):
```
booking.example.com {
    reverse_proxy localhost:3000
}
```

### 5. Подключите вебхук (1 мин)
```bash
docker compose run --rm app node scripts/set-webhook.mjs
```
Скрипт регистрирует webhook (с секретом), команды бота и кнопку меню «Записаться». Напишите боту `/start`.

### 6. Первичная настройка (5 мин)
Откройте бота → `/start` → «⚙️ Админка»:
1. **Настройки:** название, адрес, часовой пояс (IANA, напр. `Europe/Moscow`), шаг слота, буфер, правила отмены, подтверждение (auto/manual), напоминания.
2. **Услуги:** категории и услуги (длительность, цена, EN-название по желанию).
3. **Мастера:** добавьте мастера, отметьте его услуги, задайте **график** (несколько интервалов и перерывов в день, выходные, отпуск).
4. **Привязка мастера к Telegram:** кнопка «🔗 Создать ссылку-приглашение» → отправьте мастеру одноразовую ссылку `t.me/<bot>?start=master_…` (или впишите его Telegram ID в карточке мастера). Мастер получит кнопку «🧰 Кабинет мастера».
5. **Админы:** `ADMIN_IDS` в `.env` + раздел «Настройки → Администраторы» (добавлять/удалять).

### Демо-данные (по желанию)
```bash
docker compose run --rm app npx tsx scripts/seed.ts          # демо-барбершоп (только в пустую БД)
docker compose run --rm app npx tsx scripts/seed.ts --reset  # ВНИМАНИЕ: стирает все данные и заполняет заново
```

---

## Локальная разработка
```bash
cp .env.example .env     # DATABASE_URL на локальный Postgres; DEV_AUTH=true для входа из браузера
npm ci
npm run db:migrate       # применить миграции
npm run seed             # демо-данные
npm run dev              # http://localhost:3000?as=admin  (as=client | master | admin)
npm test                 # Vitest (нужен Postgres: тесты сами создают временную БД)
```
`DEV_AUTH=true` (любой Telegram ID, `?dev=123`) или `DEMO_MODE=true` (только демо-ID `?as=…`) работают **только вне production**.
Тесты: `npm test`. БД для тестов берётся из `TEST_DATABASE_URL` или `DATABASE_URL`; пользователь должен иметь право `CREATE DATABASE`.

## Переменные окружения
| Переменная | Назначение |
|---|---|
| `DATABASE_URL` | строка подключения (в compose подставляется автоматически) |
| `POSTGRES_USER / PASSWORD / DB` | учётка и БД контейнера postgres |
| `BOT_TOKEN`, `BOT_USERNAME` | бот из BotFather |
| `APP_URL` | публичный https-URL приложения |
| `WEBHOOK_SECRET` | секрет вебхука Telegram (проверяется на каждом апдейте) |
| `CRON_SECRET` | секрет `POST /api/cron/tick` (≥16 символов) |
| `APP_SECRET` | подпись одноразовых ссылок на `.ics`/`.xlsx` |
| `ADMIN_IDS` | Telegram ID супер-админов через запятую |
| `DEV_AUTH`, `DEMO_MODE` | только для разработки; в production запрещены |
| `OUTBOX_PER_TICK` | максимум сообщений за один tick (по умолчанию 500; рассылка идёт порциями по 25) |

Секреты хранятся **только** в `.env` (он в `.gitignore` и `.dockerignore`).

---

## Архитектура

```
src/
  app/               страницы (/, /admin, /master) и API (/api/client|master|admin|cron|telegram|dl|health)
  components/        UI Mini App, админки, кабинета мастера
  locales/           ВСЕ тексты (ru, en, admin) — в коде строк для пользователя нет
  server/services/   ВСЯ бизнес-логика (слоты, бронирование, cron, рассылка, экспорт, …)
  server/bot/        тонкий адаптер grammY → сервисы
  db/                схема Drizzle;  drizzle/ — SQL-миграции
tests/               Vitest: чистые функции, права, гонки, cron
```

### Слоты
* `computeSlots(data, now)` (`src/server/services/slots/compute-slots.ts`) — **чистая функция**: без БД, без `Date.now()`, всё приходит аргументами. Работает с локальным временем бизнеса и IANA-таймзоной через Luxon, корректно переживает **DST** (несуществующий час пропускается, повторяющийся даёт разные UTC-моменты).
* `slots.service.ts` — отдельная обёртка, читающая БД (график, выходные, отпуск, занятые интервалы).
* В БД время хранится как `timestamptz` (UTC), график — как локальные `HH:mm`.
* Слот проверяет: график, перерывы, выходные/отпуск, `min_notice`, `max_advance_days`, шаг, буфер, существующие записи; при «любой мастер» выбирается наименее загруженный.

### Двойная запись невозможна
Констрейнт на уровне PostgreSQL (`btree_gist`, миграция `0001_exclusion.sql`):
```sql
EXCLUDE USING gist (master_id WITH =, tstzrange(start_at, blocked_until, '[)') WITH &&)
WHERE (status IN ('pending','confirmed'))
```
`blocked_until = end + buffer`. При гонке из 20 параллельных запросов успешен ровно один, остальные получают `SLOT_TAKEN` (есть тесты на уровне сервиса и HTTP). Для «любого мастера» при проигрыше гонки пробуется следующий свободный мастер. Перенос — одна транзакция: блокировка записи → перепроверка слота → `UPDATE`.

### Авторизация
Только подпись Telegram `initData` (HMAC-SHA256, `auth_date` не старше 24 ч) в заголовке `Authorization: tma <initData>`. `user id` из тела/запроса **не принимается** (лишние поля отбрасываются Zod). Права проверяются на сервере: клиент / мастер (только свои записи и график) / админ.

### Нет постоянного процесса: cron
Sidecar `cron` каждую минуту вызывает `POST /api/cron/tick` с секретом (`x-cron-secret`). За один tick:
1. автоотмена неподтверждённых записей (`pending_autocancel_min`);
2. напоминания за 24 ч и 2 ч;
3. утренний дайджест мастерам;
4. разворачивание рассылки в очередь (чанками по 1000 пользователей);
5. отправка очереди порциями по 25 сообщений (до `OUTBOX_PER_TICK`).

Дублей нет: строки захватываются `FOR UPDATE SKIP LOCKED`, уведомления идемпотентны по `dedupe_key`, а «зависшие» после падения сообщения возвращаются в работу по истечении блокировки. Два параллельных tick и перезапуск между ними безопасны (покрыто тестами). Если у вас нет Docker, вызывайте tick любым планировщиком: `curl -X POST -H "x-cron-secret: $CRON_SECRET" https://домен/api/cron/tick`.

### Настройки бизнеса
Таймзона IANA, шаг слота 15/30/60, буфер, минимум до записи, максимум вперёд, отмена не позднее N часов, подтверждение auto/manual, напоминания 24 ч / 2 ч, лимит активных записей на клиента, автоотмена неподтверждённых, час дайджеста, валюта.

## Резервные копии
```bash
./scripts/backup.sh                        # дамп в ./backups/*.sql.gz, хранятся последние 14
./scripts/restore.sh backups/<файл>.sql.gz # восстановление (спросит подтверждение)
```
Ежедневный бэкап по cron хоста: `30 3 * * * cd /opt/bookingbot && ./scripts/backup.sh >> backups/backup.log 2>&1`. Копируйте `backups/` за пределы сервера.

## Обновление
```bash
git pull && docker compose up -d --build   # migrate применит новые миграции автоматически
```
Миграции: `npm run db:generate` (после правки `src/db/schema.ts`). Ограничение-исключение лежит в ручной миграции — не удаляйте её.

## Расширение: оплата
`src/server/services/payment/payment-provider.ts` — интерфейс `PaymentProvider` (по умолчанию `DisabledPaymentProvider`). Реализуйте его и вызовите из `booking.service.ts`.

## Решение проблем
* **Mini App пишет «Откройте внутри Telegram»** — страница открыта в обычном браузере (нужна подпись Telegram).
* **401 при открытии из Telegram** — неверный `BOT_TOKEN` в `.env` или у устройства сильно сбито время (initData старше 24 ч).
* **Бот молчит** — проверьте `docker compose logs app`, повторите `set-webhook.mjs`, убедитесь, что `APP_URL` доступен по https.
* **Не приходят напоминания** — `docker compose logs cron`, `CRON_SECRET` в `.env` и в контейнере `cron` должен совпадать.
* **Приложение не стартует в production** — выключите `DEV_AUTH` и `DEMO_MODE`.
