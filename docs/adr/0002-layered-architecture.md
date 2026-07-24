# 0002. Layered architecture with lint-enforced boundaries

Date: 2026-07-24
Status: Accepted

## Context

Layering that lives only in documentation erodes: one convenient import at a
time until the domain logic is welded to the database and nothing is testable
in isolation. Boundaries only hold if the toolchain rejects violations.

## Decision

Four layers under `src/`, with the dependency rule **domain ← app ← infra ←
entrypoints** (arrows point at what may be imported):

- **`domain/`** — pure decision logic. Plain data in, plain data out. May
  import only other `domain/` modules (relative imports). No packages, no node
  builtins, no I/O, no clock reads, no randomness; time arrives as a value.
- **`app/`** — use-cases. Orchestrates `domain/` over **ports** (interfaces it
  declares, e.g. `TaskRepo`). May import `domain/` and `shared/`; never
  `infra/`. Tested against plain in-memory fakes.
- **`infra/`** — adapters that implement the ports: `infra/db/` (the ONLY
  place SQL/ORM imports are legal), `infra/http/` (the Express surface; Zod
  validation at the edge, one error→status mapping).
- **`src/api/`, `src/worker/`** — entrypoint wiring shells: load config,
  construct dependencies, install signal handlers. No logic of their own;
  anything decision-shaped is pulled into a covered module.
- **`shared/`** — cross-cutting seams with confined ambient access: `config.ts`
  (only `process.env` reader), `clock.ts` (only wall-clock reader),
  `logger.ts`, `db/pg-pool-factory.ts` (only `pg.Pool` constructor).

Enforcement is mechanical, not conventional: `eslint.config.mjs` carries the
import allowlists/bans, and `src/eslint-guardrails.test.ts` lints adversarial
probe files through the real config so a config refactor cannot silently drop
a boundary.

## Consequences

- A `domain/` edit is physically unable to do I/O; its tests are plain-object
  scenarios with no mocks.
- Swapping an adapter (HTTP framework, DB driver) touches `infra/` and the
  wiring shells only.
- Every SQL query lives under `src/**/db/**`, which carries a 100% per-file
  coverage threshold (see [0003](0003-ratchets-and-guardrail-self-tests.md)) —
  an untested query cannot merge.
- The cost: occasional ceremony (a port + a fake) where a direct import would
  be shorter. That trade is deliberate.
