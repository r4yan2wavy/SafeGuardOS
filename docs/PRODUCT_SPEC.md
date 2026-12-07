# SafeguardOS — Product Specification (0.1)

**A safer place to explore.**

SafeguardOS is a parent-controlled Linux operating system for children's laptops
and desktop PCs. A parent installs it, creates one parent account and at least one
child account, and approves the websites and applications the child may use. The
child receives a complete, attractive desktop — browser, approved apps, clock,
sound, notifications — inside a real Linux account that cannot administer the
machine or change its own rules.

This document is the product contract. Implementation detail lives in
[ARCHITECTURE.md](ARCHITECTURE.md); security analysis in
[THREAT_MODEL.md](THREAT_MODEL.md); privacy in [PRIVACY.md](PRIVACY.md).

## 1. What SafeguardOS is

- A Debian 13 (trixie) x86-64 Linux system with SafeguardOS branding, sessions,
  services, browser and management dashboard.
- A strict **default-deny website allowlist** enforced in the browser *and* at
  the network layer, so an unapproved destination is blocked even if the child
  opens a different network client.
- A **real Linux permission model**: the parent is an administrator; the child is
  a standard user with no `sudo`, no policy-file access, no service control and
  no package installation rights.
- A **local-first** system: SQLite on the machine, no account, no subscription,
  no cloud dashboard, no telemetry. Internet is needed only to reach approved
  websites (and normal system updates, when the parent chooses to install them).
- A **transparent** parental-control tool: the child can see that controls
  exist; the parent can see destination-level activity and access requests.
  It is not spyware.

## 2. What SafeguardOS is not

- Not a browser extension, a Linux reskin, a web page pretending to be an OS, or
  a cloud parental-control service.
- Not a system that treats an approved site as permission for everything it
  links to, redirects to, or embeds.
- Not a system that records keystrokes, screenshots, passwords, microphones,
  cameras, private messages or page contents.
- Not bypass-proof. Physical access, firmware changes, external boot media and
  root compromise are outside what an ordinary OS can prevent. See
  [LIMITATIONS.md](LIMITATIONS.md).

## 3. Accounts and profiles

SafeguardOS uses the operating system's own accounts, not application-level
profiles.

| Account | Linux role | Capabilities |
|---|---|---|
| Parent (administrator) | member of `sudo`, `safeguard-admin` | full desktop, Parent Dashboard, system administration, password/recovery management |
| Child (one per child) | standard user, `safeguard-child` | branded desktop, Safeguard Browser, parent-approved applications, access requests, harmless preferences |
| `safeguard-setup` | first-boot only, `safeguard-setup` | runs the setup wizard while setup is incomplete; cannot administer the system |

The login greeter shows **profile tiles** for parent and child accounts, similar
to switching profiles on a family PC. Selecting a profile requires that
account's password. "Switch user" returns to the greeter and locks the session
being left; the parent must authenticate again. A child cannot convert their
session into an administrator session from any UI.

Parent Mode is a separate Linux session. The dashboard is not launched in Child
Mode, and holding the dashboard binary is not sufficient: every sensitive
operation is authorized again by the privileged policy service, using the
kernel-attested peer UID plus a short-lived token minted after the parent's
Linux password is verified.

## 4. Child Mode

- Branded XFCE desktop: wallpaper, panel, launcher, clock, network/battery
  status, volume, notifications.
- Safeguard Browser on the taskbar and in the launcher.
- Approved applications only, presented by the Safeguard Launcher.
- Parent-approved website tiles on the browser homepage.
- A friendly blocked page with **Request access**, explaining that a parent
  must approve the site.
- Usage status: lock state, schedule window and remaining daily time, shown
  plainly.
- A small settings app limited to wallpaper/theme, volume, brightness and
  accessibility preferences. Network, firewall, accounts, software and parental
  controls are not exposed.
- No terminal emulator, no package manager front end, no alternate browser, no
  administrator tools are installed for the child.

## 5. Parent Mode

The Parent Dashboard runs locally in the parent session and talks only to the
privileged service over a local Unix socket.

Pages:

1. **Overview** — health, lock state, today's usage, approved site/app counts,
   schedule, pending requests, recent blocked attempts. Real data only; empty
   states when there is none.
2. **Websites** — add/edit/remove/disable/search approved hostnames, choose
   whether subdomains are included, see who added a rule and when. Hostname
   validation and normalization are previewed before saving. Removal requires
   confirmation.
3. **Activity** — transparent, paginated list of website decisions: hostname,
   time, allowed/blocked, reason, child, source. No full URLs, query strings or
   page contents.
4. **Applications** — the local application catalog, per-child approval toggles.
   Applications are installed by the image, not by the child. In 0.1 the toggles
   are enforced by the launcher, not by a kernel execution boundary; child
   network egress remains broker-only regardless of which local binary runs.
