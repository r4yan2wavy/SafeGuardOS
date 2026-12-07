#!/usr/bin/env bash
# Static checks for the built ISO. This does not boot the image.
set -Eeuo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"

ISO="${1:-$ISO_PATH}"
[ -f "$ISO" ] || die "ISO not found: $ISO"

SIZE_BYTES="$(stat -c %s "$ISO")"
log "ISO: $ISO ($(human_size "$ISO"), $SIZE_BYTES bytes)"
if [ "$SIZE_BYTES" -lt 200000000 ]; then
  die "ISO is smaller than 200 MB; this is not a complete SafeguardOS image."
fi

if command -v file >/dev/null 2>&1; then
  file "$ISO" || true
fi

SHA_FILE="$ISO.sha256"
if [ -f "$SHA_FILE" ]; then
  ( cd "$(dirname "$ISO")" && sha256sum -c "$(basename "$SHA_FILE")" )
else
  warn "No adjacent .sha256 file found; computing a digest now."
  sha256sum "$ISO"
fi

if command -v xorriso >/dev/null 2>&1; then
  log "El Torito boot catalogue"
  REPORT="$(xorriso -indev "$ISO" -report_el_torito plain 2>&1)" || die "xorriso could not read the ISO."
  printf '%s\n' "$REPORT"
  if printf '%s' "$REPORT" | grep -qi 'efi'; then
    info "UEFI boot image found"
  else
    warn "No UEFI boot image was reported; UEFI boot may not work."
  fi
  if printf '%s' "$REPORT" | grep -qiE 'isolinux|syslinux'; then
    info "BIOS (isolinux) boot image found"
  else
    warn "No BIOS boot image was reported; BIOS boot may not work."
  fi
else
  warn "xorriso not installed; skipping boot catalogue inspection."
fi

log "Checksum and boot catalogue inspection finished"
warn "This script cannot prove the ISO boots. Boot it with build/scripts/run-vm.sh."
warn "0.1 images are unsigned: Secure Boot must be disabled on physical hardware."
