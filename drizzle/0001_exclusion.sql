-- Double-booking protection enforced by the database itself.
-- A master cannot have two active (pending/confirmed) bookings whose
-- [start_at, end_at + buffer) ranges overlap. blocked_until = end_at + buffer.
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_no_overlap"
  EXCLUDE USING gist (
    "master_id" WITH =,
    tstzrange("start_at", "blocked_until", '[)') WITH &&
  )
  WHERE ("status" IN ('pending', 'confirmed'));
--> statement-breakpoint
INSERT INTO "settings" ("id") VALUES (1) ON CONFLICT DO NOTHING;
