# 0003. Ratchets defend reached states; guardrails are self-tested

Date: 2026-07-24
Status: Accepted

## Context

Quality gates decay in two ways: thresholds get lowered "temporarily" to land
a change, and lint configs get refactored in ways that silently drop a rule
(ESLint flat config replaces — does not merge — same-rule options across
blocks). Both failures are invisible at review time.

## Decision

1. **Ratchets never go down.** Coverage thresholds (vitest.config.ts), lint
   bans, and strictness flags describe a state the codebase has _reached_.
   They may ratchet up as coverage rises; a change that would require lowering
   one is reworked instead — untestable wiring is pulled into an excluded
   shell with a written justification, never waved through. A floor may be
   _set_ below the currently-reached state (the template ships at 100%
   per-file with a 90% global floor — deliberate headroom for forks), but
   once set it only ever moves up. The db/ and domain/ 100% globs are not
   headroom; they are the invariant.
2. **Guardrails are code and get tests.** `src/eslint-guardrails.test.ts` and
   `src/oxlint-guardrails.test.ts` write adversarial probe files and assert
   every ban fires through the real configs — including that exemptions
   (clock.ts, config.ts, the pool factory) stay clean and that composed
   blocks retain re-spread baselines.
3. **No suppressions to get green.** `any`, `!`, `ts-ignore`, disable
   comments: fix the type or the design. Unused disable directives are errors;
   blanket disables are banned at the oxlint layer.
4. **Mutation testing guards the assertions themselves** for the pure domain
   core (`npm run test:mutation`): line coverage proves execution, mutation
   score proves the tests would notice a wrong answer.

## Consequences

- A passing `npm run check` certifies the full opinion set, not a decayed
  subset of it.
- Adding a new guardrail means adding its probe in the same change — the
  self-test suites are the registry of what is enforced.
- Occasional friction when a legitimate exception is needed; the pressure is
  intentional — exceptions get their own scoped lint block plus a probe, not
  a suppression comment.
