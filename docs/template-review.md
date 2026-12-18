# Review of the full-stack starter

## Keep

Keep TanStack Start for this sample. A direct link to a private task renders
on the server. A guest goes to sign-in. The client can follow a typed link
and make a transition without a page reload. This exercises the parts of
routing most likely to cause trouble in a fork.

Keep the 200 KiB JavaScript budget. Measure it on all entry routes.
The task list already uses about 190 KiB with optional telemetry off.
A single vendor SDK can use the remaining margin. Run the same check with
the production settings before release.

## Change or qualify

| Spec choice                   | Recommendation for a reusable starter                                                                                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Every feature has four layers | Add a layer with its first use. Keep a small feature small. Keep business decisions in tested logic.                                                                                                   |
| Zustand for client state      | Use local React state for one component, URL parameters for shareable filters and Zustand for shared UI state. Avoid a store for every form.                                                           |
| tRPC only                     | Use it for first-party app data. Keep health checks, auth, public integrations and webhook signatures on their native protocols.                                                                       |
| Server rendering everywhere   | Keep the typed routes. Revisit SSR per route when the extra server-to-API request has no user benefit.                                                                                                 |
| Hosted session replay         | Keep it off until the app owner approves the data flow. Mask inputs and sensitive text. Set sampling, retention and spending limits. A mask cannot guarantee that every future page is safe to record. |
| Two axe rule groups           | Keep the requested checks. Test keyboard operation and focus separately. Expand the automated rules as new UI patterns arrive.                                                                         |
| Coverage targets              | Keep the floors. Add behavior tests for authorization, failed requests and concurrent writes. Percentages alone cannot detect the wrong policy.                                                        |

## Before a public launch

1. **Account policy.** Decide who may register and whether the app needs teams
   or roles. Wire a mail provider, email verification and password recovery.
   Better Auth shares one rate limit per path when it cannot identify the client IP.
   Configure trusted proxy headers and rate-limit storage for the actual deployment.
   Decide whether user deletion should also delete business data.
2. **Hosting and recovery.** Choose where Start and the API run. Set the public
   and internal origins. Route browser traffic to one origin. Set request limits,
   TLS and response headers. Plan migration order, database backups, a restore
   test and rollback. Keep task maintenance separate from web requests.
3. **Operations.** Configure an actual Faro receiver and its Loki destination.
   Set error alerts and check source maps. Decide whether to enable PostHog.
   Test the configured build with synthetic data. Keep secrets out of browser variables.
4. **Sample limits.** The list uses 100-row pages and filters loaded rows. Use server-side
   filtering and cursor pagination for large or frequently changing data sets. The worker cancels pending tasks after a day
   by default. Replace that policy before running it for another domain.
5. **Repository settings.** Require the static (both matrix entries), unit (both
   suites), e2e, Docker and commitlint jobs on the default branch. Review dependency advisories on each fork. A workflow
   file cannot set branch protection on a newly created repository.
