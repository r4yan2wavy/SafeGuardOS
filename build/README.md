# Building SafeguardOS 0.1

`SafeguardOS-0.1.iso` is a Debian 13 “trixie” live-build image for x86-64: a
hybrid BIOS + UEFI ISO containing the SafeguardOS session, policy service,
network broker, browser, parent dashboard, first-boot wizard and branding.

> **Status:** this repository only ships the build pipeline. The image has not
> been built or booted in the cloud agent sandbox because that environment has
> no root/sudo, no `live-build`, no `debootstrap`/`xorriso`, no QEMU and only
> ~7 GB of disk. No ISO, checksum or boot result is claimed here. Build and
> boot-test it on a Debian 13 host (or a VM) with the requirements below.

## Host requirements

Supported: Debian 13 (trixie) amd64, matching the target userland. Ubuntu
24.04 is not a supported build host for releases; differences in live-build
and package versions can silently change the image. Use Debian 13.

- Root/sudo (live-build needs root for `debootstrap`, chroot and loop access).
- **Free disk: 25 GB** (chroot + squashfs + ISO + tool caches; 40 GB is
  comfortable). The finished ISO is roughly 1.2–2 GB depending on firmware and
  Electron.
- **RAM: 8 GB recommended**, 4 GB minimum (squashfs and Chromium packaging are
  memory-hungry). 2 vCPU minimum.
- Working network for apt, npm and crates during the build.
- KVM (`/dev/kvm`) for usable VM testing; TCG works but is very slow.

Packages:

```sh
sudo apt update
sudo apt install -y \
  live-build debootstrap xorriso squashfs-tools rsync \
  qemu-system-x86 qemu-utils ovmf parted e2fsprogs dosfstools mtools \
  isolinux syslinux-common syslinux-utils grub-efi-amd64-bin grub-pc-bin \
  build-essential pkg-config libssl-dev libpam0g-dev libcrypt-dev \
  python3 file curl ca-certificates git sudo
```

Toolchains:

- **Node.js 22.12+** and npm (Vite 7 / Electron 45 require it; Debian 13's
  Node 20 is too old). Verify with `node -v`.
- **Rust stable** through rustup (`$HOME/.cargo/bin/cargo`). The build script
  adds `$HOME/.cargo/bin` to `PATH`.
- `npm ci` downloads the Electron binary (about 110 MB). Do not set
  `ELECTRON_SKIP_BINARY_DOWNLOAD` for image builds; the browser runtime is part
  of the ISO. The committed `package-lock.json` must include all workspace
  apps; `build-apps.sh` falls back to `npm install` with a loud warning when
  the lockfile is stale, but a release build should have a clean `npm ci`.

## Build

```sh
# One command (downloads deps, builds Rust + Electron apps, stages, builds ISO):
# Artefact steps are executed as $SUDO_USER so rustup/npm caches are found.
sudo bash build/scripts/build-iso.sh

# If Rust and Node are installed for root instead, run the artefact steps
# yourself and let root only assemble the image. Order matters: staging first.
bash build/scripts/stage.sh
bash build/scripts/build-rust.sh
bash build/scripts/build-apps.sh
bash build/scripts/verify-stage.sh
sudo bash build/scripts/build-iso.sh --skip-artifacts
```

Split for faster iteration (order matters: staging is the base layer):

```sh
bash build/scripts/stage.sh           # assemble system/ + branding/ rootfs
bash build/scripts/build-rust.sh      # cargo build --release + stage daemons
bash build/scripts/build-apps.sh      # npm ci + Vite/Electron builds + stage
bash build/scripts/verify-stage.sh    # verify the combined tree
sudo bash build/scripts/build-iso.sh --skip-artifacts
```

Outputs:

```
releases/SafeguardOS-0.1.iso
releases/SafeguardOS-0.1.iso.sha256
build/work/iso-build.log
```

`lb build` typically takes 15–45 minutes and needs the network. The script runs
as root and only cleans `build/work/live`; it never touches the host disk layout.

If you do not have a Debian 13 host, [the CI workflow](../docs/CI.md) runs this
same build on a dedicated self-hosted Debian 13 runner and uploads the ISO and
checksum as a downloadable GitHub Actions artifact.

Validation (static, does **not** prove bootability):

```sh
bash build/scripts/verify-iso.sh
# -> file(1), sha256, El Torito BIOS/UEFI catalogue inspection
```

## Boot in QEMU

UEFI is the default; OVMF is discovered under `/usr/share/OVMF` or
`/usr/share/ovmf`. Secure Boot must be **off** (0.1 is unsigned).

