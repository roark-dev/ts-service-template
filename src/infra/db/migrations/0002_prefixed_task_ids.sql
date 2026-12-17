-- Hand-edited (ADR-0006): USING prefixes the ids already stored, so the format CHECK below holds for existing rows.
ALTER TABLE "tasks" ALTER COLUMN "id" SET DATA TYPE text USING 'tsk_' || "id"::text;--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "id" SET DEFAULT ('tsk_' || uuidv7());--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_id_format" CHECK ("tasks"."id" ~ '^tsk_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
