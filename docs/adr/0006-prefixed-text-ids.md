# 0006. Prefixed text ids

Date: 2026-12-17
Status: Accepted

## Context

A bare UUID does not say which table it belongs to. Ids appear in logs,
URLs, object-store keys and support conversations, where telling one
table's id from another's at a glance saves time. Postgres's `uuid` type
holds only the 128-bit value and rejects a prefix (`select 'tsk_…'::uuid`
fails with `invalid input syntax for type uuid`). Text columns support
primary keys and foreign keys like any other type. Postgres 18 ships a
built-in `uuidv7()` (verified on PostgreSQL 18.3 via pglite 0.5.4, the
pinned test engine).

## Decision

Every domain table stores its id as `text` in the form `{prefix}_{uuidv7}`.
The example slice's `tasks` table uses `tsk`; a fork picks a short prefix per
table and declares it next to the entity in `domain/` (`TASK_ID_PREFIX`).

- **Database:** `prefixedId(prefix)` in `src/infra/db/schema.ts` defaults the
  column to `('{prefix}_' || uuidv7())`, so ids sort roughly by creation time.
  A caller may still supply its own id, for example one minted before an
  upload. `idFormat(table, prefix, id)` adds a `{table}_id_format` CHECK that
  pins the prefix and UUID shape.
- **Types:** `Id<P>` in `src/domain/id.ts` is the template literal type
  `` `${P}_${string}` ``; `TaskId = Id<'tsk'>`. The column carries it through
  Drizzle's `$type`, so passing one table's id where another's belongs fails
  to compile.
- **Edge:** `prefixedId(prefix)` in `src/shared/id.ts` is the Zod schema,
  `z.templateLiteral([prefix + '_', z.uuid()])`. It infers the same `Id<P>`,
  so a validated request id needs no cast.
- A link table gets its own prefixed id too, and keeps its "at most once" rule
  as a unique constraint on the pair.
- The Better Auth tables (`member`, `session`, `account`, `verification`) keep
  the plain text ids the auth library generates.

## Consequences

Ids are self-describing everywhere, including raw SQL. An id takes about 40
bytes instead of 16, which is irrelevant at template scale. The database
default needs Postgres 18 or later, which matches the pinned major in
docker-compose.yml, CI and pglite.

Migration 0002 converts an existing `tasks` table in place: it is
hand-edited from the drizzle-kit output to add `USING 'tsk_' || id::text`,
since a bare UUID would fail the new CHECK. Existing ids stay UUIDv4 under the
prefix; only new rows get v7. The CHECK pins the UUID shape, not its version,
so both pass.

schema.test.ts checks the default format (prefix plus a version-7 UUID) and
the CHECK rejection; app.test.ts checks that the HTTP edge rejects a bare UUID
or the wrong prefix with 400.
