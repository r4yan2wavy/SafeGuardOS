#!/usr/bin/env bash
# Build SafeguardOS-0.1.iso. Requires root, live-build and network access.
set -Eeuo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"

SKIP_ARTIFACTS=0
for arg in "$@"; do
  case "$arg" in
    --skip-artifacts) SKIP_ARTIFACTS=1 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) die "Unknown argument: $arg" ;;
  esac
done

require_root
require_cmd lb "Install live-build (apt install live-build)."
require_cmd rsync "Install rsync."
require_cmd xorriso "Install xorriso."
require_cmd debootstrap "Install debootstrap."
require_cmd mksquashfs "Install squashfs-tools."

AVAIL_MB="$(df -Pm "$ROOT_DIR" | awk 'NR==2 {print $4}')"
if [ -n "$AVAIL_MB" ] && [ "$AVAIL_MB" -lt 12000 ]; then
  die "Only ${AVAIL_MB} MiB free on the build filesystem; a live-build needs roughly 25 GB (12 GB absolute minimum). Free space or move build/work and Cargo/npm caches to a larger volume."
fi
if [ -n "$AVAIL_MB" ] && [ "$AVAIL_MB" -lt 25000 ]; then
  warn "${AVAIL_MB} MiB free; 25 GB is recommended for a comfortable full-desktop build."
fi

run_builder() {
  if [ -n "${SUDO_USER:-}" ] && [ "${SUDO_USER}" != "root" ]; then
    local user_home
    user_home="$(getent passwd "$SUDO_USER" | cut -d: -f6)"
    [ -n "$user_home" ] || die "Cannot resolve home directory for $SUDO_USER"
    sudo -u "$SUDO_USER" env \
      HOME="$user_home" \
      PATH="$user_home/.cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \
      "$@"
  else
    "$@"
  fi
}

if [ "$SKIP_ARTIFACTS" -eq 0 ]; then
  # Rustup and npm live in the invoking user's home; never build artefacts as
  # root just because the ISO step itself requires root. Order matters: the
  # system staging pass clears the tree, so artefacts are added afterwards.
  # Remove any prior root-owned staging tree first so the build user can write.
  rm -rf "$STAGE_DIR"
  log "Assembling system staging tree"
  run_builder bash "$SCRIPT_DIR/stage.sh"
  log "Building Rust services"
  run_builder bash "$SCRIPT_DIR/build-rust.sh"
  log "Building Electron applications"
  run_builder bash "$SCRIPT_DIR/build-apps.sh"
else
  log "Skipping artefact builds; using the existing staging tree"
fi

log "Verifying the combined staging tree"
run_builder bash "$SCRIPT_DIR/verify-stage.sh"

LIVE_DIR="$WORK_DIR/live"
log "Preparing live-build workspace: $LIVE_DIR"
rm -rf "$LIVE_DIR"
mkdir -p "$LIVE_DIR/auto"

install -m 0755 "$BUILD_DIR/live-build/auto/config" "$LIVE_DIR/auto/config"

log "Running lb config"
( cd "$LIVE_DIR" && ./auto/config )

# Optional extra live-build configuration supplied by the repository.
if [ -d "$BUILD_DIR/live-build/config/package-lists" ]; then
  mkdir -p "$LIVE_DIR/config/package-lists"
  cp -a "$BUILD_DIR/live-build/config/package-lists/." "$LIVE_DIR/config/package-lists/"
fi
if [ -d "$BUILD_DIR/live-build/config/hooks" ]; then
  mkdir -p "$LIVE_DIR/config/hooks"
  cp -a "$BUILD_DIR/live-build/config/hooks/." "$LIVE_DIR/config/hooks/"
  find "$LIVE_DIR/config/hooks" -type f -name '*.chroot' -exec chmod 0755 {} +
fi
if [ -d "$BUILD_DIR/live-build/config/bootloaders" ]; then
  mkdir -p "$LIVE_DIR/config/bootloaders"
  cp -a "$BUILD_DIR/live-build/config/bootloaders/." "$LIVE_DIR/config/bootloaders/"
fi
if [ -d "$BUILD_DIR/live-build/config/includes.chroot" ]; then
  mkdir -p "$LIVE_DIR/config/includes.chroot"
  rsync -aHAX "$BUILD_DIR/live-build/config/includes.chroot/" "$LIVE_DIR/config/includes.chroot/"
fi

log "Copying staged root filesystem into the image"
mkdir -p "$LIVE_DIR/config/includes.chroot"
rsync -aHAX --numeric-ids "$STAGE_DIR/" "$LIVE_DIR/config/includes.chroot/"
chown -R root:root "$LIVE_DIR/config/includes.chroot"

LOG_FILE="$WORK_DIR/iso-build.log"
log "Running lb build (log: $LOG_FILE). This typically takes 15-45 minutes."
set +e
( cd "$LIVE_DIR" && lb build ) 2>&1 | tee "$LOG_FILE"
BUILD_STATUS=${PIPESTATUS[0]}
set -e
[ "$BUILD_STATUS" -eq 0 ] || die "lb build failed (exit $BUILD_STATUS). Inspect $LOG_FILE."

shopt -s nullglob
candidates=( "$LIVE_DIR"/*.iso "$LIVE_DIR"/binary.hybrid.iso )
shopt -u nullglob
if [ "${#candidates[@]}" -eq 0 ]; then
  die "lb build finished but no ISO was found in $LIVE_DIR."
fi
SOURCE_ISO="${candidates[0]}"
for candidate in "${candidates[@]}"; do
  if [ "$candidate" -nt "$SOURCE_ISO" ]; then
    SOURCE_ISO="$candidate"
  fi
done

if [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != "root" ] && [ -n "${SUDO_UID:-}" ] && [ -n "${SUDO_GID:-}" ]; then
  # Keep the output directory writable by the invoking user so cleanup and
  # recovery do not require root after a successful or failed sudo build.
  install -d -o "$SUDO_UID" -g "$SUDO_GID" -m 0755 "$RELEASES_DIR"
else
  mkdir -p "$RELEASES_DIR"
fi
install -m 0644 "$SOURCE_ISO" "$ISO_PATH"
( cd "$RELEASES_DIR" && sha256sum "$(basename "$ISO_PATH")" > "$(basename "$ISO_PATH").sha256" )
if [ -n "${SUDO_UID:-}" ] && [ -n "${SUDO_GID:-}" ]; then
  chown "$SUDO_UID:$SUDO_GID" "$ISO_PATH" "$ISO_PATH.sha256" || true
fi

log "ISO created: $ISO_PATH ($(human_size "$ISO_PATH"))"
info "SHA-256: $(cut -d' ' -f1 "$ISO_PATH.sha256")"
warn "This script does not boot-test the image. Run: bash build/scripts/verify-iso.sh && bash build/scripts/run-vm.sh"
warn "The image is unsigned; Secure Boot must be disabled for 0.1 (documented limitation)."
