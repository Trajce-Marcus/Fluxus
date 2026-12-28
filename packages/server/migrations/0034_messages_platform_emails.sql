-- Platform emails (PUBLIC_ACCESS §8.2): the one-time code, "not available"
-- and the magic link are sent by the platform, not an activity — no history
-- entry, and the first two about no record.
ALTER TABLE "messages" ALTER COLUMN "record_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "entry_id" DROP NOT NULL;
