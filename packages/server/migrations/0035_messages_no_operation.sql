-- Sign-in emails (docs/SIGN_IN_EMAILS.md §4): asked for in the Console or the
-- Platform app, a code is about no operation.
ALTER TABLE "messages" ALTER COLUMN "operation_id" DROP NOT NULL;
