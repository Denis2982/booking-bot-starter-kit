import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const tg = (name: string) => bigint(name, { mode: "number" });

/** Single-row settings table (id is always 1). Business has exactly one tenant. */
export const settings = pgTable(
  "settings",
  {
    id: integer("id").primaryKey().default(1),
    businessName: text("business_name").notNull().default("My Business"),
    businessAddress: text("business_address").notNull().default(""),
    businessPhone: text("business_phone").notNull().default(""),
    timezone: text("timezone").notNull().default("Europe/Moscow"),
    slotStepMin: integer("slot_step_min").notNull().default(30),
    bufferMin: integer("buffer_min").notNull().default(0),
    minNoticeMin: integer("min_notice_min").notNull().default(60),
    maxAdvanceDays: integer("max_advance_days").notNull().default(30),
    cancelBeforeHours: integer("cancel_before_hours").notNull().default(24),
    confirmationMode: text("confirmation_mode").notNull().default("auto"),
    reminder24hEnabled: boolean("reminder_24h_enabled").notNull().default(true),
    reminder2hEnabled: boolean("reminder_2h_enabled").notNull().default(true),
    maxActiveBookings: integer("max_active_bookings").notNull().default(3),
    pendingAutocancelMin: integer("pending_autocancel_min").notNull().default(120),
    digestHour: integer("digest_hour").notNull().default(8),
    currency: text("currency").notNull().default("₽"),
    defaultLanguage: text("default_language").notNull().default("ru"),
  },
  (t) => [
    check("settings_single_row", sql`${t.id} = 1`),
    check("settings_step", sql`${t.slotStepMin} in (15, 30, 60)`),
    check("settings_confirmation", sql`${t.confirmationMode} in ('auto', 'manual')`),
    check("settings_nonneg", sql`${t.bufferMin} >= 0 and ${t.minNoticeMin} >= 0 and ${t.maxAdvanceDays} >= 1 and ${t.cancelBeforeHours} >= 0 and ${t.maxActiveBookings} >= 1`),
  ],
);

/** Admins added from the panel. Admins from ADMIN_IDS env are always admins and are not stored here. */
export const admins = pgTable("admins", {
  telegramId: tg("telegram_id").primaryKey(),
  addedBy: tg("added_by"),
  createdAt: tstz("created_at").notNull().defaultNow(),
});

/** Clients. telegram_id is NULL for walk-in clients created manually by an admin. */
export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    telegramId: tg("telegram_id").unique(),
    firstName: text("first_name").notNull().default(""),
    lastName: text("last_name").notNull().default(""),
    username: text("username"),
    language: text("language").notNull().default("ru"),
    phone: text("phone"),
    notes: text("notes").notNull().default(""),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    blacklisted: boolean("blacklisted").notNull().default(false),
    botBlocked: boolean("bot_blocked").notNull().default(false),
    createdAt: tstz("created_at").notNull().defaultNow(),
    lastSeenAt: tstz("last_seen_at").notNull().defaultNow(),
  },
  (t) => [check("users_lang", sql`${t.language} in ('ru', 'en', 'uk')`)],
);

export const masters = pgTable("masters", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  bio: text("bio").notNull().default(""),
  telegramId: tg("telegram_id").unique(),
  inviteToken: text("invite_token").unique(),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: tstz("created_at").notNull().defaultNow(),
});

export const categories = pgTable("categories", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  nameRu: text("name_ru"),
  nameEn: text("name_en"),
  nameUk: text("name_uk"),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const services = pgTable(
  "services",
  {
    id: serial("id").primaryKey(),
    categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    nameRu: text("name_ru"),
    nameEn: text("name_en"),
    nameUk: text("name_uk"),
    description: text("description").notNull().default(""),
    descriptionRu: text("description_ru").notNull().default(""),
    descriptionEn: text("description_en").notNull().default(""),
    descriptionUk: text("description_uk").notNull().default(""),
    durationMin: integer("duration_min").notNull(),
    price: integer("price").notNull().default(0),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [check("services_duration", sql`${t.durationMin} > 0 and ${t.price} >= 0`)],
);

export const masterServices = pgTable(
  "master_services",
  {
    masterId: integer("master_id").notNull().references(() => masters.id, { onDelete: "cascade" }),
    serviceId: integer("service_id").notNull().references(() => services.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.masterId, t.serviceId] })],
);

/** Weekly schedule in business-local wall-clock time. kind = work | break. Several rows per weekday allowed. */
export const scheduleRules = pgTable(
  "schedule_rules",
  {
    id: serial("id").primaryKey(),
    masterId: integer("master_id").notNull().references(() => masters.id, { onDelete: "cascade" }),
    weekday: smallint("weekday").notNull(),
    kind: text("kind").notNull().default("work"),
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
  },
  (t) => [
    index("schedule_rules_master_idx").on(t.masterId),
    check("schedule_rules_weekday", sql`${t.weekday} between 1 and 7`),
    check("schedule_rules_kind", sql`${t.kind} in ('work', 'break')`),
  ],
);

