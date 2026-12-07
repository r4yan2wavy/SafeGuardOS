# Roadmap

The order is deliberate: security and reliable enforcement first, polish later.

## 0.1 — Foundation release (current)

- Debian 13 live ISO pipeline (BIOS + UEFI), branded Plymouth/GRUB, LightDM
  profile tiles, XFCE child and parent sessions.
- Rust policy service with SQLite, strict hostname normalization/matching,
  default deny, schedules, locks, usage limits, access requests, audit events,
  backup/restore, admin token authentication.
- Safeguard Browser (Electron/Chromium) with navigation guards, managed homepage,
  blocked page and request flow.
- Parent Dashboard: overview, websites, activity, applications, schedule, reports,
  requests, security/recovery.
- Child apps: launcher, limited settings, first-boot wizard.
- OS enforcement: standard child account, per-UID nftables egress lock,
  allowlisting broker without TLS interception, PAM login/session gate,
  process/session termination outside schedule.
- Documentation, threat model, privacy, ADRs, tests.

Known 0.1 gaps: no disk installer (live + persistence only), unsigned ISO,
unsigned Secure Boot, AppArmor in complain mode, no signed browser update channel,
no per-app duration reporting, no hardware validation.

## 0.2 — Installable, updatable

1. **Calamares installer** with SafeguardOS branding, automatic partitioning
   opt-in, encrypted disk (LUKS) option, account creation delegated to the setup
   flow, and a recovery partition strategy.
2. **Signed update bundles** for the Electron runtime/apps and SafeguardOS
   services: offline-first, parent-initiated, signature verification, rollback,
   never silently resetting policy.
3. **Enforce AppArmor** after the profile has passed the full VM/session matrix;
   remove complain-mode default.
4. **Browser hardening**: separate child-browser profile directories, per-tab
   crash isolation, explicit download policy with allowlisted file types, and a
   documented Chromium update cadence.
5. **Secure Boot**: sign shim/GRUB/kernel with a distribution key, document MOK
   enrolment; verify UEFI boot on real hardware.
6. **Application bundles**: parent-only installation from signed local media,
   validated package source, per-app network policy derived from explicit
   destinations rather than ambient approval.

## 0.3 — Family polish and accessibility

- Multiple children with per-profile dashboards, generated schedules, and
  per-child app sets.
- Accessibility audit: screen reader labels, large text, high contrast, keyboard
  navigation for launcher/dashboard/browser/blocked page.
- Child-facing transparency page (“what is recorded and why”) and parent
  one-click activity erasure.
- Backup scheduling to parent-selected removable media, with integrity checks.
- Network diagnostics for parents: why a host was blocked, broker/SNI status,
  and a safe “test this destination” action that does not change policy.
- Localization infrastructure (strings extraction, RTL support) without external
  translation services.

## Explicitly out of scope unless revisited by an ADR

- Cloud dashboards, remote monitoring, mobile push, subscription services.
- TLS interception, content inspection, keystroke/screen capture.
- “AI” content filtering or automatic website approval.
- A mobile app; local-only remains the default.
- Bypass-proof claims; physical access remains outside the model.

## Success criteria for a release

1. ISO built on a recorded Debian host and booted in UEFI and BIOS QEMU with
   documented evidence.
2. All 18 mandatory security scenarios executed and recorded, including failures.
3. No known fail-open path in the website or application policy.
4. Backup/restore and upgrade preserve policy and never weaken authentication.
5. Documentation updated with actual limitations, not aspirations.
