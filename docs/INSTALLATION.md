# Installing and Running SafeguardOS 0.1

The first release is a **live image**, intended for evaluation in a virtual
machine. A disk installer (Calamares) is roadmap 0.2. Do not install over a host
computer; the image does not partition disks automatically.

> The ISO is produced by `make iso` on a Debian 13 build host. It is not built in
> the cloud environment used to develop this repository. See
> [BUILDING.md](BUILDING.md) before following these steps.

## 1. Create the virtual machine

Use QEMU on a Linux host with OVMF (UEFI firmware) installed. Minimum: 2 vCPU,
2 GB RAM, 15 GB virtual disk. Recommended: 2–4 vCPU, 4 GB RAM, 25 GB disk.

```bash
# UEFI boot (recommended)
qemu-system-x86_64 \
  -enable-kvm -cpu host -smp 2 -m 4096 \
  -machine q35 \
  -drive if=pflash,format=raw,readonly=on,file=/usr/share/OVMF/OVMF_CODE_4M.fd \
  -drive if=pflash,format=raw,file=releases/OVMF_VARS_4M.fd \
  -drive file=releases/safeguard-disk.qcow2,if=virtio,format=qcow2 \
  -cdrom releases/SafeguardOS-0.1.iso \
  -boot order=d \
  -device virtio-vga \
  -display gtk
```

Before the first run, copy the writable firmware variables file once:

```bash
cp /usr/share/OVMF/OVMF_VARS_4M.fd releases/OVMF_VARS_4M.fd
qemu-img create -f qcow2 releases/safeguard-disk.qcow2 25G
```

For legacy BIOS instead of UEFI, remove both `-drive if=pflash` lines and use
`-vga std`; the hybrid ISO supports both. The paths to OVMF files differ between
distributions (`OVMF_CODE.fd`, `OVMF_CODE_4M.fd`, `ovmf/OVMF_CODE_4M.fd`); use
the file installed on your host.

The bundled helper automates the common cases:

```bash
bash build/scripts/run-vm.sh            # UEFI, persistence disk, ISO
bash build/scripts/run-vm.sh --bios     # legacy BIOS
```

## 2. Persistence (required for an account-based trial)

A live ISO runs from RAM. Without a persistence partition, accounts, policies and
usage reset at every boot. For a realistic trial, attach a second disk formatted
with the label `persistence`:

```bash
# run as root on a Linux host, with the guest shut down
truncate -s 8G releases/persistence.img
parted releases/persistence.img mklabel msdos
parted releases/persistence.img mkpart primary ext4 1MiB 100%
# attach with losetup -P, mkfs.ext4 -L persistence /dev/loopXp1,
# mount it, write "persistence.conf" containing:
#   / union
# then unmount and detach.

# boot with the extra disk
qemu-system-x86_64 ... \
  -drive file=releases/persistence.img,if=virtio,format=raw
```

The ISO kernel command line includes the `persistence` option, so a correctly
labelled partition is detected automatically. The bundled helper creates the
image safely (it refuses block devices):

```bash
sudo bash build/scripts/create-persistence-disk.sh build/work/persistence.img 8G
```

Persistence is a live-image workaround, not an installer; it is not encrypted in
0.1.

## 3. First boot

On a successful build and boot:

1. The machine shows the branded SafeguardOS boot screen, then the first-boot
   wizard. The wizard runs in a restricted setup session; the child never sees an
   administrator desktop.
2. **Welcome** — product explanation.
3. **Parent account** — display name, username, strong password.
4. **Child account** — display name, username, password. This creates a standard
   Linux account (no `sudo`, no admin groups).
5. **Preferences** — timezone (and language where supported by the image).
   Setup does not require internet access. The setup session is deliberately not
   an administrator session, so Wi-Fi that needs authorization can be configured
   from the parent session after finishing; use a wired connection only if the
   live image auto-connects one.
6. **Websites** — add the initial approved hostnames; choose whether each includes
   subdomains. Everything else is denied.
7. **Applications** — choose which catalog applications the child may use.
8. **Schedule** — optional allowed windows and daily limit.
9. **Finish** — review, create the configuration, and display a **one-time
   recovery code**. Write it down and keep it private; it is not shown again.
10. The wizard logs out to the LightDM greeter.

If setup is interrupted, booting again resumes the wizard while setup remains
incomplete. If the parent password is later forgotten, boot from the GRUB menu
with `safeguard.recovery=1` appended to the kernel command line. The temporary
recovery session accepts the one-time setup recovery code and resets the parent
password; it is removed and the setup account is re-locked after a successful
reset. Do not create accounts manually unless performing documented recovery.

## 4. Profiles and daily use

The greeter shows profile tiles: **Parent (administrator)** and each **child**.
Select a profile and enter its password.

- **Child** — branded desktop, approved apps, Safeguard Browser, request access,
  limited settings. Switching user is available; it locks the child session and
  returns to the greeter.
- **Parent** — normal administrative desktop plus the Parent Dashboard. The
  dashboard asks for the parent password again for sensitive actions.
- **Switch user** — returns to the greeter; no session is handed over unlocked.
  A child cannot elevate their own session.

Shut down from the desktop power menu, or:

```bash
systemctl poweroff
```

## 5. Verify the installation

- Confirm the approved homepage tile opens, and an unapproved address shows the
  blocked page.
- Ask the child account to open a new tab to an unapproved host; confirm it is
  blocked.
- Confirm the child cannot open a terminal, run `sudo`, install software or stop
  services.
- In Parent Mode, review Activity for the blocked hostname and approve or reject
  the request.
- Reboot with the persistence disk attached and confirm the accounts and rules
  survive.
- Run the opt-in self-test described in [TESTING.md](TESTING.md) only in a
  disposable VM.

## 6. Physical machine (after VM validation only)

1. Back up the machine and confirm you can reinstall its original OS.
2. Write the ISO to a USB drive (e.g. `dd if=SafeguardOS-0.1.iso of=/dev/sdX
   bs=4M status=progress oflag=sync`) after identifying the correct device.
3. Disable Secure Boot or prepare to enrol a MOK. **0.1 is unsigned**; Secure
   Boot will refuse it unless disabled or manually trusted. SafeguardOS does not
   currently provide signing keys.
4. Boot the USB and complete the setup wizard. Use a persistence USB/disk for
   account persistence until the 0.2 installer exists.
5. Test on a spare machine only. 0.1 does not install to internal storage and
   does not touch existing partitions.

## 7. Uninstall / removal

The live image does not install anything. Remove the USB/ISO and reboot the
machine's existing OS. In a VM, delete the virtual disk and firmware-vars copy.
