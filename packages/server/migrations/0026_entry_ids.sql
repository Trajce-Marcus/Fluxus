-- Activity history entries get an id (FILES_AND_AUTOMATION_ENTRIES Part 1):
-- every entry already stored without one gets a uuid. Order is kept (WITH
-- ORDINALITY), and an empty history stays [] (COALESCE — jsonb_agg over no
-- rows is null; records a hook created start with none). gen_random_uuid() is
-- built into PG 13+, so PGlite and Neon both have it.
UPDATE "records" AS r
SET "activity_history" = COALESCE((
  SELECT jsonb_agg(
    CASE WHEN e.entry ? 'id' THEN e.entry
         ELSE jsonb_build_object('id', gen_random_uuid()::text) || e.entry END
    ORDER BY e.ord)
  FROM jsonb_array_elements(r."activity_history") WITH ORDINALITY AS e(entry, ord)
), '[]'::jsonb)
WHERE jsonb_typeof(r."activity_history") = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(r."activity_history") AS x(entry)
    WHERE NOT (x.entry ? 'id')
  );
