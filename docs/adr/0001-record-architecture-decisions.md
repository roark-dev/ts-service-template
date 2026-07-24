# 0001. Record architecture decisions

Date: 2026-07-24
Status: Accepted

## Context

Load-bearing decisions die in chat logs and PR threads. A year later nobody
knows whether a constraint is deliberate or accidental, so it gets re-litigated
or — worse — silently violated.

## Decision

Keep Architecture Decision Records in `docs/adr/`, numbered, one decision per
file, using [template.md](template.md). A decision earns an ADR when it will
outlive the PR that introduced it: layer boundaries, technology picks, invariants,
anything a guardrail enforces. PR bodies remain the record for change-scoped
decisions; ADRs are for the ones that constrain future changes.

## Consequences

- New constraints are discoverable and dated; "why can't I do X here?" has a
  linkable answer.
- Superseding a decision means writing the new ADR and marking the old one
  Superseded — history is kept, not rewritten.
