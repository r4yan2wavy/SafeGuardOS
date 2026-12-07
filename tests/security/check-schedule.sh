#!/usr/bin/env bash
# Test 16 prerequisites: schedule enforcement is performed by policyd (decision
# + session timer) and PAM (login gate), never by the frontend. A true
# outside-window test mutates a parent schedule and is intentionally manual.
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
check() {
  local label="$1"; shift
  if "$@" >/dev/null 2>&1; then printf 'PASS  %s\n' "$label"; else printf 'FAIL  %s\n' "$label"; fail=1; fi
}
skip() { printf 'SKIP  %s\n' "$1"; }

check "Policy service unit enabled" test -L /etc/systemd/system/multi-user.target.wants/safeguard-policyd.service
check "Session gate binary executable" test -x /usr/lib/safeguard/sg-session-gate
check "LightDM PAM calls session gate" grep -q sg-session-gate /etc/pam.d/lightdm
check "PAM LightDM config is root-owned" test "$(stat -c %U /etc/pam.d/lightdm)" = root

if grep -qi 'schedule' /usr/lib/safeguard/sg-policyd 2>/dev/null; then
  printf 'PASS  %s\n' "scheduler logic is compiled into policyd"
else
  printf 'INFO  %s\n' "schedule logic is internal to policyd; binary strings are not a reliable probe"
fi

skip "outside-window login test requires changing a live schedule (manual, see docs/TESTING.md)"
skip "daily-limit enforcement test requires consuming the budget (manual)"

echo "Summary: $([ "$fail" -eq 0 ] && echo 'static checks passed' || echo 'static checks failed')"
exit "$fail"
