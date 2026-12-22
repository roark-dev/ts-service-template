# 0009. Switch application versions with Caddy on one host

Date: 2026-12-18

Status: Accepted for the AWS sandbox

## Context

Forks need to replace the example task feature without editing their deployment checks.
Stopping both services before starting a replacement turns startup failures into outages.

## Decision

Run all pending migrations while the old version serves requests. Developers
must ensure each migration remains compatible with the running version.
The deployment script does not check compatibility or skip migrations.
Start a second API and web pair on its own Docker bridge, check each endpoint,
then reload the running Caddy proxy. Confirm the release ID through public HTTPS
before retiring the old pair. Restore the previous routing if confirmation expires.
Keep feature tests separate from readiness checks.

## Consequences

The host needs capacity for both pairs. No separate load balancer is required.
Schema changes survive an application rollback. A host failure affects both versions.
The offline rollout tests cover failure ordering and the Docker Caddy test exercises
the production route matcher, cutover and reversal.
