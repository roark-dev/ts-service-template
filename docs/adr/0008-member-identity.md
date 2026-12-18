# 0008. Use member as the Better Auth identity

Date: 2026-12-18
Status: Accepted

## Context

A fork that adds a separate member profile must keep it linked to the login
even when an email address changes. The template already has one row per
identity and can use that row directly.

## Decision

Map Better Auth's `user` model to the Drizzle `member` table. Use `member.id`
for ownership and extend that row with profile fields. Keep Better Auth's
ID generation, session shape and `user_id` columns. The foreign keys on
accounts, sessions and tasks all reference `member.id`.

## Consequences

Migration 0003 renames the table and its constraints in place. Existing IDs,
credentials, sessions and task ownership survive, including for unverified
members. Existing MCP settings remain valid.

Stop the old API before applying 0003 and start the matching API afterward.
The old API still queries the previous table name.
