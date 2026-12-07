# ADR 0006 — Local-first, no mandatory cloud

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

Parental-control products commonly depend on subscriptions, vendor dashboards,
cloud accounts and continuous telemetry. That model conflicts with the goals:
no recurring cost, no external account, no family data leaving the home, and the
system must keep enforcing when the internet is unavailable (apart from reaching
approved websites). It also creates a remote attack surface and vendor lock-in.
A parent may still want remote management; that is a separate future decision.

## Decision

SafeguardOS 0.1 is **local-first**:

- all policy, activity and reports live in SQLite on the machine;
- the parent dashboard is a local application over a Unix socket;
- no cloud account, paid API, subscription, remote logging, analytics or
  telemetry;
- no mandatory network dependency for enforcement, login, schedules or recovery;
- internet is used only for browsing approved destinations and for normal
  package updates if the parent chooses;
- backups are local files chosen by the parent.

The architecture leaves room for optional future features (signed update bundles,
an opt-in encrypted backup target) without making them required.

## Alternatives considered

- **Cloud dashboard + local agent:** convenient remote control, but requires
  identity, hosting, privacy policy, breach exposure and ongoing cost.
- **Cloud-only filtering:** fails the “works offline/local” requirement and makes
  the vendor a bottleneck.
- **Freemium with paid tiers:** conflicts with the product promise for families.
- **Peer-to-peer phone dashboard:** interesting but out of scope for 0.1 and still
  needs pairing/identity work.

## Consequences

- The parent must be at the computer to manage policy; no phone notifications.
- Recovery requires the local recovery code or physical administrator access.
- No vendor can “reset” a lost password; that is a privacy feature and a support
  challenge.
- Update distribution and signing are our responsibility (roadmap), not a cloud
  service.
- Documentation and tests must not assume network availability for enforcement.
- If a future cloud feature is proposed, it must be opt-in, documented in a new
  ADR, and never required for the core product.
