-- Document templates (PDF_SERVICE §1): the seventh model table, shaped like
-- sdm_functions. One row per template; the def carries its own id.
CREATE TABLE "sdm_templates" (
  "solution_id" text NOT NULL,
  "id" text NOT NULL,
  "def" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" text,
  CONSTRAINT "sdm_templates_solution_id_id_pk" PRIMARY KEY("solution_id","id"),
  CONSTRAINT "sdm_templates_solution_id_solutions_id_fk"
    FOREIGN KEY ("solution_id") REFERENCES "solutions"("id")
);