export const scheduleDaysOff = pgTable(
  "schedule_days_off",
  {
    id: serial("id").primaryKey(),
    masterId: integer("master_id").notNull().references(() => masters.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
  },
  (t) => [uniqueIndex("schedule_days_off_uq").on(t.masterId, t.date)],
);

export const scheduleTimeOff = pgTable(
  "schedule_time_off",
  {
    id: serial("id").primaryKey(),
    masterId: integer("master_id").notNull().references(() => masters.id, { onDelete: "cascade" }),
    dateFrom: date("date_from", { mode: "string" }).notNull(),
    dateTo: date("date_to", { mode: "string" }).notNull(),
    note: text("note").notNull().default(""),
  },
  (t) => [index("schedule_time_off_master_idx").on(t.masterId), check("schedule_time_off_range", sql`${t.dateTo} >= ${t.dateFrom}`)],
);

/**
 * Bookings. Overlap protection is an EXCLUDE constraint (see migration `exclusion`):
 *   EXCLUDE USING gist (master_id WITH =, tstzrange(start_at, blocked_until, '[)') WITH &&)
 *   WHERE (status IN ('pending','confirmed'))
 * blocked_until = end_at + buffer at the moment of booking.
 */
export const bookings = pgTable(
  "bookings",
  {
    id: serial("id").primaryKey(),
    masterId: integer("master_id").notNull().references(() => masters.id, { onDelete: "restrict" }),
    clientId: integer("client_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    startAt: tstz("start_at").notNull(),
    endAt: tstz("end_at").notNull(),
    blockedUntil: tstz("blocked_until").notNull(),
    status: text("status").notNull().default("pending"),
    clientName: text("client_name").notNull(),
    clientPhone: text("client_phone").notNull().default(""),
    comment: text("comment").notNull().default(""),
    totalPrice: integer("total_price").notNull().default(0),
    totalDurationMin: integer("total_duration_min").notNull(),
    source: text("source").notNull().default("client"),
    cancelledBy: text("cancelled_by"),
    cancelReason: text("cancel_reason"),
    bookedAt: tstz("booked_at").notNull().defaultNow(),
    confirmedAt: tstz("confirmed_at"),
    reminder24QueuedAt: tstz("reminder_24_queued_at"),
    reminder2QueuedAt: tstz("reminder_2_queued_at"),
    createdAt: tstz("created_at").notNull().defaultNow(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("bookings_master_start_idx").on(t.masterId, t.startAt),
    index("bookings_client_idx").on(t.clientId),
    index("bookings_status_start_idx").on(t.status, t.startAt),
    check("bookings_status", sql`${t.status} in ('pending', 'confirmed', 'declined', 'cancelled', 'completed', 'no_show')`),
    check("bookings_range", sql`${t.endAt} > ${t.startAt} and ${t.blockedUntil} >= ${t.endAt}`),
  ],
);

export const bookingItems = pgTable(
  "booking_items",
  {
    id: serial("id").primaryKey(),
    bookingId: integer("booking_id").notNull().references(() => bookings.id, { onDelete: "cascade" }),
    serviceId: integer("service_id").references(() => services.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    nameRu: text("name_ru"),
    nameEn: text("name_en"),
    nameUk: text("name_uk"),
    durationMin: integer("duration_min").notNull(),
    price: integer("price").notNull(),
  },
  (t) => [index("booking_items_booking_idx").on(t.bookingId)],
);

/** Outbox of Telegram messages. Claimed with FOR UPDATE SKIP LOCKED; dedupe_key makes enqueueing idempotent. */
export const outbox = pgTable(
  "outbox",
  {
    id: serial("id").primaryKey(),
    kind: text("kind").notNull(),
    priority: smallint("priority").notNull().default(0),
    chatId: tg("chat_id").notNull(),
    userId: integer("user_id"),
    text: text("text").notNull(),
    buttons: jsonb("buttons"),
    dedupeKey: text("dedupe_key").notNull().unique(),
    broadcastId: integer("broadcast_id"),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    runAt: tstz("run_at").notNull().defaultNow(),
    lockedUntil: tstz("locked_until"),
    lastError: text("last_error"),
    sentAt: tstz("sent_at"),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("outbox_claim_idx").on(t.status, t.priority, t.runAt),
    index("outbox_broadcast_idx").on(t.broadcastId),
    check("outbox_status", sql`${t.status} in ('pending', 'processing', 'sent', 'failed')`),
  ],
);

export const broadcasts = pgTable(
  "broadcasts",
  {
    id: serial("id").primaryKey(),
    text: text("text").notNull(),
    segment: jsonb("segment").notNull(),
    status: text("status").notNull().default("expanding"),
    cursorUserId: integer("cursor_user_id").notNull().default(0),
    totalCount: integer("total_count").notNull().default(0),
    createdBy: tg("created_by"),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [check("broadcasts_status", sql`${t.status} in ('expanding', 'sending', 'done')`)],
);
