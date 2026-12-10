ALTER TABLE "users" DROP CONSTRAINT "users_lang";--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_lang" CHECK ("users"."language" in ('ru', 'en', 'uk'));