#!/bin/sh
# Apply a wallpaper to every XFCE desktop workspace and monitor.
# Runs as the logged-in user; never requires root.
set -eu

WALLPAPER="${1:-/usr/share/backgrounds/safeguard/safeguard-dark.svg}"

if [ ! -r "$WALLPAPER" ]; then
  echo "safeguard-wallpaper: cannot read $WALLPAPER" >&2
  exit 1
fi

if ! command -v xfconf-query >/dev/null 2>&1; then
  echo "safeguard-wallpaper: xfconf-query is unavailable" >&2
  exit 1
fi

PROPERTIES="$(xfconf-query -c xfce4-desktop -l 2>/dev/null | grep '/backdrop/.*/last-image$' || true)"
if [ -z "$PROPERTIES" ]; then
  # First login on a fresh profile: enumerate the default monitor property so
  # it exists, then set it.
  PROPERTIES="/backdrop/screen0/monitor0/workspace0/last-image"
fi

printf '%s\n' "$PROPERTIES" | while IFS= read -r property; do
  [ -n "$property" ] || continue
  xfconf-query -c xfce4-desktop -p "$property" -s "$WALLPAPER" || true
  image_style="${property%/last-image}/image-style"
  xfconf-query -c xfce4-desktop -p "$image_style" -s 5 -t int || true
done
