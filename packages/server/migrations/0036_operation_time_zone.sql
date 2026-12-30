-- Each operation names its time zone (docs/OPERATION_TIME_ZONE.md §2.1): an IANA
-- name, required, so nothing has to guess. Every operation there was before it is
-- Victorian; from here on `operations.create` is given one.
ALTER TABLE "operations" ADD COLUMN "time_zone" text;--> statement-breakpoint
UPDATE "operations" SET "time_zone" = 'Australia/Melbourne';--> statement-breakpoint
ALTER TABLE "operations" ALTER COLUMN "time_zone" SET NOT NULL;
