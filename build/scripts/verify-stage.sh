#!/usr/bin/env bash
# Verify the combined staging tree (system + Rust + Electron) before ISO build.
set -Eeuo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"

[ -d "$STAGE_DIR" ] || die "Staging tree missing: $STAGE_DIR (run build/scripts/stage.sh)"

required=(
  "etc/systemd/system/safeguard-policyd.service"
  "etc/systemd/system/safeguard-broker.service"
  "etc/systemd/system/safeguard-net.service"
  "usr/share/safeguard/catalog.json"
  "usr/share/xsessions/safeguard-child.desktop"
  "usr/share/xsessions/safeguard-parent.desktop"
  "usr/share/xsessions/safeguard-session.desktop"
  "usr/share/xsessions/safeguard-setup.desktop"
  "usr/bin/sg-child-session"
  "usr/bin/safeguard-session"
  "usr/bin/safeguard-setup-session"
  "usr/lib/safeguard/enter-recovery.sh"
  "etc/systemd/system/safeguard-recovery-mode.service"
  "etc/systemd/system/safeguard-selftest.service"
  "etc/safeguard/child-users"
  "usr/lib/safeguard/sg-policyd"
  "usr/lib/safeguard/sg-broker"
  "usr/lib/safeguard/sg-session-gate"
  "usr/bin/sgctl"
  "usr/bin/sg-browser"
  "usr/bin/sg-parent"
  "usr/bin/sg-launcher"
  "usr/bin/sg-settings"
  "usr/bin/sg-setup"
  "opt/safeguard/electron/electron"
)
missing=()
for path in "${required[@]}"; do
  [ -e "$STAGE_DIR/$path" ] || missing+=("$path")
done
if [ "${#missing[@]}" -gt 0 ]; then
  printf 'Missing staging paths:\n' >&2
  printf '  /%s\n' "${missing[@]}" >&2
  die "Staging is incomplete. Expected order: stage.sh, build-rust.sh, build-apps.sh."
fi

for app in browser parent-dashboard launcher settings setup-wizard; do
  [ -f "$STAGE_DIR/opt/safeguard/apps/$app/main.cjs" ] || die "App $app is not packaged in staging"
  [ -f "$STAGE_DIR/opt/safeguard/apps/$app/preload.cjs" ] || die "App $app has no preload in staging"
  [ -f "$STAGE_DIR/opt/safeguard/apps/$app/renderer/index.html" ] || die "App $app has no renderer in staging"
done

for binary in \
  "$STAGE_DIR/usr/lib/safeguard/sg-policyd" \
  "$STAGE_DIR/usr/lib/safeguard/sg-broker" \
  "$STAGE_DIR/usr/lib/safeguard/sg-session-gate" \
  "$STAGE_DIR/usr/bin/sgctl" \
  "$STAGE_DIR/opt/safeguard/electron/electron"; do
  [ -x "$binary" ] || die "Not executable: $binary"
done

for wrapper in sg-browser sg-parent sg-launcher sg-settings sg-setup safeguard-session safeguard-setup-session; do
  [ -x "$STAGE_DIR/usr/bin/$wrapper" ] || die "Launcher/session wrapper not executable: /usr/bin/$wrapper"
done

# The chroot hook sets setuid root on chrome-sandbox. A non-root staging pass
# cannot, so require the file and let the hook fix its mode; warn here.
if [ ! -f "$STAGE_DIR/opt/safeguard/electron/chrome-sandbox" ]; then
  warn "Electron chrome-sandbox is missing; the browser will not start with its sandbox."
fi

if command -v jq >/dev/null 2>&1; then
  jq -e . "$STAGE_DIR/usr/share/safeguard/catalog.json" >/dev/null || die "Application catalog is not valid JSON"
fi

for f in "$STAGE_DIR/etc/sudoers.d/10-safeguard" "$STAGE_DIR/usr/share/polkit-1/rules.d/10-safeguard.rules" "$STAGE_DIR/etc/pam.d/lightdm" "$STAGE_DIR/etc/pam.d/common-auth" "$STAGE_DIR/etc/security/faillock.conf"; do
  [ -e "$f" ] || die "Security-critical file missing from staging: $f"
done

log "Staging verified ($(human_size "$STAGE_DIR"))"
du -sh "$STAGE_DIR/opt/safeguard" "$STAGE_DIR/usr/lib/safeguard" 2>/dev/null || true
