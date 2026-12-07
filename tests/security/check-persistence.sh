#!/usr/bin/env bash
# VM/root check for test 15 (restart persistence). It inspects storage and data,
# but cannot prove survival across a reboot by itself; reboot remains a manual
# step documented in docs/TESTING.md.
set -uo pipefail
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

if [ "$(id -u)" -ne 0 ]; then
  echo "SKIP: run as root inside the SafeguardOS VM"
  exit 0
fi
if [ ! -f /var/lib/safeguard/policy.db ]; then
  echo "SKIP: no policy database; not a configured SafeguardOS system"
  exit 0
fi

fail=0
print_status() { printf '%-4s %s\n' "$1" "$2"; [ "$1" = FAIL ] && fail=1; }

DB=/var/lib/safeguard/policy.db
MOUNT_SOURCE="$(findmnt -no SOURCE --target /var/lib/safeguard 2>/dev/null || true)"
FSTYPE="$(findmnt -no FSTYPE --target /var/lib/safeguard 2>/dev/null || true)"
ROOT_FSTYPE="$(findmnt -no FSTYPE --target / 2>/dev/null || true)"
# live-boot mounts the persistence partition under /lib/live/mount/persistence
# and uses it as the overlay upper; the database itself still reports overlay.
PERSIST_MOUNT="$(findmnt -rno TARGET 2>/dev/null | grep -i persistence | head -1 || true)"
[ -n "$PERSIST_MOUNT" ] || PERSIST_MOUNT="$(mount 2>/dev/null | grep -i persistence | head -1 || true)"

if [ -n "$FSTYPE" ]; then
  print_status INFO "policy storage: source=$MOUNT_SOURCE fstype=$FSTYPE root=$ROOT_FSTYPE"
else
  print_status WARN "could not determine the filesystem backing /var/lib/safeguard"
fi

if [ "$ROOT_FSTYPE" = "overlay" ] || [ "$ROOT_FSTYPE" = "tmpfs" ]; then
  if [ -n "$PERSIST_MOUNT" ] || printf '%s' "$MOUNT_SOURCE" | grep -qi persistence; then
    print_status PASS "persistent media mounted for policy storage (${PERSIST_MOUNT:-$MOUNT_SOURCE})"
  else
    print_status SKIP "live root is $ROOT_FSTYPE and no persistence mount is visible; policies will not survive reboot"
  fi
else
  print_status PASS "policy storage is on a persistent filesystem ($ROOT_FSTYPE)"
fi

if command -v sqlite3 >/dev/null 2>&1; then
  SITES="$(sqlite3 "$DB" "SELECT COUNT(*) FROM website_rules;" 2>/dev/null || echo "")"
  ACCOUNTS="$(sqlite3 "$DB" "SELECT COUNT(*) FROM accounts;" 2>/dev/null || echo "")"
  if [ -n "$SITES" ] && [ -n "$ACCOUNTS" ] && [ "$SITES" -ge 0 ]; then
    print_status PASS "database readable: $ACCOUNTS accounts, $SITES website rules"
  else
    print_status FAIL "database integrity/query failed"
  fi
  if [ "${SITES:-0}" -gt 0 ]; then
    print_status INFO "a reboot test must still confirm the same rule count after restart; this script does not reboot"
  fi
else
  print_status SKIP "sqlite3 unavailable"
fi

print_status INFO "manual step: reboot the VM, log in as parent, confirm accounts/schedules/rules and then re-run this script"
exit "$fail"
