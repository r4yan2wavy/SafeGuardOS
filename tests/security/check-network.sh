#!/usr/bin/env bash
# VM/root wrapper for the network-enforcement checks (tests 10, 11, 17 and the
# non-destructive part of 13). Delegates to the in-VM self-test so there is one
# source of truth, then interprets its JSON report.
set -uo pipefail
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

SELFTEST=""
for candidate in /usr/lib/safeguard/tests/selftest.sh "$(dirname "${BASH_SOURCE[0]}")/../system/selftest.sh"; do
  [ -f "$candidate" ] && { SELFTEST="$candidate"; break; }
done
if [ -z "$SELFTEST" ]; then
  echo "SKIP: selftest.sh not found"
  exit 0
fi

if [ "$(id -u)" -ne 0 ]; then
  echo "SKIP: run as root inside the SafeguardOS VM"
  exit 0
fi

ARGS=()
[ "${1:-}" = "--destructive" ] && ARGS+=(--destructive)

bash "$SELFTEST" "${ARGS[@]}"
STATUS=$?

REPORT="/run/safeguard/selftest.json"
[ -f "$REPORT" ] || REPORT="/tmp/safeguard-selftest.json"
if [ -f "$REPORT" ] && command -v python3 >/dev/null 2>&1; then
  python3 - "$REPORT" <<'PY'
import json, sys
doc = json.load(open(sys.argv[1]))
print("Network-relevant checks:")
for check in doc.get("checks", []):
    if check["id"] in {"nft", "broker-port", "direct-egress", "proxy-deny", "fail-closed", "deny"}:
        print(f"  {check['status']:4} {check['id']}: {check['detail']}")
PY
fi
exit "$STATUS"
