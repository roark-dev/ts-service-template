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
