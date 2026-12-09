CREATE TABLE "admins" (
	"telegram_id" bigint PRIMARY KEY NOT NULL,
	"added_by" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "booking_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"booking_id" integer NOT NULL,
	"service_id" integer,
	"name" text NOT NULL,
	"name_en" text,
	"duration_min" integer NOT NULL,
	"price" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" serial PRIMARY KEY NOT NULL,
	"master_id" integer NOT NULL,
	"client_id" integer NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"blocked_until" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"client_name" text NOT NULL,
	"client_phone" text DEFAULT '' NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"total_price" integer DEFAULT 0 NOT NULL,
	"total_duration_min" integer NOT NULL,
	"source" text DEFAULT 'client' NOT NULL,
	"cancelled_by" text,
	"cancel_reason" text,
	"booked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	"reminder_24_queued_at" timestamp with time zone,
	"reminder_2_queued_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bookings_status" CHECK ("bookings"."status" in ('pending', 'confirmed', 'declined', 'cancelled', 'completed', 'no_show')),
	CONSTRAINT "bookings_range" CHECK ("bookings"."end_at" > "bookings"."start_at" and "bookings"."blocked_until" >= "bookings"."end_at")
);
--> statement-breakpoint
CREATE TABLE "broadcasts" (
	"id" serial PRIMARY KEY NOT NULL,
	"text" text NOT NULL,
	"segment" jsonb NOT NULL,
	"status" text DEFAULT 'expanding' NOT NULL,
	"cursor_user_id" integer DEFAULT 0 NOT NULL,
	"total_count" integer DEFAULT 0 NOT NULL,
	"created_by" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "broadcasts_status" CHECK ("broadcasts"."status" in ('expanding', 'sending', 'done'))
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"name_en" text,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "master_services" (
	"master_id" integer NOT NULL,
	"service_id" integer NOT NULL,
	CONSTRAINT "master_services_master_id_service_id_pk" PRIMARY KEY("master_id","service_id")
);
--> statement-breakpoint
CREATE TABLE "masters" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"bio" text DEFAULT '' NOT NULL,
	"telegram_id" bigint,
	"invite_token" text,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "masters_telegram_id_unique" UNIQUE("telegram_id"),
	CONSTRAINT "masters_invite_token_unique" UNIQUE("invite_token")
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"priority" smallint DEFAULT 0 NOT NULL,
	"chat_id" bigint NOT NULL,
	"user_id" integer,
	"text" text NOT NULL,
	"buttons" jsonb,
	"dedupe_key" text NOT NULL,
	"broadcast_id" integer,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_until" timestamp with time zone,
	"last_error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "outbox_status" CHECK ("outbox"."status" in ('pending', 'processing', 'sent', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "schedule_days_off" (
	"id" serial PRIMARY KEY NOT NULL,
	"master_id" integer NOT NULL,
	"date" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "schedule_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"master_id" integer NOT NULL,
	"weekday" smallint NOT NULL,
	"kind" text DEFAULT 'work' NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	CONSTRAINT "schedule_rules_weekday" CHECK ("schedule_rules"."weekday" between 1 and 7),
	CONSTRAINT "schedule_rules_kind" CHECK ("schedule_rules"."kind" in ('work', 'break'))
);
--> statement-breakpoint
CREATE TABLE "schedule_time_off" (
	"id" serial PRIMARY KEY NOT NULL,
	"master_id" integer NOT NULL,
	"date_from" date NOT NULL,
	"date_to" date NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	CONSTRAINT "schedule_time_off_range" CHECK ("schedule_time_off"."date_to" >= "schedule_time_off"."date_from")
);
--> statement-breakpoint
CREATE TABLE "services" (
	"id" serial PRIMARY KEY NOT NULL,
	"category_id" integer,
	"name" text NOT NULL,
	"name_en" text,
	"description" text DEFAULT '' NOT NULL,
	"duration_min" integer NOT NULL,
	"price" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "services_duration" CHECK ("services"."duration_min" > 0 and "services"."price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"business_name" text DEFAULT 'My Business' NOT NULL,
	"business_address" text DEFAULT '' NOT NULL,
	"business_phone" text DEFAULT '' NOT NULL,
	"timezone" text DEFAULT 'Europe/Moscow' NOT NULL,
	"slot_step_min" integer DEFAULT 30 NOT NULL,
	"buffer_min" integer DEFAULT 0 NOT NULL,
	"min_notice_min" integer DEFAULT 60 NOT NULL,
	"max_advance_days" integer DEFAULT 30 NOT NULL,
	"cancel_before_hours" integer DEFAULT 24 NOT NULL,
	"confirmation_mode" text DEFAULT 'auto' NOT NULL,
	"reminder_24h_enabled" boolean DEFAULT true NOT NULL,
	"reminder_2h_enabled" boolean DEFAULT true NOT NULL,
	"max_active_bookings" integer DEFAULT 3 NOT NULL,
	"pending_autocancel_min" integer DEFAULT 120 NOT NULL,
	"digest_hour" integer DEFAULT 8 NOT NULL,
	"currency" text DEFAULT '₽' NOT NULL,
	"default_language" text DEFAULT 'ru' NOT NULL,
	CONSTRAINT "settings_single_row" CHECK ("settings"."id" = 1),
	CONSTRAINT "settings_step" CHECK ("settings"."slot_step_min" in (15, 30, 60)),
	CONSTRAINT "settings_confirmation" CHECK ("settings"."confirmation_mode" in ('auto', 'manual')),
	CONSTRAINT "settings_nonneg" CHECK ("settings"."buffer_min" >= 0 and "settings"."min_notice_min" >= 0 and "settings"."max_advance_days" >= 1 and "settings"."cancel_before_hours" >= 0 and "settings"."max_active_bookings" >= 1)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"telegram_id" bigint,
	"first_name" text DEFAULT '' NOT NULL,
	"last_name" text DEFAULT '' NOT NULL,
	"username" text,
	"language" text DEFAULT 'ru' NOT NULL,
	"phone" text,
	"notes" text DEFAULT '' NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"blacklisted" boolean DEFAULT false NOT NULL,
	"bot_blocked" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_telegram_id_unique" UNIQUE("telegram_id"),
	CONSTRAINT "users_lang" CHECK ("users"."language" in ('ru', 'en'))
);
--> statement-breakpoint
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_items" ADD CONSTRAINT "booking_items_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_master_id_masters_id_fk" FOREIGN KEY ("master_id") REFERENCES "public"."masters"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_client_id_users_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "master_services" ADD CONSTRAINT "master_services_master_id_masters_id_fk" FOREIGN KEY ("master_id") REFERENCES "public"."masters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "master_services" ADD CONSTRAINT "master_services_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_days_off" ADD CONSTRAINT "schedule_days_off_master_id_masters_id_fk" FOREIGN KEY ("master_id") REFERENCES "public"."masters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_rules" ADD CONSTRAINT "schedule_rules_master_id_masters_id_fk" FOREIGN KEY ("master_id") REFERENCES "public"."masters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_time_off" ADD CONSTRAINT "schedule_time_off_master_id_masters_id_fk" FOREIGN KEY ("master_id") REFERENCES "public"."masters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "services" ADD CONSTRAINT "services_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_items_booking_idx" ON "booking_items" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "bookings_master_start_idx" ON "bookings" USING btree ("master_id","start_at");--> statement-breakpoint
CREATE INDEX "bookings_client_idx" ON "bookings" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "bookings_status_start_idx" ON "bookings" USING btree ("status","start_at");--> statement-breakpoint
CREATE INDEX "outbox_claim_idx" ON "outbox" USING btree ("status","priority","run_at");--> statement-breakpoint
CREATE INDEX "outbox_broadcast_idx" ON "outbox" USING btree ("broadcast_id");--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_days_off_uq" ON "schedule_days_off" USING btree ("master_id","date");--> statement-breakpoint
CREATE INDEX "schedule_rules_master_idx" ON "schedule_rules" USING btree ("master_id");--> statement-breakpoint
CREATE INDEX "schedule_time_off_master_idx" ON "schedule_time_off" USING btree ("master_id");