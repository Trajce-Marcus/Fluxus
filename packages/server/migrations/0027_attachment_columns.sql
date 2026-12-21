-- The uploads ledger's new columns (FILES_AND_AUTOMATION_ENTRIES Part 2):
-- `id` becomes a uuid (attributes will hold it — Part 3); the old bigserial
-- default and its sequence go. Nothing points at the old ids, so each row
-- simply gets a fresh uuid. The four new columns are nullable here: Part 3's
-- conversion fills them and a later migration (0028) makes name, added_by and
-- operation_id required.
ALTER TABLE "attachments" ALTER COLUMN "id" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "attachments" ALTER COLUMN "id" SET DATA TYPE uuid USING gen_random_uuid();--> statement-breakpoint
ALTER TABLE "attachments" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();--> statement-breakpoint
DROP SEQUENCE IF EXISTS "attachments_id_seq";--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "thumb_key" text;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "added_by" text;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "operation_id" text;
