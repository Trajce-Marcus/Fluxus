-- Finding an app by its id alone (PUBLIC_ACCESS §6.4): a visitor opens a
-- public app from `?app=<id>` with no operation named, so the app is looked
-- up across operations. `records`' key is (operation_id, id); this partial
-- index covers only the platform's apps.
CREATE INDEX IF NOT EXISTS "records_apps_id" ON "records" ("id") WHERE "type_ref" = 'rt_sys_apps';
