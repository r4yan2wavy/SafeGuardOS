#!/usr/bin/env bash
# SafeguardOS build library. Source, don't execute.
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BUILD_DIR="$ROOT_DIR/build"
WORK_DIR="$BUILD_DIR/work"
STAGE_DIR="$WORK_DIR/stage"
RELEASES_DIR="$ROOT_DIR/releases"
ISO_PATH="$RELEASES_DIR/SafeguardOS-0.1.iso"

log()  { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
info() { printf '    %s\n' "$*"; }
warn() { printf '\033[1;33mwarning:\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Required command '$1' is missing. $2"
}

require_root() {
  [ "$(id -u)" -eq 0 ] || die "This step needs root (run it with sudo)."
}

ensure_dir() {
  mkdir -p "$1"
}

human_size() {
  du -sh "$1" 2>/dev/null | cut -f1 || true
}
