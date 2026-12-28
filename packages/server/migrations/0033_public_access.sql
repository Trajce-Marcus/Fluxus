-- Public access (PUBLIC_ACCESS §5): one row per visitor access, from the
-- moment a code is asked for. Codes, keys and session tokens are stored as
-- SHA-256 hashes only. Deleting the record deletes the row: its magic link dies.
CREATE TABLE IF NOT EXISTS "public_access" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "operation_id" text NOT NULL,
  "app_id" text NOT NULL,
  "email" text NOT NULL,
  "code_hash" text,
  "code_expires_at" timestamp with time zone,
  "code_tries" integer DEFAULT 0 NOT NULL,
  "record_id" text,
  "key_hash" text,
  "key_expires_at" timestamp with time zone,
  "session_hash" text,
  "session_expires_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "public_access_record_fk" FOREIGN KEY ("operation_id", "record_id") REFERENCES "records"("operation_id", "id") ON DELETE CASCADE
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "public_access_key_hash" ON "public_access" ("key_hash");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "public_access_session_hash" ON "public_access" ("session_hash");
