# SafeguardOS Architecture

This document describes the implemented architecture of SafeguardOS 0.1: the
layers, processes, trust boundaries, data model and request flow. Behavioural
contracts are in [PRODUCT_SPEC.md](PRODUCT_SPEC.md); the wire protocol in
[IPC_PROTOCOL.md](IPC_PROTOCOL.md); risks in [THREAT_MODEL.md](THREAT_MODEL.md).

## 1. Layers

| # | Layer | Implementation |
|---|---|---|
| 1 | Linux base | Debian 13 “trixie” amd64, systemd, X11, LightDM, XFCE, AppArmor, nftables |
| 2 | Sessions and desktop | LightDM + slick-greeter profile tiles; XFCE parent and child sessions; branded panel, wallpaper and launchers |
| 3 | Policy service | `sg-policyd` (Rust): SQLite policy store, decisions, schedules, usage, access requests, app launch mediation, admin API, audit events, backup/restore |
| 4 | Network broker | `sg-broker` (Rust): per-child loopback HTTPS `CONNECT` proxy, allowlist + SNI validation, no interception |
| 5 | Managed browser | `sg-browser` (Electron/Chromium + React): custom browser UI, navigation guards, blocked page, request access |
| 6 | Parent dashboard | `sg-parent` (Electron + React): local-only management UI over the admin socket |
| 7 | Child shell apps | `sg-launcher`, `sg-settings`, `sg-setup` (Electron + React); `sg-session-gate` (Rust) for PAM and limits |
| — | Local database | SQLite in `/var/lib/safeguard/policy.db`, owned by root, WAL mode, versioned schema |

Everything is local. No component requires a cloud service, remote account,
paid API or telemetry endpoint.

## 2. Process, UID and socket map

```
                    ┌──────────────────────────── parent session (parent UID) ───────────────────────────┐
                    │  XFCE  +  sg-parent (Electron)                                                        │
                    └───────────────┬───────────────────────────────────────────────────────────────────────┘
                                    │ /run/safeguard/admin.sock  (root:safeguard-admin 0660)
┌─────────────────┐                 ▼
│ sg-browser      │  policy.sock   ┌──────────────────────────────────────────────┐   /var/lib/safeguard/policy.db
│ sg-launcher     │───────────────▶│  sg-policyd  (root, systemd, hardening)      │────────────── SQLite (root 0600)
│ sg-settings     │  (child UID)   │  decisions · schedules · usage · requests    │
└─────────────────┘                │  admin auth · audit · backup · launch        │
        │                          └───────▲───────────────▲──────────────────────┘
        │ loopback proxy port              │ internal.sock │ internal.sock (root group)
        ▼                                  │               │
┌───────────────────────────────────┐      │        ┌──────┴───────────────┐
│ sg-broker (dedicated UID)         │──────┘        │ sg-session-gate      │◀── PAM auth/session
│ CONNECT :443 · host + SNI check   │               │ login / usage gate   │
└───────────────┬───────────────────┘               └──────────────────────┘
                │ allowlisted TCP to internet
                ▼
        approved HTTPS destinations
```

| Component | Runs as | Network | Persistent access |
|---|---|---|---|
| `sg-policyd` | root, hardened systemd unit | none | `policy.db`, `/run/safeguard` |
| `sg-broker` | `safeguard-broker` | loopback listener per child; outbound 443 | none (state read from `/run/safeguard/net.json`) |
| `sg-browser`, `sg-launcher`, `sg-settings` | child UID | only its broker port (nftables) | own profile/preferences |
| `sg-parent` | parent UID | only local socket | admin token in memory only |
| `sg-setup` | `safeguard-setup` | none | via setup socket |
| `sg-session-gate` | root (PAM), short-lived | internal socket | none |
| LightDM / XFCE | system / session UID | per session | session config |

Sockets are Unix domain sockets with strict modes; there is no TCP management
API. Peer identity comes from `SO_PEERCRED`, not from request fields.

## 3. Policy database

SQLite (WAL, foreign keys, `busy_timeout`, integrity check at startup, versioned
migrations; unknown/newer schema versions are refused):

- `accounts` — username, display name, Linux UID, role (`parent`, `child`, `setup`).
- `website_rules` — id, child, normalized hostname, display host, subdomain flag,
  enabled flag, label, category, created/updated timestamps, creator.
- `app_catalog` — installed application metadata loaded from the root-owned image
  catalog (id, name, category, executable).
- `app_approvals` — per-child approval.
- `schedules`, `schedule_windows` — IANA timezone, daily limit, wall-clock windows
  (supports overnight windows).
- `temp_exceptions` — expiring website/usage exceptions.
- `access_requests` — hostname, note, status, timestamps, deciding parent, rule.
- `events` — destination events (hostname only) and security events.
- `usage_days` — seconds of active child session per local day.
- `locks` — per-child lock and reason.
- `settings` — setup state, timezone, and other scalar settings.
- `schema_migrations` — applied versions.

Credentials are **not** in this database. Parent authentication verifies the
Linux account's hash in `/etc/shadow` (yescrypt via libxcrypt). Password changes
go through `chpasswd` from the root service. Recovery codes are stored only as
Argon2id hashes in `settings`.

## 4. Request flow: one website navigation

1. The child types `news.example.org` or clicks a tile/link in `sg-browser`.
2. The browser's main process normalizes the destination and calls
   `child.decideWeb` over the policy socket.
3. `sg-policyd` obtains the peer UID, resolves the child account, evaluates lock →
   schedule → daily limit → temporary exception → exact rule → subdomain rule.
   It records a hostname-only event and returns allow/deny plus a reason.
