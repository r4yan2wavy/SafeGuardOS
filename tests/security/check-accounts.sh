#!/usr/bin/env bash
# VM/root check: account separation and parent authentication prerequisites.
# Tests 10-12 (OS level) and the privilege half of 18.
set -uo pipefail
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

fail=0
skip=0
pass=0

ok()   { pass=$((pass+1)); printf 'PASS  %s\n' "$*"; }
bad()  { fail=$((fail+1)); printf 'FAIL  %s\n' "$*"; }
skipped() { skip=$((skip+1)); printf 'SKIP  %s\n' "$*"; }

[ "$(id -u)" -eq 0 ] || { echo "run as root inside SafeguardOS" >&2; exit 2; }

if [ ! -d /run/safeguard ] || [ ! -f /var/lib/safeguard/policy.db ]; then
  skipped "not a booted SafeguardOS system (missing /run/safeguard and policy.db)"
  exit 0
fi

command -v sqlite3 >/dev/null 2>&1 || { skipped "sqlite3 unavailable"; exit 0; }

DB=/var/lib/safeguard/policy.db
CHILDREN="$(sqlite3 "$DB" "SELECT username FROM accounts WHERE role='child';" 2>/dev/null || true)"
PARENTS="$(sqlite3 "$DB" "SELECT username FROM accounts WHERE role='parent';" 2>/dev/null || true)"

if [ -z "$CHILDREN" ]; then
  skipped "no child accounts configured"
else
  for child in $CHILDREN; do
    getent passwd "$child" >/dev/null 2>&1 || { bad "child account $child does not exist in Linux"; continue; }
    groups="$(id -nG "$child" 2>/dev/null || true)"
    if printf '%s\n' $groups | grep -qx sudo; then bad "$child is in the sudo group"; else ok "$child is not in sudo"; fi
    if printf '%s\n' $groups | grep -qx safeguard-admin; then bad "$child is in safeguard-admin"; else ok "$child is not in safeguard-admin"; fi
    if runuser -u "$child" -- sudo -n true >/dev/null 2>&1; then bad "$child can sudo without a password"; else ok "$child cannot sudo without a password"; fi
    if runuser -u "$child" -- test -r "$DB" 2>/dev/null; then bad "$child can read the policy database"; else ok "$child cannot read the policy database"; fi
  done
fi

if [ -z "$PARENTS" ]; then
  bad "no parent account configured"
else
  for parent in $PARENTS; do
    getent passwd "$parent" >/dev/null 2>&1 || { bad "parent account $parent does not exist"; continue; }
    groups="$(id -nG "$parent" 2>/dev/null || true)"
    if printf '%s\n' $groups | grep -qx safeguard-admin; then ok "$parent is in safeguard-admin"; else bad "$parent is not in safeguard-admin"; fi
    if printf '%s\n' $groups | grep -qx sudo; then ok "$parent is in sudo"; else bad "$parent is not in sudo"; fi
  done
fi

SUDOERS_FILE=""
for candidate in /etc/sudoers.d/10-safeguard /etc/sudoers.d/safeguard; do
  [ -f "$candidate" ] && { SUDOERS_FILE="$candidate"; break; }
done
if [ -n "$SUDOERS_FILE" ]; then
  mode="$(stat -c %a "$SUDOERS_FILE")"
  owner="$(stat -c %U "$SUDOERS_FILE")"
  if [ "$mode" = "440" ] && [ "$owner" = "root" ]; then ok "$SUDOERS_FILE mode 0440 root"; else bad "$SUDOERS_FILE mode=$mode owner=$owner"; fi
else
  bad "/etc/sudoers.d/10-safeguard is missing"
fi

if [ -f /etc/pam.d/lightdm ] && grep -q 'sg-session-gate' /etc/pam.d/lightdm; then
  ok "LightDM PAM invokes the SafeguardOS session gate"
else
  bad "LightDM PAM does not invoke sg-session-gate"
fi

if [ -x /usr/lib/safeguard/sg-session-gate ]; then ok "session gate binary present"; else bad "session gate binary missing"; fi

echo "Summary: $pass passed, $fail failed, $skip skipped"
[ "$fail" -eq 0 ]
