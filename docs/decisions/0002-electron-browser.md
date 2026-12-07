# ADR 0002 — Electron/Chromium managed browser instead of a Chromium fork

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

SafeguardOS needs its own managed browser with tabs, an address bar, a
parent-approved homepage, a blocked page, request-access UI, navigation guards
and proxy-only networking. The engineering budget does not allow maintaining a
Chromium fork or a full CEF application. The browser must be Chromium-based for
compatibility, and enforcement must not depend on browser cooperation.

## Decision

Build **Safeguard Browser** as an Electron application with a React renderer,
using a pinned Electron release (Chromium runtime). Each tab is a
`WebContentsView` in a hardened session. Navigation is checked in the main
process; the browser is configured to use the per-child broker proxy and host
resolution is disabled locally. Enforcement also exists below the browser
(nftables + broker), so a compromised renderer does not gain unapproved network
access.

## Alternatives considered

- **Chromium fork:** maximum control but continuous upstream security work,
  multi-gigabyte builds and a large maintenance team.
- **CEF:** custom UI and hooks are possible, but C++ build complexity and update
  burden exceed the team's capacity.
- **Chromium with policies/extension only:** rejected; extensions and browser
  policies are not a security boundary.
- **Firefox/WebKit:** violates the Chromium-based requirement and has different
  embedding costs.

## Consequences

- Custom UI is genuinely ours; it is not a renamed Chromium package.
- One Electron runtime ships in the image; all UI apps share it. This increases
  image size and memory use versus native toolkits.
- Browser security updates require a new app/image bundle. 0.1 has no signed
  update channel; this is a documented limitation and a 0.2 priority.
- Electron's Chromium sandbox must be preserved (`chrome-sandbox` 4755); running
  with `--no-sandbox` is forbidden.
- The browser is not the security boundary; the firewall and broker are. Tests
  must verify both layers.
- Downloads, permissions, external protocols and WebSockets are denied in 0.1;
  some sites will be less functional.