4. If denied, the browser never issues a request; it shows the branded blocked
   page with **Request access**. If allowed, Chromium sends a `CONNECT` to the
   child's dedicated loopback proxy port (never to the destination directly).
5. nftables only permits that child UID to that port; all other egress is dropped.
6. `sg-broker` asks `internal.netDecide` for `{uid, hostname}`. It requires the
   destination port to be 443, rejects IP literals and private/reserved resolved
   addresses, establishes the upstream connection and verifies the TLS
   `ClientHello` server name matches the approved hostname. It splices bytes
   without terminating TLS.
7. The page loads. Approved pages may reference unapproved third-party hosts;
   those subresource connections are independently denied by the broker. The
   page may render partially; the parent can add explicit support hosts. This is
   default-deny working as intended, not a failure.
8. If the policy service is unavailable, steps 2/6 deny. The child sees a clear
   “can't check this right now” state; no access is granted.

Redirects, new tabs, popups, frames and links repeat the same evaluation with
the new destination. There is no inheritance of approval.

## 5. Session, schedule and application enforcement

- **Login:** `/etc/pam.d/lightdm` runs `sg-session-gate` after password
  verification. It allows parents and setup; for a child it asks
  `internal.sessionCheck`. A deny (locked, outside window, limit reached, or
  policy service unavailable) fails the login with a clear message.
- **Runtime:** a policyd timer evaluates the child session every 30 seconds
  using logind session state; when the window closes or the daily budget is
  exhausted, the session is terminated. Usage is measured from logind sessions,
  not a child-controllable heartbeat.
- **Application launch:** the launcher never executes arbitrary paths. It sends
  a catalog `appId`; policyd re-checks the approval and launches the root-owned
  catalog executable as the peer UID with a sanitized environment. Application
  approvals are enforced by this launcher, not by the kernel: in 0.1 the child
  can still start another installed binary from an XFCE menu or a shell. Network
  egress remains locked to the broker regardless of which local binary runs, but
  the parent's Applications toggles are not an OS execution boundary until the
  AppArmor profile is validated and enforced (it ships in complain mode).
- **Lock:** parent lock writes the lock row; the gate refuses new child logins
  and policyd terminates existing child sessions.
- **Switch user:** the child session is locked and LightDM returns to the
  greeter. The parent authenticates at the greeter; there is no in-app elevation.

## 6. Trust boundaries

1. **Child processes → policyd:** untrusted. All input validated; peer UID from the
   kernel; no direct database access; no shell; launch restricted to catalog IDs.
2. **Child processes → network:** untrusted. nftables drops all egress except the
   child's broker port; broker re-checks every destination with policyd.
3. **Browser → network:** untrusted even if the browser is compromised. The broker
   and firewall do not rely on browser cooperation.
4. **Parent dashboard → policyd:** authenticated but still untrusted input.
   Parent capability is granted by UID + token + fresh-auth for sensitive writes;
   the dashboard cannot write policy files itself.
5. **Setup session → policyd:** limited to an incomplete setup or armed recovery;
   account creation is server-side with validated usernames.
6. **Root and kernel:** trusted. Root compromise, kernel compromise and physical
   access defeat any application-level control; see
   [THREAT_MODEL.md](THREAT_MODEL.md).
7. **Approved websites:** untrusted content. Filtering is hostname-based and does
   not inspect page content or decrypted TLS.

## 7. Build and image pipeline

The image is built on a Debian 13 amd64 host with root, network access and
`live-build` installed:

```
source tree
  ├─ npm workspaces ──▶ Electron app releases (renderer + main + preload)
  ├─ Cargo workspace ─▶ static Rust binaries (policyd, broker, session-gate, sgctl)
  ├─ system/rootfs   ─▶ /etc, /usr, configs, catalog, sessions
  ├─ branding/install ─▶ backgrounds, icons, Plymouth, GRUB theme
  └─ staging tree ────▶ live-build config/includes.chroot
                              │
                              ▼
                     live-build (Debian trixie, amd64)
                              │
                              ▼
                 releases/SafeguardOS-0.1.iso  (BIOS + UEFI)
```

`make iso` performs staging, invokes live-build and writes a checksum. The cloud
documentation sandbox has no root, `live-build`, `debootstrap`, `xorriso` or
QEMU, so the ISO is not built here; see [BUILDING.md](BUILDING.md).

## 8. Repository map

```
apps/            browser, parent-dashboard, launcher, settings, setup-wizard
shared/          TypeScript types, policy socket client, navigation, design system
services/        Rust policyd, broker, session gate, shared protocol, sgctl
system/          rootfs overlay: systemd units, PAM, nftables, LightDM, XFCE,
                 polkit, sudoers, app catalog, AppArmor profile
branding/        SVG/PNG identity, wallpapers, Plymouth and GRUB themes
build/           live-build config, staging and ISO scripts, QEMU helpers
tests/           cross-cutting security/system tests and in-VM self-test
docs/            this documentation set and ADRs
releases/        built images and checksums (not committed)
```

## 9. Operational assumptions

- The system clock and timezone database are correct; schedules use IANA zones.
- NetworkManager is available for parent-managed Wi-Fi; child network changes are
  denied by policy.
- The image supplies the application catalog; 0.1 does not support installing
  arbitrary packages. A signed local application bundle flow is roadmap 0.2.
- Updates are Debian security updates applied by the parent; browser/runtime
  update packaging is roadmap 0.2, not a fake update button.
