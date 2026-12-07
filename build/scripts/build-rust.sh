#!/usr/bin/env bash
# Build the privileged SafeguardOS Rust services into the staging tree.
set -Eeuo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"

export PATH="$HOME/.cargo/bin:$PATH"
require_cmd cargo "Install Rust with: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"

log "Building Rust services (release)"
cd "$ROOT_DIR"
CARGO_ARGS=(--release --workspace)
if [ -f Cargo.lock ]; then
  CARGO_ARGS+=(--locked)
fi
cargo build "${CARGO_ARGS[@]}"

TARGET_DIR="${CARGO_TARGET_DIR:-$ROOT_DIR/target}/release"
[ -d "$TARGET_DIR" ] || die "Cargo target directory not found: $TARGET_DIR"

install_bin() {
  local target="$1" source_name="$2" note="$3"
  local candidate
  for candidate in "$source_name" "safeguard-${source_name#sg-}"; do
    if [ -f "$TARGET_DIR/$candidate" ]; then
      install -D -m 0755 "$TARGET_DIR/$candidate" "$STAGE_DIR$target"
      if command -v strip >/dev/null 2>&1; then
        strip --strip-unneeded "$STAGE_DIR$target" 2>/dev/null || true
      fi
      info "$candidate -> $target"
      return 0
    fi
  done
  die "Missing release binary '$source_name' in $TARGET_DIR. Built files: $(ls "$TARGET_DIR" | tr '\n' ' '). $note"
}

install_bin "/usr/lib/safeguard/sg-policyd" "sg-policyd" "The policy daemon binary is required."
install_bin "/usr/lib/safeguard/sg-broker" "sg-broker" "The network broker binary is required."
install_bin "/usr/lib/safeguard/sg-session-gate" "sg-session-gate" "The PAM session gate binary is required."
install_bin "/usr/bin/sgctl" "sgctl" "The administrative CLI is required."

log "Rust services staged"
find "$STAGE_DIR/usr/lib/safeguard" "$STAGE_DIR/usr/bin" -maxdepth 1 -type f -printf '    %p (%s bytes)\n' 2>/dev/null || true
