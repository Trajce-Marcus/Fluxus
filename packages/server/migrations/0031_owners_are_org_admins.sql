-- Owners are org admins from registration (the user, 2026-12-27 — reverses
-- 2026-08-04's "the owner is not an admin, appoints themselves one").
-- platform.registerOrg now writes the owner's org_admins row; this gives every
-- org registered before that the same row. Owners already appointed are left
-- as they are.
INSERT INTO "org_admins" ("org_id", "email")
SELECT "id", "owner_email" FROM "orgs" WHERE "owner_email" IS NOT NULL
ON CONFLICT DO NOTHING;
