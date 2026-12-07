# SafeguardOS 0.1.0 — Release Notes

**Status: source release candidate. No ISO has been built or booted in the
environment where this repository was assembled.**

This file must be updated with actual build and test evidence before any image is
distributed. It intentionally does not claim successful boot, VM or hardware
results.

## What is implemented in the source tree

- **Linux foundation** — Debian 13 “trixie” amd64 live-build configuration for a
  hybrid BIOS+UEFI ISO, branded Plymouth and GRUB assets, systemd units.
- **Sessions** — LightDM + slick-greeter with profile tiles; separate XFCE child
  and parent sessions; real Linux parent (administrator) and child (standard)
  accounts; “switch user” returns to the greeter; PAM session gate.
- **Policy engine** — Rust `sg-policyd` with SQLite migrations, strict hostname
  normalization (IDNA, trailing dots, IP/public-suffix rejection), exact and
  explicit-subdomain matching, default deny, schedules (IANA timezone, overnight
  windows), daily limits, locks, temporary exceptions, access requests, audit
  events, rate-limited parent authentication, backup/restore validation, and
  health reporting.
- **Network enforcement** — per-child nftables egress lock to a dedicated loopback
  proxy port; Rust `sg-broker` allowlisting `CONNECT` proxy that validates the
  destination hostname, port 443 and TLS SNI, blocks private/reserved resolved
  addresses, and never terminates or intercepts TLS.
- **Safeguard Browser** — Electron/Chromium + React custom browser with tabs,
  address bar, approved-site homepage, blocked page with access request,
  navigation/redirect/popup/protocol checks, download and permission denial,
  proxy-only networking, service-down fail-closed UI.
- **Parent Dashboard** — local Electron/React dashboard for overview, website
  CRUD with validation preview, activity log, application approvals, schedules,
  reports, requests, lock, password change, recovery code, backup/restore and
  security events. The renderer never holds the admin token.
- **Child apps** — launcher (approved sites/apps, requests, help), limited
  settings (theme, wallpaper, volume, brightness, accessibility), first-boot
  setup wizard (parent/child accounts, sites, apps, schedule, recovery code).
- **System integration files** — nftables unit, PAM gate configuration, polkit and
  sudoers rules, XFCE session skeletons, application catalog, LightDM autologin
  for the setup session, AppArmor profile (complain mode), sysctl hardening.
- **Documentation** — product spec, architecture, threat model, privacy, build,
  install, test, security-test matrix, troubleshooting, limitations, roadmap, six
  ADRs.
- **Automated checks** — Rust unit/integration tests, Vitest suites, TypeScript
  type checks, app build pipeline, branding validators.

Nothing in this list is by itself evidence that the booted system works.

## Verification status

| Item | Status |
|---|---|
| Rust unit/integration tests | **Passed** in the unprivileged assembly sandbox on 2026-12-07: 78 tests, including 9 end-to-end policy flows (setup, auth, matching, requests, lock/schedule, backup/restore/tamper, recovery). Source-level evidence only. |
| TypeScript type checks / Vitest / app builds | **Passed** in the same environment: 83 Vitest tests across all five apps, all app type checks and production builds. Not a runtime/VM test. |
| ISO built | **No.** The assembly environment is unprivileged and lacks live-build/debootstrap/xorriso. |
| Booted in QEMU (UEFI or BIOS) | **No.** QEMU is unavailable in the assembly environment. |
| First-boot wizard / greeter / desktop screenshots | **None.** |
| Mandatory security tests 1–18 | Source-level portions are covered by passing Rust and Vitest tests; all VM/boot rows remain **not executed**. See [SECURITY_TESTS.md](SECURITY_TESTS.md). |
| Physical hardware tested | **None.** |

The cloud environment can run source-level tests (when toolchains are installed),
but it cannot build or boot an ISO. A source test pass is not an ISO test.

## What is incomplete or not included in 0.1

- **No disk installer.** 0.1 is a live image; persistence requires a separate
  labelled partition. Calamares installer is roadmap 0.2.
- **No signed release or Secure Boot support.** The ISO is unsigned; Secure Boot
  must be disabled or a MOK enrolled manually. No signing keys are provided.
- **AppArmor is in complain mode.** It is not an enforced boundary until the
  profile is validated on a booted VM.
- **No automatic browser/Electron security updates.** Debian security updates can
  be applied by the parent, but the bundled Electron runtime updates only with a
  new image/app bundle (roadmap 0.2).
- **No per-application usage duration.** Reports include launch counts and session
  usage, not app run time.
- **No hardware validation.** The image includes broad Debian firmware, but no
  laptop/desktop model has been tested.
- **Single-child UX.** The database and API support multiple child profiles; the
  setup wizard creates one and the dashboard experience for multiple children is
  basic.
- **No signed application installation flow.** The child cannot install software;
  the parent cannot install arbitrary packages through the dashboard in 0.1.
- **Activity export and one-click erasure** are documented but not exposed as UI
  controls in 0.1.

## Security limitations (summary)

- Physical access (firmware, external boot, disk removal, root console) can bypass
  any application-level control. No “bypass-proof” claim is made.
- Hostname allowlisting cannot inspect page content; shared hosts/CDNs and
  approved pages can serve material the parent did not anticipate.
- There is no TLS interception; SafeguardOS restricts destinations, not content.
- Non-HTTP(S) protocols from the child are blocked, including DNS, QUIC, VPN and
  WebSockets; some sites/apps will not work as a result.
- Electron/Chromium vulnerabilities remain until an updated image/bundle is
  installed.
- A compromised parent account, root, kernel or firmware defeats the model.
- `notwikipedia.org` style lookalikes are blocked; approved hosts themselves may
  link to or embed unapproved sites, which are blocked independently.

Full analysis: [THREAT_MODEL.md](THREAT_MODEL.md) and
[LIMITATIONS.md](LIMITATIONS.md).

## Next steps before calling 0.1 released

1. Build on a Debian 13 amd64 host with root and network
   (`sudo make iso`) and record the SHA-256.
2. Boot UEFI and legacy BIOS in QEMU with a persistence disk. Complete the setup
   wizard. Capture screenshots and logs.
3. Execute the 18 mandatory security tests and the VM matrix in
   [TESTING.md](TESTING.md); record failures, not just passes.
4. Validate Plymouth, greeter, panel, applications, nftables, broker SNI,
   Electron sandbox permissions and schedule termination in the booted system.
5. Validate AppArmor in complain mode, then decide whether to enforce it.
6. Update these release notes with the real results, then tag the release.
