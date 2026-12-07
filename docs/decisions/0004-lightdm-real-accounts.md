# ADR 0004 — Real Linux accounts with LightDM profile tiles

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

The product needs a family-computer profile switch: a parent administrator and
one or more restricted children, with a login screen that makes choosing a
profile obvious. A UI-only profile switch (one Linux user, roles stored in an
application database) would make privilege separation decorative: a child could
change a setting or exploit the single account, and file permissions could not
enforce policy isolation. The parent dashboard must also not be the security
boundary.

## Decision

Create **real Linux accounts**:

- parent: member of `sudo` and `safeguard-admin`, normal desktop;
- each child: standard user in `safeguard-child`, no sudo, no admin polkit
  actions, policy files unreadable;
- `safeguard-setup`: first-boot only, no sudo, restricted to the setup socket
  while setup is incomplete.

LightDM + slick-greeter shows profile tiles. “Switch user” returns to the greeter
and locks the leaving session. Parent Mode is the parent's own session; the
dashboard authenticates again to the policy service for sensitive actions using
a short-lived token minted from the Linux password. PAM runs
`sg-session-gate` for schedule/lock/usage checks. Account creation is server-side
(`useradd`, `chpasswd`), never by writing files from the UI.

## Alternatives considered

- **Single Linux account + app-level profiles:** easier UI, but no privilege
  separation, no filesystem protection, and policy bypass via the same user.
- **A custom greeter with a role toggle:** presentation only; rejected.
- **Root-owned kiosk compositor instead of a desktop session:** strong, but
  breaks the product goal of a normal, usable desktop and complicates
  accessibility and apps.
- **Fast user switching with an unlocked parent session:** convenient but unsafe;
  rejected. Switching always returns to the greeter.

## Consequences

- The child cannot become admin by editing a frontend setting; the kernel and
  filesystem enforce separation.
- Parent passwords are Linux passwords (yescrypt). There is no second password
  database and no hard-coded administrator password.
- Two X sessions are separate; a parent session left running is still protected by
  the greeter, but the parent should log out on shared machines.
- The child account needs a password policy and rate limiting; weak parent/child
  passwords remain an operational risk.
- The setup session adds a special account that must be disabled after setup; this
  is a security-critical transition covered by tests.
- PAM gating and session termination are OS-level; they break if services are
  stopped, so the system fails closed for the child and allows parent repair.