```sh
# Persistence is required for a usable live session: without it, accounts,
# policies and schedules live in RAM and are lost at shutdown.
sudo bash build/scripts/create-persistence-disk.sh build/work/persistence.img 8G

# Interactive UEFI VM, 4 GiB RAM, 2 vCPU, ISO + persistence disk:
bash build/scripts/run-vm.sh --persistence build/work/persistence.img

# BIOS instead:
bash build/scripts/run-vm.sh --bios --persistence build/work/persistence.img

# Headless (serial log + QMP), useful on servers:
bash build/scripts/run-vm.sh --headless --persistence build/work/persistence.img
tail -f build/work/vm-serial.log

# Screenshot through QMP:
bash build/scripts/vm-screenshot.sh build/work/qmp.sock build/work/screenshots/boot.ppm
```

First boot autologins `safeguard-setup` into the setup wizard; it must not have
sudo (the chroot hook enforces and verifies this). The wizard creates the parent
and child Linux accounts, initial websites/apps/schedule, and returns a one-time
recovery code. On `setup.finish`, policyd disables first-boot autologin; log out
or reboot to reach the profile picker (parent administrator / child profiles).
`setup.finish` also writes `/etc/lightdm/lightdm.conf.d/90-safeguard-configured.conf`;
on a non-persistent live boot that change disappears with the session.

VM sizing:

| | Minimum | Recommended |
|---|---|---|
| RAM | 2 GB | 4 GB (Electron + XFCE) |
| vCPU | 1 | 2 |
| Disk (install/persistence) | 8 GB | 20 GB |
| Display | std VGA | std VGA, 1280×800+ |

## In-image test harness

`stage.sh` installs the harness at `/usr/lib/safeguard/tests/`. Inside the booted
VM:

```sh
sudo /usr/lib/safeguard/tests/selftest.sh
sudo /usr/lib/safeguard/tests/selftest.sh --destructive   # fail-closed test
```

See `tests/system/README.md` and `tests/security/README.md`. OS-level tests 10,
11, 13, 16, 17 require a booted VM; the build host scripts cannot substitute for
that.

## Integration contract (what the image expects)

`build/scripts/stage.sh` copies two trees verbatim onto `/`:

- `system/rootfs/**` — units, PAM/LightDM/XFCE/AppArmor/polkit/sudoers config,
  application catalog, desktop entries, session files.
- `branding/install/**` — wallpapers, icons, Plymouth/GRUB artwork.

Required files (staging fails without them):

```
etc/systemd/system/safeguard-policyd.service
etc/systemd/system/safeguard-broker.service
etc/systemd/system/safeguard-net.service
usr/share/safeguard/catalog.json
usr/share/xsessions/safeguard-child.desktop
usr/share/xsessions/safeguard-parent.desktop
usr/share/xsessions/safeguard-session.desktop
usr/share/xsessions/safeguard-setup.desktop
usr/bin/safeguard-session
usr/bin/safeguard-setup-session
usr/lib/safeguard/enter-recovery.sh
etc/systemd/system/safeguard-recovery-mode.service
etc/systemd/system/safeguard-selftest.service
etc/pam.d/common-auth
etc/security/faillock.conf
usr/lib/safeguard/sg-policyd
usr/lib/safeguard/sg-broker
usr/lib/safeguard/sg-session-gate
usr/bin/sgctl
usr/bin/sg-browser … sg-parent … sg-launcher … sg-settings … sg-setup
opt/safeguard/electron/electron
opt/safeguard/apps/browser/main.cjs
etc/safeguard/child-users
```

Expected Electron app directories and installed commands:

| Source app | Installed command |
|---|---|
| `apps/browser` | `sg-browser` |
| `apps/parent-dashboard` | `sg-parent` |
| `apps/launcher` | `sg-launcher` |
| `apps/settings` | `sg-settings` |
| `apps/setup-wizard` | `sg-setup` |

One Electron runtime is shipped at `/opt/safeguard/electron`; wrappers
`exec` it with the app directory. The chroot hook chowns `/opt/safeguard` to
root and sets `chrome-sandbox` to mode `4755`; without that mode the Chromium
sandbox fails closed. The hook also creates `safeguard-admin`,
`safeguard-child`, `safeguard-setup`, `safeguard-broker` groups, verifies
`safeguard-setup` is in neither `sudo` nor `safeguard-admin`; enables
`safeguard-policyd/broker/net/recovery-mode/selftest.service`, locks the root
password and creates an initial LightDM autologin drop-in if `system/rootfs`
did not.

Security-critical files that staging warns about (they must be present for a
release, and are checked in the release checklist below): `etc/pam.d/lightdm`,
`etc/pam.d/common-auth`, `etc/security/faillock.conf`,
`etc/sudoers.d/10-safeguard`, `usr/share/polkit-1/rules.d/10-safeguard.rules`,
`etc/apparmor.d/safeguard-child-session`,
`etc/lightdm/lightdm.conf.d/50-safeguard-autologin.conf`.

