#!/usr/bin/env bash
# Boot SafeguardOS in QEMU (UEFI by default, BIOS with --bios).
set -Eeuo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"

ISO="${SG_ISO:-$ISO_PATH}"
MODE="uefi"
HEADLESS=0
MEMORY="${SG_VM_MEMORY:-4096}"
CPUS="${SG_VM_CPUS:-2}"
DISK=""
PERSISTENCE=""
EXTRA_ARGS=()

while [ $# -gt 0 ]; do
  case "$1" in
    --iso) ISO="${2:?}"; shift 2 ;;
    --bios) MODE="bios"; shift ;;
    --headless) HEADLESS=1; shift ;;
    --memory) MEMORY="${2:?}"; shift 2 ;;
    --cpus) CPUS="${2:?}"; shift 2 ;;
    --disk) DISK="${2:?}"; shift 2 ;;
    --persistence) PERSISTENCE="${2:?}"; shift 2 ;;
    --) shift; EXTRA_ARGS+=("$@"); break ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) die "Unknown argument: $1" ;;
  esac
done

require_cmd qemu-system-x86_64 "Install qemu-system-x86."
[ -f "$ISO" ] || die "ISO not found: $ISO (build it with build/scripts/build-iso.sh)"
if [ -n "$PERSISTENCE" ] && [ ! -f "$PERSISTENCE" ]; then
  die "Persistence disk not found: $PERSISTENCE (see build/scripts/create-persistence-disk.sh)"
fi
if [ -n "$DISK" ] && [ ! -f "$DISK" ]; then
  if command -v qemu-img >/dev/null 2>&1; then
    log "Creating 20 GiB virtual disk $DISK"
    qemu-img create -f qcow2 "$DISK" 20G >/dev/null
  else
    die "Virtual disk $DISK does not exist and qemu-img is unavailable."
  fi
fi

ACCEL="tcg"
if [ -r /dev/kvm ] && [ -w /dev/kvm ]; then
  ACCEL="kvm"
else
  warn "KVM is not available; using TCG. Boot will be slow but functional."
fi

ARGS=(
  -name "SafeguardOS"
  -machine "q35,accel=$ACCEL"
  -cpu max
  -smp "$CPUS"
  -m "$MEMORY"
  -cdrom "$ISO"
  -boot d
  -vga std
  -device virtio-net-pci,netdev=net0
  -netdev "user,id=net0"
  -rtc base=utc
)

if [ -n "$DISK" ]; then
  ARGS+=( -drive "file=$DISK,if=virtio,format=qcow2,discard=unmap" )
fi
if [ -n "$PERSISTENCE" ]; then
  ARGS+=( -drive "file=$PERSISTENCE,if=virtio,format=raw,cache=none" )
fi

if [ "$MODE" = "uefi" ]; then
  CODE=""
  VARS_SRC=""
  for candidate in \
    /usr/share/OVMF/OVMF_CODE_4M.fd \
    /usr/share/OVMF/OVMF_CODE.fd; do
    if [ -f "$candidate" ]; then
      CODE="$candidate"
      break
    fi
  done
  if [ -z "$CODE" ]; then
    if [ -f /usr/share/OVMF/OVMF.fd ]; then
      ARGS+=( -bios /usr/share/OVMF/OVMF.fd )
    elif [ -f /usr/share/ovmf/OVMF.fd ]; then
      ARGS+=( -bios /usr/share/ovmf/OVMF.fd )
    else
      die "UEFI firmware not found. Install 'ovmf' or run with --bios."
    fi
  else
    case "$CODE" in
      *_4M.fd) VARS_SRC="/usr/share/OVMF/OVMF_VARS_4M.fd" ;;
      *)       VARS_SRC="/usr/share/OVMF/OVMF_VARS.fd" ;;
    esac
    [ -f "$VARS_SRC" ] || die "UEFI variable template not found next to $CODE"
    mkdir -p "$WORK_DIR/uefi"
    VARS="$WORK_DIR/uefi/OVMF_VARS.fd"
    [ -f "$VARS" ] || cp "$VARS_SRC" "$VARS"
    ARGS+=(
      -drive "if=pflash,format=raw,readonly=on,file=$CODE"
      -drive "if=pflash,format=raw,file=$VARS"
    )
  fi
fi

mkdir -p "$WORK_DIR/screenshots"
if [ "$HEADLESS" -eq 1 ]; then
  SERIAL_LOG="$WORK_DIR/vm-serial.log"
  QMP_SOCKET="$WORK_DIR/qmp.sock"
  rm -f "$QMP_SOCKET"
  ARGS+=(
    -display none
    -serial "file:$SERIAL_LOG"
    -qmp "unix:$QMP_SOCKET,server=on,wait=off"
    -monitor none
  )
  log "Headless VM. Serial log: $SERIAL_LOG"
  log "QMP socket: $QMP_SOCKET"
  log "Screenshot: bash build/scripts/vm-screenshot.sh $QMP_SOCKET build/work/screenshots/boot.ppm"
else
  QMP_SOCKET="$WORK_DIR/qmp.sock"
  rm -f "$QMP_SOCKET"
  ARGS+=( -qmp "unix:$QMP_SOCKET,server=on,wait=off" )
  log "Interactive VM (Ctrl+Alt+G releases the mouse). QMP: $QMP_SOCKET"
fi

log "Booting: $ISO"
log "UEFI mode=$MODE accel=$ACCEL memory=${MEMORY}MiB cpus=$CPUS persistence=${PERSISTENCE:-none}"
if [ -n "${EXTRA_ARGS[*]:-}" ]; then
  ARGS+=( "${EXTRA_ARGS[@]}" )
fi
set -x
exec qemu-system-x86_64 "${ARGS[@]}"
