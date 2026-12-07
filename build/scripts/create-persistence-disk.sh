#!/usr/bin/env bash
# Create a raw disk image with an ext4 partition labelled 'persistence'
# containing live-boot's persistence.conf. Requires root (loop devices).
set -Eeuo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"

IMAGE="${1:-$WORK_DIR/persistence.img}"
SIZE="${2:-8G}"
FORCE=0
if [ "${1:-}" = "--force" ]; then
  FORCE=1
  IMAGE="${2:?Usage: create-persistence-disk.sh [--force] IMAGE [SIZE]}"
  SIZE="${3:-8G}"
elif [ "${2:-}" = "--force" ]; then
  FORCE=1
  SIZE="${3:-8G}"
fi

require_root
require_cmd losetup "Install util-linux."
require_cmd parted "Install parted."
require_cmd mkfs.ext4 "Install e2fsprogs."
require_cmd mount "Install util-linux."

case "$IMAGE" in
  /dev/*) die "Refusing to operate on a block device. Pass a file path for the disk image." ;;
esac
case "$IMAGE" in
  *.img|*.raw) : ;;
  *) warn "Target does not end in .img/.raw; creating a raw image anyway: $IMAGE" ;;
esac
[ ! -d "$IMAGE" ] || die "Target is a directory: $IMAGE"

if [ -e "$IMAGE" ] && [ "$FORCE" -ne 1 ]; then
  die "$IMAGE already exists. Re-run with --force to replace it (this destroys the image and its saved policy data)."
fi

mkdir -p "$(dirname "$IMAGE")"
LOOP=""
MOUNT_DIR=""

cleanup() {
  set +e
  if [ -n "$MOUNT_DIR" ] && mountpoint -q "$MOUNT_DIR"; then
    umount "$MOUNT_DIR"
  fi
  if [ -n "$MOUNT_DIR" ]; then
    rmdir "$MOUNT_DIR" 2>/dev/null || true
  fi
  if [ -n "$LOOP" ]; then
    losetup -d "$LOOP" 2>/dev/null || true
  fi
}
trap cleanup EXIT

log "Creating $SIZE raw image: $IMAGE"
rm -f "$IMAGE"
truncate -s "$SIZE" "$IMAGE"

log "Partitioning (MBR, one ext4 partition)"
parted -s "$IMAGE" mklabel msdos
parted -s "$IMAGE" mkpart primary ext4 1MiB 100%
parted -s "$IMAGE" set 1 boot on

log "Attaching loop device"
LOOP="$(losetup --find --show --partscan "$IMAGE")"
udevadm settle 2>/dev/null || sleep 1
PART="${LOOP}p1"
[ -b "$PART" ] || PART="${LOOP}1"
[ -b "$PART" ] || die "Could not find loop partition for $LOOP"

log "Formatting $PART with label 'persistence'"
mkfs.ext4 -q -F -L persistence "$PART"

MOUNT_DIR="$(mktemp -d)"
mount "$PART" "$MOUNT_DIR"
printf '/ union\n' > "$MOUNT_DIR/persistence.conf"
chmod 0644 "$MOUNT_DIR/persistence.conf"
sync

# Hand the image back to the invoking user so qemu does not need root.
if [ -n "${SUDO_UID:-}" ] && [ -n "${SUDO_GID:-}" ]; then
  chown "$SUDO_UID:$SUDO_GID" "$IMAGE" || true
fi

log "Persistence disk ready: $IMAGE"
info "Attach it to the VM with: bash build/scripts/run-vm.sh --persistence $IMAGE"
info "Without this disk, the live session and first-boot setup are lost on shutdown."
