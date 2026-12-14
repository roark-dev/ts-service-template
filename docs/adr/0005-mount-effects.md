# 0005. Limit React effects to external setup on mount

Date: 2026-12-14
Status: Accepted

## Context

An effect that copies props into state or relays a click adds another update
to track. Render logic, event handlers and TanStack Query already cover these
cases. An external widget can still need setup and cleanup tied to a component.

## Decision

Keep direct `useEffect` calls inside `web/src/lib/useMountEffect.ts`.
Follow the [mount-only pattern](https://threadnavigator.com/thread/2033969062834045089/)
with a single setup callback and optional cleanup. Keep the initial callback
in a ref so that the dependency check stays active. Use an empty dependency
array. Keep feature integrations in the hooks layer.

## Consequences

Rerenders do not refresh the callback. A remount creates a fresh instance.
Setup must tolerate [Strict Mode replay](https://react.dev/reference/react/StrictMode#fixing-bugs-found-by-re-running-effects-in-development).
The hook tests check both paths and cleanup. ESLint probes check the single
file exception and reject missing or nonempty dependency lists.
