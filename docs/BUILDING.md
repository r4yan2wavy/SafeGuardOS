# Building SafeguardOS

SafeguardOS is built on Debian 13 “trixie” amd64. The build produces a hybrid
BIOS+UEFI live ISO at `releases/SafeguardOS-0.1.iso`.

> **Status:** this repository's ISO has **not** been built or boot-tested in the
> cloud documentation environment (no root, no `live-build`, no `xorriso`, no
> QEMU). Do not treat a successful source build or unit test run as evidence that
> the ISO boots. Follow [TESTING.md](TESTING.md) on a real build host.

## 1. Host requirements

- Debian 13 amd64 (Ubuntu 24.04 is not the supported build host; live-build
  behaviour differs).
- Root (live-build and chroot hooks require it).
- 25–30 GB free disk (chroot, squashfs, ISO, QEMU images), 4 GB RAM minimum,
  8 GB recommended.
- Working network access to `deb.debian.org` (packages) and the npm registry
  (Electron runtime download).
- x86-64 CPU; KVM recommended for VM testing, but TCG works.

Packages:

```bash
sudo apt update
sudo apt install -y \
  live-build debootstrap xorriso squashfs-tools isolinux syslinux-common \
  grub-pc-bin grub-efi-amd64-bin mtools dosfstools \
  qemu-system-x86 qemu-utils ovmf parted e2fsprogs sudo \
  build-essential pkg-config libssl-dev libpam0g-dev libcrypt-dev \
  file curl ca-certificates git rsync \
  nodejs npm python3
```

Node **22 or newer** is required by the app toolchain. Debian's packaged Node may
be older; install Node 22 from your preferred trusted source and verify
`node --version`. Rust stable (1.80+) is required; install with `rustup` if the
distribution package is older:

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"
rustc -V && cargo -V
```

Electron is downloaded during `npm ci` (about 100 MB). The cloud sandbox skips
this because there is no display; a real ISO build must not skip it, because the
runtime is shipped in the image.

## 2. Build targets

From the repository root:

| Command | What it does |
|---|---|
| `make test` | Rust tests, TypeScript type checks, Vitest suites, shell syntax checks |
| `make apps` | Installs npm dependencies and builds all Electron apps into `apps/*/release` |
| `make daemons` | Builds release Rust binaries (`sg-policyd`, `sg-broker`, `sg-session-gate`, `sgctl`) |
| `make stage` | Assembles the root filesystem overlay in `build/work/stage` |
| `make iso` | Runs `stage` and live-build, then writes `releases/SafeguardOS-0.1.iso` and its SHA-256 |
| `make vm` | Boots the built ISO in QEMU (UEFI by default) |
| `make clean` | Removes build work directories (keeps `node_modules` and Cargo caches) |

Equivalent scripts are in `build/scripts/` if a Makefile target is unavailable:

```bash
bash build/scripts/build-apps.sh
bash build/scripts/build-rust.sh
bash build/scripts/stage.sh
sudo bash build/scripts/build-iso.sh
sudo bash build/scripts/create-persistence-disk.sh   # optional test disk
```

`build-iso.sh` refuses to run without root and exits with a clear message if
`lb` or `xorriso` is missing. The root `Makefile`, when present, is a thin
wrapper over these scripts; use the scripts directly if a target is absent.

## 3. What the image includes

- Debian trixie base, kernel, initramfs, firmware, UEFI and BIOS bootloaders.
- XFCE, LightDM + slick-greeter, NetworkManager, PipeWire, fonts, accessibility
  basics; no terminal emulator or alternate browser for the child.
- SafeguardOS Rust services, Electron apps, shared design assets, systemd units,
  nftables rules, PAM session gate, LightDM profile configuration, XFCE parent
  and child session skeletons, application catalog, polkit/sudoers rules.
- Plymouth boot theme and GRUB theme from `branding/`.
- Branded wallpapers, greeter background and application icons.

The staged tree is generated from `system/rootfs`, `branding/install`, app
`release/` folders and the compiled Rust binaries. Everything installed is
root-owned; the Electron `chrome-sandbox` helper must remain mode `4755` (the
build hook sets it) so Chromium's sandbox can start. Do not run the browser with
`--no-sandbox`.

## 4. Build the ISO

```bash
# from a clean checkout on the Debian host
npm ci
make test
sudo make iso
sha256sum releases/SafeguardOS-0.1.iso
```

`live-build` will take 15–40 minutes depending on network and CPU and print a
great deal of output. The ISO is a hybrid image: it boots via UEFI and legacy
BIOS. If the build fails, read the first error in the log and consult
[TROUBLESHOOTING.md](TROUBLESHOOTING.md); do not “fix” failures by disabling
policy services, firewall rules or authentication.

## 5. Reproducibility and artefacts

- Pin `package-lock.json` and `Cargo.lock`; do not upgrade dependencies to make a
  build pass.
- The ISO contains a timestamped filesystem and a Debian package snapshot from the
  build day, so bit-for-bit reproducibility is not claimed for 0.1. Record the
  commit, host, Debian archive state and ISO SHA-256 with the release.
- `releases/` is excluded from version control. The ISO is a build artefact; it
  must be rebuilt or stored by the release owner. A checkpoint/archive does not
  carry it.
- Do not publish an ISO built from uncommitted local changes without labelling it
  as such.

## 6. The cloud-sandbox limitation (exact)

The environment used to author this repository is an unprivileged Ubuntu 24.04
container with:

- no `sudo`/root (`no new privileges`), therefore no `debootstrap`/`live-build`
  chroot and no root-owned installation;
- no `live-build`, `debootstrap`, `xorriso`, `qemu-system-x86_64`, OVMF or
  `mksquashfs`;
- ~7 GB free disk and ~4 GB RAM, below a comfortable full-desktop ISO build.

Consequences:

- Rust tests, TypeScript type checks and Vitest can run there (toolchains
  permitting) and are useful, but they do **not** validate the ISO, the boot
  loader, the graphical session, LightDM, PAM, nftables or the sandboxed
  Electron runtime.
- The ISO must be built and boot-tested on a Debian 13 host as described above.
  The repository provides the scripts and QEMU helpers; it does not claim a
  resulting image exists.

## 7. Next steps for a release engineer

1. Build on a clean Debian 13 host at the release commit.
2. Record `sha256sum` in `releases/SafeguardOS-0.1.iso.sha256`.
3. Boot it in QEMU UEFI **and** legacy BIOS with a persistence disk; complete the
   setup wizard; run the in-guest self-test (see [TESTING.md](TESTING.md)).
4. Test with a spare physical machine (Secure Boot disabled, data backed up).
5. Update [RELEASE_NOTES.md](RELEASE_NOTES.md) with actual results, including
   failures, before distributing anything.
