-- One table for every kind of message (SMS_SERVICE Part 1, the user
-- 2026-12-24): `emails` becomes `messages`, with `channel` saying which kind
-- each row is — a later kind (text messages, then web push or WhatsApp) is a
-- new value, never a new table. A text message has no subject, so `subject`
-- becomes optional; the provider's id column is named for any provider. Its
-- own migration because 0029 was already applied to Neon dev (empty table).
ALTER TABLE "emails" RENAME TO "messages";--> statement-breakpoint
ALTER TABLE "messages" RENAME CONSTRAINT "emails_pkey" TO "messages_pkey";--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "channel" text DEFAULT 'email' NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "subject" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" RENAME COLUMN "ses_message_id" TO "provider_message_id";--> statement-breakpoint
ALTER INDEX "emails_operation_created" RENAME TO "messages_operation_created";--> statement-breakpoint
ALTER INDEX "emails_record" RENAME TO "messages_record";--> statement-breakpoint
ALTER INDEX "emails_ses_message" RENAME TO "messages_provider_message";
