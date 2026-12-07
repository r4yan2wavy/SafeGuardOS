# ADR 0001 — Debian 13 + live-build as the OS foundation

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

SafeguardOS must be a real, bootable x86-64 Linux system with a graphical
desktop, systemd services, nftables, AppArmor, LightDM, a Chromium-based browser
and an offline build process. The team has limited time and must not write a
kernel or maintain a distribution from scratch. Reproducible image building,
long-term security support and broad hardware support matter more than novelty.

## Decision

Use **Debian 13 “trixie” amd64** as the base and **live-build 3.x** to produce a
hybrid BIOS+UEFI ISO. Customisation happens through package lists, chroot hooks
and a staged rootfs overlay. No custom kernel, no remastered third-party image.

## Alternatives considered

- **Ubuntu:** heavier default services, Snap integration and release cadence add
  complexity and cloud-adjacent assumptions; live-build support is less direct.
- **Fedora / ostree:** immutable layering of custom Electron apps and Rust
  services is a different build model; signing/updating is more complex for 0.1.
- **Arch:** excellent control, but rolling releases and manual installation are a
  poor fit for a family appliance that needs predictable maintenance.
- **Alpine:** musl, no systemd/AppArmor, Chromium/Electron support friction.
- **Buildroot/Yocto:** too much integration work for a desktop/browser OS in the
  available time; appliance tooling, not a general desktop.

## Consequences

- Root is required on the build host; builds are not reproducible bit-for-bit due
  to timestamps and archive state, so release evidence must record the ISO hash
  and build environment.
- The image is large (desktop + Electron runtime) and must be built on Debian 13;
  the cloud sandbox cannot run live-build.
- Debian security updates are available and can be installed by the parent, but
  the custom Electron runtime still needs its own update path (roadmap).
- Debian's AppArmor, nftables, PAM, LightDM and XFCE packages reduce the amount of
  security-critical code we must write.
- The live image needs persistence for a usable account-based trial until the
  Calamares installer lands.