5. **Schedule** — weekday/weekend windows in the configured IANA timezone,
   optional daily limit, temporary usage extension, immediate lock.
6. **Reports** — daily use, allowed/blocked counts, most-visited approved hosts,
   application launch counts. No inferred or invented statistics.
7. **Requests** — pending/decided access requests with the child's optional note;
   approving creates an explicit rule and records the approver.
8. **Security** — lock/unlock, change parent password, issue a one-time recovery
   code, export/restore a validated policy backup, health checks and critical
   security events.

Schedule, lock and time-limit enforcement happen in the policy service, the PAM
login gate and session termination — never only in the dashboard.

## 6. Website policy semantics

**Default deny.** A destination is allowed only if an active rule matches the
exact hostname, or a rule that explicitly includes subdomains matches on a label
boundary. Approving `wikipedia.org` does **not** approve `notwikipedia.org`,
`en.wikipedia.org` (unless subdomains are enabled) or anything Wikipedia links to.

Normalization (UTS-46/IDNA):

- input may be a hostname or a pasted URL; scheme is not part of a rule;
- lowercase, strip trailing dots, convert IDNs to ASCII; display the Unicode form;
- reject empty/malformed labels, IP literals (IPv4 and IPv6), credentials in
  URLs, unsupported ports, public suffixes such as `co.uk`, and invalid
  characters;
- matching is exact or `host.ends_with("." + rule)` when subdomains are enabled;
  never substring matching.

Every destination is evaluated independently: direct entry, links, redirects,
new tabs, popups, frames, embedded subresources, downloads and unsupported
protocols. Unsupported schemes are denied. HTTPS certificate validation is never
disabled and there is no interception proxy.

Decision order: locked → schedule window → daily limit → active temporary
exception → exact rule → subdomain rule → deny. Any failure (database error,
missing policy, service unavailable) results in **deny**.

## 7. Operating-system enforcement

1. **Accounts and permissions** — parent admin, child standard user; policy
   database root-owned; no child write path.
2. **AppArmor child-session profile** — defence in depth, shipped in complain
   mode in 0.1 pending VM validation (see [LIMITATIONS.md](LIMITATIONS.md)).
3. **nftables per-UID egress lock** — each child UID may only reach its own
   loopback proxy port; all other IPv4/IPv6 traffic (DNS, QUIC, VPN, direct IP)
   is dropped. Parent traffic is unrestricted.
4. **Network broker** (`sg-broker`) — explicit allowlisting HTTPS proxy: `CONNECT`
   to port 443 only, destination hostname checked against the policy service,
   TLS SNI must match the requested host, private/reserved resolved addresses
   denied, plaintext HTTP denied. No TLS interception.
5. **Managed browser** — Chromium-based Electron browser with its own UI, using
   the per-child proxy; navigation, redirects, popups, new tabs, subframes,
   downloads, permissions and unsupported protocols are all checked; fail closed.
6. **Login and session gate** — a `pam_exec` gate asks the policy service whether
   the child may log in now (schedule, lock, daily limit). A timer terminates the
   child session when a window ends or the limit is exhausted.
7. **Service protection** — the child has no sudo and no polkit admin actions;
   policy service sockets verify peer UID; the child cannot stop or reconfigure
   services, firewall or network routes.

DNS filtering is **not** relied upon. Direct IP connections are denied by default.

## 8. Safeguard Browser

Custom Electron/Chromium application (not a renamed Chromium package):

- Tabs, back/forward/reload, address bar, loading state, homepage, bookmarks for
  approved hosts, blocked page, access-request flow, policy/service-down state.
- Homepage tiles are built from the live approved list — never hard-coded.
- Each navigation is checked; an approved host never implicitly approves a link
  target, redirect target, popup or new tab.
- The browser cannot disable the policy, change its proxy or reach the network
  directly: the kernel firewall and broker enforce the same policy below it.
- No unrestricted browser settings, no extension installation by the child, no
  developer tools in production.

## 9. Privacy

Destination-level events only: hostname (no path or query string), result,
reason, child, source application and time. Local SQLite with fixed retention
windows in 0.1 (90/180/365 days by data type), exportable by the parent.
No keystrokes, screenshots, page contents, passwords, microphone, camera, chat or
message interception. No telemetry and no external transmission. See
[PRIVACY.md](PRIVACY.md).

## 10. Release 0.1 scope

In scope: the complete source tree, branded desktop and login, parent and child
modes, strict policy engine, managed browser, dashboard, setup wizard, OS-level
account/network enforcement, live ISO build pipeline and documentation.

Out of scope for 0.1: a disk installer (roadmap 0.2), signed updates, Secure Boot
signing, enforced AppArmor, per-application usage duration, multi-device sync.

The ISO is produced by `make iso` on a Debian build host. It has **not** been
built or boot-tested in the documentation environment; see
[RELEASE_NOTES.md](RELEASE_NOTES.md) for the exact status and next steps.
