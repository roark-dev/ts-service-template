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

The template targets an empty database. Its baseline creates `member`
directly. A fork can use the session's `user.id` as the member ID without
looking up a second record by email.
