#!/usr/bin/env bash
# Build every Electron application and stage it with one shared runtime.
set -Eeuo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"

require_cmd node "Install Node.js 22 or newer."
require_cmd npm "Install npm (ships with Node.js)."
require_cmd rsync "Install rsync."

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
NODE_MINOR="$(node -p 'Number(process.versions.node.split(".")[1])')"
if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 12 ]; }; then
  die "Node.js 22.12+ is required by Vite 7 (found $(node -v)). Debian 13 ships Node 20; install a current Node 22 LTS from nodejs.org or a version manager."
fi

log "Installing JavaScript dependencies (electron binary required for the image)"
cd "$ROOT_DIR"
unset ELECTRON_SKIP_BINARY_DOWNLOAD || true
if ! npm ci --no-audit --no-fund; then
  warn "npm ci failed (usually a package-lock.json that does not include the workspace apps)."
  warn "Falling back to 'npm install' so the image can still be built; commit the updated lockfile for reproducible builds."
  npm install --no-audit --no-fund
fi

log "Building all Electron apps"
npm run build

ELECTRON_RUNTIME="$(node -p 'require("electron")' 2>/dev/null || true)"
if [ -z "$ELECTRON_RUNTIME" ] || [ ! -x "$ELECTRON_RUNTIME" ]; then
  die "The Electron runtime was not installed (expected 'node -p require(\"electron\")' to point at an executable). Run 'npm ci' without ELECTRON_SKIP_BINARY_DOWNLOAD on a networked build host."
fi
ELECTRON_DIST="$(dirname "$ELECTRON_RUNTIME")"
[ -d "$ELECTRON_DIST" ] || die "Electron dist directory is missing: $ELECTRON_DIST"

rm -rf "$STAGE_DIR/opt/safeguard/electron"
install -d -m 0755 "$STAGE_DIR/opt/safeguard/electron"
rsync -aHAX --numeric-ids "$ELECTRON_DIST/" "$STAGE_DIR/opt/safeguard/electron/"

# app directory -> installed command. Keep in sync with docs/UI_GUIDE.md.
declare -A APP_COMMANDS=(
  [browser]=sg-browser
  [parent-dashboard]=sg-parent
  [launcher]=sg-launcher
  [settings]=sg-settings
  [setup-wizard]=sg-setup
)

install_app() {
  local app_dir="$1" command_name="$2"
  local source_dir="$ROOT_DIR/apps/$app_dir/release"
  local target_dir="$STAGE_DIR/opt/safeguard/apps/$app_dir"

  [ -f "$source_dir/main.cjs" ] || die "App '$app_dir' was not built (missing $source_dir/main.cjs). Run 'npm run build --workspace apps/$app_dir'."
  [ -f "$source_dir/preload.cjs" ] || die "App '$app_dir' has no preload.cjs."
  [ -d "$source_dir/renderer" ] || die "App '$app_dir' has no renderer build."

  install -d -m 0755 "$target_dir"
  rsync -a --delete "$source_dir/" "$target_dir/"

  install -d -m 0755 "$STAGE_DIR/usr/bin"
  cat > "$STAGE_DIR/usr/bin/$command_name" <<EOF
#!/bin/sh
# SafeguardOS launcher: one shared Electron runtime, no sandbox weakening.
exec /opt/safeguard/electron/electron /opt/safeguard/apps/$app_dir "\$@"
EOF
  chmod 0755 "$STAGE_DIR/usr/bin/$command_name"
  info "$app_dir -> /usr/bin/$command_name"
}

for app_dir in "${!APP_COMMANDS[@]}"; do
  install_app "$app_dir" "${APP_COMMANDS[$app_dir]}"
done

# setup-wizard may be named differently while the project is assembled; fail
# loudly rather than silently shipping an image without first-boot setup.
[ -x "$STAGE_DIR/usr/bin/sg-setup" ] || die "sg-setup launcher missing; apps/setup-wizard/release was not packaged."

log "Electron apps and runtime staged"
du -sh "$STAGE_DIR/opt/safeguard" 2>/dev/null || true
