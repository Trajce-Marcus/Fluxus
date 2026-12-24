-- One row per email a script sent (EMAIL_SERVICE 1.2): written `pending` inside
-- the activity's transaction, turned `ready` when the activity history entry
-- holding its id is saved, then `sent` or `failed`, and later `delivered`,
-- `bounced` or `complained` as SES reports. No foreign key to records: an
-- email outlives its record.
--
-- Already applied to Neon dev as written; 0030 makes it the shared `messages`
-- table (SMS_SERVICE Part 1). Never edit this file.
CREATE TABLE "emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"operation_id" text NOT NULL,
	"record_id" text NOT NULL,
	"entry_id" uuid NOT NULL,
	"to_address" text NOT NULL,
	"reply_to" text,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"attachment_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"ses_message_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"outcome_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "emails_operation_created" ON "emails" USING btree ("operation_id","created_at");--> statement-breakpoint
CREATE INDEX "emails_record" ON "emails" USING btree ("record_id");--> statement-breakpoint
CREATE INDEX "emails_ses_message" ON "emails" USING btree ("ses_message_id");
