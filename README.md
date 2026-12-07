# SafeguardOS 0.1

**A safer place to explore.** SafeguardOS is a parent-controlled, Debian-based
Linux operating system for x86-64. It is built around a strict default-deny
website allowlist, real Linux account boundaries for Parent Mode and Child Mode,
an allowlisting network broker that the child account cannot bypass with another
browser or direct network access, and a local parent dashboard.

This repository contains the full source for the 0.1 release: the policy
service, network broker, PAM session gate, five Electron apps, system
configuration, a live-build ISO pipeline, security tests and design
documentation.

> **Build status:** the software in this tree has been built and tested as far as
> an unprivileged Linux sandbox allows. The bootable ISO has **not** been built
> or booted in this environment: it has no root/sudo, `live-build`,
> `debootstrap`, `xorriso` or QEMU. No ISO, checksum or VM boot result is claimed.
> Build and boot-test it on a Debian 13 host with the commands below. See
> [docs/LIMITATIONS.md](docs/LIMITATIONS.md) for the complete honest status.

## What 0.1 includes

- **Two real Linux profiles.** Parent Mode and Child Mode are separate Linux
  accounts, selected from the LightDM greeter like Windows account tiles.
  Parent Mode has administrative rights; the child account is not in `sudo`,
  `safeguard-admin` or any privileged group.
- **Default-deny browsing.** A parent approves an exact hostname (optionally
  including its subdomains). Approving a site never approves a linked site, and
  the browser checks every main frame, subframe, popup and redirect. IP
  literals, unsupported protocols, search-result URLs and invalid hostnames are
  denied.
- **OS-level enforcement, not a browser skin.** Each child gets a loopback
  broker port. nftables permits that child UID to reach only its own port, so
  direct HTTPS, HTTP, DNS, QUIC and alternate browsers have no route. The Rust
  broker validates `CONNECT host:443`, asks the policy daemon, checks TLS SNI,
  refuses private targets, and fails closed if policy is unavailable. There is
  no HTTPS interception.
- **Local-first parent controls.** The dashboard shows approvals, access
  requests, screen-time schedules, app approvals, locks, activity and reports.
  Only hostnames are recorded; page content, query strings, passwords,
  keystrokes and screenshots are never captured. No cloud service is required.
- **First-boot setup.** The setup wizard creates the parent and child Linux
  accounts, chooses starter sites and apps, and produces a one-time recovery
  code. The parent password is the Linux password and is never stored twice.
- **A real ISO pipeline.** Debian 13 trixie live-build with hybrid BIOS/UEFI
  boot, persistence support, QEMU runners and static verification scripts.

## Repository layout

| Path | Contents |
|---|---|
| `services/policyd` | Authoritative Rust policy daemon, SQLite schema, admin/child/setup IPC, backup and recovery, `sgctl` |
| `services/broker` | Rust per-child allowlisting CONNECT proxy with SNI validation |
| `services/session-gate` | PAM gate that denies child sessions outside schedule or while locked |
| `services/sg-common` | Shared protocol, hostname normalisation, policy matching, nftables rendering |
| `apps/` | Electron apps: Safeguard Browser, Parent Dashboard, Launcher, Settings, Setup Wizard |
| `shared/` | Shared TypeScript protocol types, IPC client and design system |
| `system/rootfs` | systemd units, PAM, polkit, sudoers, LightDM, XFCE skeletons, AppArmor profile |
| `build/` | live-build configuration, staging and ISO scripts |
| `tests/` | In-VM self-test and security test scripts |
| `docs/` | Product spec, architecture, threat model, privacy, testing, limitations, ADRs |
| `branding/` | Logo, icons, wallpapers, greeter and boot themes |

## Build and test

Host requirements and package lists are in [docs/BUILDING.md](docs/BUILDING.md).
Debian 13 amd64, Node.js 22.12+, Rust stable, root/sudo, ~25 GB free disk and
network access are required for the ISO. If you do not have a Debian host, the
[self-hosted CI workflow](docs/CI.md) builds the ISO on a privileged Debian 13
runner and uploads it as a downloadable artifact.

```bash
npm ci
make test                 # Rust + TypeScript + Vitest + shell syntax
sudo make iso             # builds releases/SafeguardOS-0.1.iso and .sha256
make vm                   # boots it in QEMU (UEFI; --bios for legacy)
```

Faster iteration:

```bash
bash build/scripts/stage.sh
bash build/scripts/build-rust.sh
bash build/scripts/build-apps.sh
sudo bash build/scripts/build-iso.sh --skip-artifacts
```

The ISO build needs root for `debootstrap` and loop devices, but artefact
commands run as the invoking user so rustup/npm caches are found. The finished
image is unsigned; Secure Boot must be disabled for 0.1. Persistent storage is
opt-in via a disk labelled `persistence` (see
[docs/INSTALLATION.md](docs/INSTALLATION.md)).

## Security and privacy

- [Threat model](docs/THREAT_MODEL.md)
- [Security tests and results](docs/SECURITY_TESTS.md)
- [Privacy design](docs/PRIVACY.md)
- [Known limitations](docs/LIMITATIONS.md)
- [Release notes](docs/RELEASE_NOTES.md)

SafeguardOS 0.1 is not claimed to be bypass-proof. A child with physical access
to the machine, a second boot device, or the ability to modify firmware is out
of scope for this release. AppArmor confinement is shipped in complain mode
pending VM validation. These and other limits are documented rather than
hidden.

## Licence

Source code is MIT licensed. The SafeguardOS name, logo and visual identity are
reserved; see [LICENSE](LICENSE).
