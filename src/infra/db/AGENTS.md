# Database tables

Rules for tables in `schema.ts`. They apply to every new table and to any
change to an existing one.

## Timestamps

- **Every table has `created_at`.** Lint enforces this with `db/created-at`
  (`eslint/db.mjs`): each `pgTable` needs a `createdAt` column, whether
  written inline, spread from a helper or returned by the callback form.
- **Mutable tables also have `updated_at` and `deleted_at`.** A table is
  mutable if its rows can change or be removed after they are inserted.
  - `updated_at` is `NOT NULL` and moves on every write that changes the row.
  - `deleted_at` is nullable. Deleting a row sets it instead of removing the
    row, and reads exclude rows where it is set.
- **Immutable and append-only tables have `created_at` only.** Examples:
  events, audit logs, ledger entries. Their rows are never updated, so
  `updated_at` would always equal `created_at`, and they are never deleted.
  State this in a comment directly above the table, for example
  `// Append-only: rows are never updated or deleted.`, so a reader knows the
  missing columns are deliberate.
- Lint cannot tell a mutable table from an immutable one, so only
  `created_at` is enforced. Check the other two in review against the rules
  above.
- Follow the `tasks` table for column types: `timestamptz` in string mode,
  with values passed in from the Clock. The database does not supply its own
  `now()`.

The Better Auth tables (`user`, `session`, `account`, `verification`) are
owned by the auth library. They keep the columns its adapter expects and have
no `deleted_at`.