The rootfs ships one fail-closed LightDM drop-in: it requires
`safeguard-policyd`; the broker separately requires `safeguard-net`. If the
firewall fails, the PAM gate denies every child (no `firewall-ok` marker), while
the parent can still reach the dashboard to repair enforcement. The chroot hook
no longer writes a second display-manager dependency.

### Integration risks that must be re-checked on the build host

- `safeguard-policyd.service` launches approved applications. The chroot hook
  adds `70-launch-compat.conf` disabling `MemoryDenyWriteExecute`,
  `RestrictNamespaces`, `PrivateDevices` and `NoNewPrivileges` for this service
  so Electron/V8, the Chromium sandbox and `/dev/dri`/`/dev/snd` work for
  mediated child apps. The trade-off is deliberate: policyd remains a
  root-owned service with a root-owned catalog, but its child processes are
  normal desktop apps. Verify launch in the VM; the cleaner long-term design is
  a separate minimally hardened launch mediator.
- The broker runs as `safeguard-broker` and must read
  `/run/safeguard/net.json`; policyd has to write it mode 0644 (or group
  0640 with the broker group). A root-only file silently breaks all child
  networking.
- Parent/child session switching relies on LightDM's `users.conf` and PAM gate;
  console VTs remain a potential shell for the child. The VM test should check
  Ctrl+Alt+F2 and document/close the gap (for example a console-login gate).
- The broker must deny rather than crash when policyd is down. `selftest.sh
  --destructive` is the check.
- Parent password attempts at the greeter need rate limiting (`pam_faillock`)
  in addition to policyd's own admin login limiter.

`policyd` owns the runtime wiring not covered by static files: it writes
`/run/safeguard/net.json`, `/run/safeguard/safeguard.nft`, `/etc/safeguard/child-users`
and the configured-autologin override on setup completion.

## Live-build specifics worth knowing

- Base: Debian 13 trixie, amd64, hybrid ISO, BIOS (`syslinux`) + UEFI
  (`grub-efi`), no debian-installer, no memtest, xz squashfs.
- Archive areas include `non-free-firmware`; `firmware-linux-free` is in the
  package list. Add specific Wi-Fi firmware packages only after testing the
  target hardware.
- `xfce4-terminal`, alternate browsers, SSH, GUI package managers and file
  managers are deliberately **not installed**. The child gets the launcher,
  Safeguard Browser and the approved catalog.
- Boot parameters: `quiet splash loglevel=3 persistence`, the live user is
  `safeguard-setup`, and **`live-config.noroot` is mandatory**: live-config's
  sudo/policykit components would otherwise add the live user to sudo at every
  boot. `live-config.noautologin` stops live-config's own autologin; the
  SafeguardOS LightDM drop-in still autologins `safeguard-setup` into the
  dedicated setup session (verified by design, to be confirmed in the VM). The
  live user's groups are `safeguard-setup,audio,video,netdev` — never `sudo`.
  The setup account gets a random unrecorded password (not a locked one, which
  can make PAM reject autologin) and must remain without admin rights until the
  parent account exists.
- `apt-recommends` is disabled to keep the image lean.
- The image is unsigned. Secure Boot must be disabled; do not present this as a
  signed OS. Firmware passwords and physical security remain the parent's
  responsibility (`docs/THREAT_MODEL.md`).
- 0.1 is a live image with optional persistence; a disk installer (Calamares)
  is a documented 0.2 deliverable, not implemented here. Do not describe the ISO
  as an installed-OS installer.

## Release checklist (before claiming an image is good)

- [ ] `build/scripts/build-iso.sh` completes; `build/work/iso-build.log` has no
      package-install or hook errors.
- [ ] `verify-iso.sh` finds both BIOS and UEFI boot images.
- [ ] QEMU UEFI boots to Plymouth → greeter/wizard; screenshot captured.
- [ ] Setup wizard creates parent + child; child is not in `sudo` or
      `safeguard-admin`; recovery code displayed once.
- [ ] Parent dashboard works against the live policy service; child cannot open
      it.
- [ ] Approved site works; unapproved, lookalike, subdomain and IP are blocked;
      blocked page can request access.
- [ ] `sudo /usr/lib/safeguard/tests/selftest.sh` has no FAIL.
- [ ] Reboot with persistence keeps accounts, rules and schedules (test 15).
- [ ] Release notes state exactly what was tested, hardware/VM used, and every
      known limitation.

## Known limitations of this pipeline

- No signed Secure Boot chain.
- No disk installer in 0.1; only live + persistence.
- Browser and Debian security updates require rebuilding the image / installing
  updates while the parent session is online; an update UI is not implemented in
  0.1 and must not be faked.
- Electron runtime updates are coupled to image rebuilds.
- Parent dashboard and test GUI flows need a display; they cannot run in the
  headless cloud sandbox.
