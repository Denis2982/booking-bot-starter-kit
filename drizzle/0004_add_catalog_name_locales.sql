ALTER TABLE "booking_items" ADD COLUMN "name_ru" text;--> statement-breakpoint
ALTER TABLE "booking_items" ADD COLUMN "name_uk" text;--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "name_ru" text;--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "name_uk" text;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "name_ru" text;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "name_uk" text;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "description_ru" text DEFAULT '' NOT NULL;