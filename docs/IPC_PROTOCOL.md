# SafeguardOS local IPC protocol (v1)

All privileged functionality lives in `sg-policyd`. UIs never read or write the
policy database. They speak newline-delimited JSON over Unix domain sockets in
`/run/safeguard` (override with `SAFEGUARD_SOCKET_DIR` for development only).

```
{ "id": "client-1", "method": "admin.overview", "params": {}, "token": "…" }
{ "id": "client-1", "ok": true, "result": { … } }
{ "id": "client-1", "ok": false, "error": { "code": "not_authenticated", "message": "…" } }
```

Limits: 1 MiB request line, 4 MiB response line, 8 s client timeout. One request
per connection, connection closed after the response. Malformed input closes the
connection without a response.

## Sockets and authorization

| Socket | Mode / owner | Who may connect | Purpose |
|---|---|---|---|
| `/run/safeguard/policy.sock` | `0660 root:safeguard-child` | child session processes | approved home data, decisions, access requests, mediated app launch |
| `/run/safeguard/admin.sock` | `0660 root:safeguard-admin` | parent dashboard only | parent mode management API |
| `/run/safeguard/setup.sock` | `0660 root:safeguard-setup` | first-boot wizard only | account and initial-policy creation |
| `/run/safeguard/internal.sock` | `0660 root:safeguard-broker` | broker + root session gate | per-UID network decisions, session gates |

Every accepted connection obtains `SO_PEERCRED`; the kernel-attested UID is
authoritative. The username sent by a client is never trusted.

- **Child socket:** the UID must be a registered child account. Read methods are
  unrestricted, access requests and launches are rate-limited and audited.
- **Admin socket:** the UID must be a registered parent account *and* the request
  must carry a valid, unexpired admin token minted by `auth.login` after the
  parent's Linux password was verified against `/etc/shadow` (libxcrypt/yescrypt).
  Tokens are bound to the UID, expire after 15 minutes of inactivity and have a 60-minute absolute cap. `auth.changePassword`,
  `admin.backup.restore` and `admin.recovery.issue` also require a **fresh**
  token (≤120 s old).
- **Setup socket:** the UID must be the `safeguard-setup` account and setup must
  either be incomplete or recovery mode must be armed. Setup methods are
  unavailable once setup is complete.
- **Internal socket:** only the broker's UID (or root) may call `internal.*`.
  This is how the broker attributes a connection to a child UID without
  trusting client-supplied data: each child has its own loopback proxy port,
  fixed by `nftables`.

Password hashes are never stored in the database, never returned and never
logged. Failed admin logins are rate-limited with exponential lockout
(5 failures → 30 s, 10 → 5 min, repeated → 15 min) and recorded as security
events. The parent dashboard clears its in-memory token when it loses focus,
logs out, or after 15 minutes idle.

## Methods

`P` = policy socket (child), `A` = admin socket (parent), `S` = setup socket,
`I` = internal. All admin methods except `auth.*` require a token; `fresh`
marks the short-window operations.

### Health and auth
| Method | Sock | Notes |
|---|---|---|
| `health.ping` | P/A | version, uptime, setup state |
| `auth.login` `{username,password}` | A | verifies Linux password and parent role; returns token |
| `auth.logout` | A | revokes token |
| `auth.status` | A | token presence/expiry |
| `auth.changePassword` `{currentPassword,newPassword}` | A, fresh | via `chpasswd`, parent only |

### Child experience
| Method | Sock | Notes |
|---|---|---|
| `child.bootstrap` | P | child identity, proxy port, approved tiles |
| `child.home` | P | approved websites and applications |
| `child.status` | P | lock, schedule window, remaining minutes |
| `child.decideWeb` `{hostname,source?,scheme?}` | P | authoritative website decision |
| `child.requestAccess` `{hostname,note?}` | P | creates a pending request; deduplicated |
| `child.requestStatus` `{hostname}` | P | used by the blocked page |
| `child.launchApp` `{appId,display?,xauthority?,dbusAddress?}` | P | re-checks approval, validates the session environment, then execs the catalog executable as the peer UID |

### Parent dashboard
| Method | Sock | Notes |
|---|---|---|
| `admin.overview` | A | real aggregates, empty states supported |
| `admin.children.list` | A | child profiles |
| `admin.sites.list` `{childId?,query?}` | A | approved websites |
| `admin.sites.validate` `{input}` | A | normalization preview, no write |
| `admin.sites.add` / `admin.sites.update` / `admin.sites.remove` | A | validated, audited |
| `admin.activity.websites` | A | hostname-only events, paginated |
| `admin.apps.list` / `admin.apps.setApproval` | A | application catalog and child approval |
| `admin.schedules.get` / `admin.schedules.set` | A | wall-clock windows in the configured IANA timezone |
| `admin.schedules.extend` `{childId,minutes}` | A | temporary usage extension (audited) |
| `admin.requests.list` / `admin.requests.decide` | A | approving creates an explicit rule and records the approver |
| `admin.lock.get` / `admin.lock.set` | A | immediate lock; login gate and session termination enforce it |
| `admin.reports.get` `{days}` | A | usage, allowed/blocked counts, app launches; no inferred data |
| `admin.events.security` | A | login failures, policy changes, backups, locks |
| `admin.health` | A | database, firewall, broker health |
| `admin.backup.export` / `admin.backup.restore` | A / A+fresh | checksum-validated JSON; credentials are never exported |
| `admin.recovery.issue` | A+fresh | one-time recovery code (only its hash is stored) |

### First boot / recovery
`setup.status`, `setup.catalog`, `setup.parent.create`, `setup.child.create`,
`setup.configure`, `setup.finish`, `setup.recovery`. `setup.finish` returns a
one-time recovery code. Account creation is performed with `useradd` and
`chpasswd`; the child is never added to `sudo`, `safeguard-admin` or
`safeguard-setup`.

### Internal
| Method | Notes |
|---|---|
| `internal.netDecide` `{uid,hostname}` | fail-closed decision for the broker |
| `internal.sessionCheck` `{username}` | schedule/lock/limit gate for PAM and the session timer |
| `internal.sessionStarted` `{username}` | usage accounting when a session opens |

## Decision semantics

Order: invalid destination → deny `invalid_hostname`; not a registered child →
deny `unknown_account`; locked → deny `locked`; outside an enabled schedule
window → deny `outside_schedule`; daily limit reached → deny `daily_limit`;
active temporary exception → allow `temp_exception`; active exact rule → allow
`matched_rule`; active rule with `include_subdomains` and a dot-boundary suffix
→ allow `matched_subdomain`; otherwise deny `not_approved`.

Hostnames are normalised with UTS-46/IDNA to ASCII, lowercased, trailing dots
removed, IP literals and public suffixes rejected. Matching is exact or an
explicit dot-boundary subdomain match; never substring matching.

Every failure (database error, missing account row, policy service unavailable)
denies. The broker additionally denies when the policy service does not answer
within 2 seconds.
