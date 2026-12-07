#!/bin/sh
# Autostart helper for the one-time setup session. It is installed in
# /etc/xdg/autostart for every XFCE session, so it must do nothing for parent
# and child accounts.
set -eu

[ "$(id -un 2>/dev/null || true)" = "safeguard-setup" ] || exit 0

# Do not spawn multiple copies if the session manager restarts us.
if command -v pgrep >/dev/null 2>&1 && pgrep -x sg-setup >/dev/null 2>&1; then
  exit 0
fi

exec /usr/bin/sg-setup
