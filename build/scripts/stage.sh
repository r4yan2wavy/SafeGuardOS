#!/usr/bin/env bash
# Assemble the image root filesystem under build/work/stage.
set -Eeuo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"

require_cmd rsync "Install rsync."

[ -d "$ROOT_DIR/system/rootfs" ] || die "system/rootfs/ is missing. The system-integration component must provide the installed filesystem tree."
[ -d "$ROOT_DIR/branding/install" ] || die "branding/install/ is missing. The branding component must provide installable assets under branding/install/usr/..."

log "Staging system root filesystem"
rm -rf "$STAGE_DIR"
install -d -m 0755 "$STAGE_DIR"
rsync -aHAX --numeric-ids "$ROOT_DIR/system/rootfs/" "$STAGE_DIR/"

log "Staging branding assets"
rsync -aHAX --numeric-ids "$ROOT_DIR/branding/install/" "$STAGE_DIR/"

# Desktop entries reference friendly icon names; the branding set ships the
# dashboard/launcher art under slightly different names in some revisions.
# Provide deterministic aliases rather than leaving broken image icons.
ICON_DIR="$STAGE_DIR/usr/share/icons/hicolor/scalable/apps"
if [ -f "$ICON_DIR/safeguard-dashboard.svg" ] && [ ! -e "$ICON_DIR/safeguard-parent.svg" ]; then
  ln -sf safeguard-dashboard.svg "$ICON_DIR/safeguard-parent.svg"
fi
if [ -f "$ICON_DIR/safeguard-launcher.svg" ] && [ ! -e "$ICON_DIR/safeguard-child.svg" ]; then
  ln -sf safeguard-launcher.svg "$ICON_DIR/safeguard-child.svg"
fi
if [ -f "$ICON_DIR/safeguard-dashboard.svg" ] && [ ! -e "$ICON_DIR/safeguard.svg" ]; then
  ln -sf safeguard-dashboard.svg "$ICON_DIR/safeguard.svg"
fi

log "Staging offline documentation"
install -d -m 0755 "$STAGE_DIR/usr/share/doc/safeguardos"
for doc in README.md LICENSE; do
  if [ -f "$ROOT_DIR/$doc" ]; then
    install -m 0644 "$ROOT_DIR/$doc" "$STAGE_DIR/usr/share/doc/safeguardos/$doc"
  fi
done
if [ -d "$ROOT_DIR/docs" ]; then
  rsync -a --include='*/' --include='*.md' --exclude='*' "$ROOT_DIR/docs/" "$STAGE_DIR/usr/share/doc/safeguardos/docs/"
fi

log "Staging the in-image test harness"
install -d -m 0755 "$STAGE_DIR/usr/lib/safeguard/tests"
for harness in "$ROOT_DIR"/tests/system/selftest.sh "$ROOT_DIR"/tests/security/check-*.sh; do
  [ -f "$harness" ] || continue
  install -m 0755 "$harness" "$STAGE_DIR/usr/lib/safeguard/tests/$(basename "$harness")"
done
if [ -f "$ROOT_DIR/tests/system/README.md" ]; then
  install -m 0644 "$ROOT_DIR/tests/system/README.md" "$STAGE_DIR/usr/lib/safeguard/tests/README.md"
fi
# Compatibility path used by the optional safeguard-selftest.service unit.
if [ -f "$ROOT_DIR/tests/system/selftest.sh" ]; then
  install -m 0755 "$ROOT_DIR/tests/system/selftest.sh" "$STAGE_DIR/usr/lib/safeguard/selftest.sh"
fi

log "Creating runtime directories and files"
install -d -m 0700 "$STAGE_DIR/var/lib/safeguard"
install -d -m 0755 "$STAGE_DIR/run/safeguard"
install -d -m 0755 "$STAGE_DIR/etc/safeguard"
if [ ! -e "$STAGE_DIR/etc/safeguard/child-users" ]; then
  install -m 0644 /dev/null "$STAGE_DIR/etc/safeguard/child-users"
else
  chmod 0644 "$STAGE_DIR/etc/safeguard/child-users"
fi

# The system tree is complete at this point. Rust and Electron artefacts are
# added afterwards by build-rust.sh/build-apps.sh; verify-stage.sh checks the
# combined tree before an ISO is built.
required_system_paths=(
  "etc/systemd/system/safeguard-policyd.service"
  "etc/systemd/system/safeguard-broker.service"
  "etc/systemd/system/safeguard-net.service"
  "usr/share/safeguard/catalog.json"
  "usr/share/xsessions/safeguard-child.desktop"
  "usr/share/xsessions/safeguard-parent.desktop"
  "usr/share/xsessions/safeguard-session.desktop"
  "usr/bin/sg-child-session"
  "usr/bin/safeguard-session"
  "usr/lib/safeguard/enter-recovery.sh"
  "etc/systemd/system/safeguard-recovery-mode.service"
  "etc/safeguard/child-users"
)
for path in "${required_system_paths[@]}"; do
  if [ ! -e "$STAGE_DIR/$path" ]; then
    die "Staging is incomplete: missing /$path. system/rootfs must provide the session/service files."
  fi
done

# Security-critical files are warnings here rather than hard failures so a
# partially integrated tree can still be inspected; the release checklist in
# build/README.md requires all of them present before publishing an ISO.
for path in \
  "usr/share/xsessions/safeguard-setup.desktop" \
  "etc/pam.d/lightdm" \
  "etc/pam.d/common-auth" \
  "etc/security/faillock.conf" \
  "etc/sudoers.d/10-safeguard" \
  "usr/share/polkit-1/rules.d/10-safeguard.rules" \
  "etc/lightdm/lightdm.conf.d/50-safeguard-autologin.conf" \
  "etc/apparmor.d/safeguard-child-session"; do
  [ -e "$STAGE_DIR/$path" ] || warn "expected security file /$path is missing from system/rootfs"
done

mkdir -p "$RELEASES_DIR"
log "System staging complete ($(human_size "$STAGE_DIR") so far)"
info "Next: build-rust.sh, build-apps.sh, then verify-stage.sh (or run build-iso.sh, which does all three)."
