-- Attachments' name, added_by and operation_id become required
-- (FILES_AND_AUTOMATION_ENTRIES 3.7). Applied after scripts/files-by-id.ts has
-- filled every existing row on dev (2026-12-21: none left missing); prod's data
-- is cleared before it gets this. Fails, changing nothing, on a database where
-- a row still lacks one — run the script there first.
ALTER TABLE "attachments" ALTER COLUMN "name" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "attachments" ALTER COLUMN "added_by" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "attachments" ALTER COLUMN "operation_id" SET NOT NULL;
