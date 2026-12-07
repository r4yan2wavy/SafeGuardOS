#!/usr/bin/env bash
# SafeguardOS in-VM self-test.
#
# Runs as root inside a booted SafeguardOS system (or a SafeguardOS VM under
# test). It verifies real OS-level enforcement, not just UI behaviour:
#   - the policy service answers and denies by default
#   - the policy database is root-only
#   - the child account has no admin rights
#   - nftables and the per-child proxy port exist
#   - a child process cannot read the database or reach the internet directly
#   - the broker denies an unapproved CONNECT
#   - optionally (--destructive) protected traffic fails closed when policyd stops
#
# Writes /run/safeguard/selftest.json, prints a human summary and echoes to
# /dev/ttyS0 when available. Exit status 1 if any check FAILs (SKIP is not a
# failure). This script never fabricates a pass when prerequisites are absent.
set -uo pipefail
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

DESTRUCTIVE=0
SERIAL="/dev/ttyS0"
for arg in "$@"; do
  case "$arg" in
    --destructive) DESTRUCTIVE=1 ;;
    --no-serial) SERIAL="" ;;
    -h|--help) sed -n '2,18p' "$0"; exit 0 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

if [ "$(id -u)" -ne 0 ]; then
  echo "selftest must run as root" >&2
  exit 2
fi

SOCKET_DIR="${SAFEGUARD_SOCKET_DIR:-/run/safeguard}"
INTERNAL_SOCK="$SOCKET_DIR/internal.sock"
DB="/var/lib/safeguard/policy.db"
NET_STATE="$SOCKET_DIR/net.json"
CHILD_USERS="/etc/safeguard/child-users"
RESULT_FILE="$(mktemp /tmp/safeguard-selftest.XXXXXX)"
MANUAL_BROKER_PID=""
NET_STATE_COPY=""
OUT_FILE="$SOCKET_DIR/selftest.json"
[ -d "$SOCKET_DIR" ] && [ -w "$SOCKET_DIR" ] || OUT_FILE="/tmp/safeguard-selftest.json"

cleanup() {
  if [ -n "$MANUAL_BROKER_PID" ]; then
    kill "$MANUAL_BROKER_PID" >/dev/null 2>&1 || true
    wait "$MANUAL_BROKER_PID" 2>/dev/null || true
  fi
  if [ "$DESTRUCTIVE" -eq 1 ] && command -v systemctl >/dev/null 2>&1; then
    systemctl start safeguard-policyd.service safeguard-broker.service >/dev/null 2>&1 || true
  fi
  rm -f "$RESULT_FILE"
  if [ -n "$NET_STATE_COPY" ]; then rm -f "$NET_STATE_COPY"; fi
}
trap cleanup EXIT

pass_count=0
fail_count=0
skip_count=0

sanitize() { printf '%s' "$1" | tr '\n\t\r' '   ' | cut -c1-500; }

add_result() {
  local id="$1" name="$2" status="$3" detail="$4"
  printf '%s\t%s\t%s\t%s\n' "$id" "$name" "$status" "$(sanitize "$detail")" >> "$RESULT_FILE"
  case "$status" in
    PASS) pass_count=$((pass_count + 1)) ;;
    FAIL) fail_count=$((fail_count + 1)) ;;
    SKIP) skip_count=$((skip_count + 1)) ;;
  esac
  printf '%-4s %-34s %s\n' "$status" "$name" "$(sanitize "$detail")"
}

call_raw() {
  SG_SOCK="$1" SG_METHOD="$2" SG_PARAMS="$3" python3 - <<'PY'
import json, os, socket, sys
try:
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    sock.settimeout(3.0)
    sock.connect(os.environ["SG_SOCK"])
    request = {
        "id": "selftest-1",
        "method": os.environ["SG_METHOD"],
        "params": json.loads(os.environ["SG_PARAMS"] or "{}"),
    }
    sock.sendall((json.dumps(request) + "\n").encode("utf-8"))
    data = b""
    while b"\n" not in data:
        chunk = sock.recv(65536)
        if not chunk:
            break
        data += chunk
    sock.close()
    if not data:
        print(json.dumps({"ok": False, "error": {"code": "empty", "message": "empty response"}}))
    else:
        print(data.split(b"\n", 1)[0].decode("utf-8", "replace"))
except Exception as exc:  # noqa: BLE001 - reported as a structured failure
    print(json.dumps({"ok": False, "error": {"code": "client_error", "message": str(exc)}}))
PY
}

decision_field() {
  python3 -c '
import json, sys
try:
    data = json.load(sys.stdin)
except Exception:
    print("error|bad-json")
    raise SystemExit
if not data.get("ok"):
    err = data.get("error", {})
    print("error|" + str(err.get("code", "unknown")))
    raise SystemExit
result = data.get("result", {})
print(("allow" if result.get("allowed") else "deny") + "|" + str(result.get("reason", "")))
'
}

echo "SafeguardOS self-test $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "--------------------------------------------------------------------------"

if [ ! -S "$INTERNAL_SOCK" ]; then
  add_result "service" "policy service reachable" "SKIP" \
    "$INTERNAL_SOCK is absent; this does not look like a booted SafeguardOS system (or policyd is down)"
  add_result "all" "remaining checks" "SKIP" "no policy service; refusing to infer any result"
else
  if ! command -v python3 >/dev/null 2>&1; then
    add_result "python" "python3 present" "FAIL" "python3-minimal must be installed for self-test"
  fi
fi

# Discover the first child account from the database, then the simple
# child-users file as a fallback.
CHILD_ID=""
CHILD_USER=""
CHILD_UID=""
if command -v sqlite3 >/dev/null 2>&1 && [ -r "$DB" ]; then
  ROW="$(sqlite3 -separator '|' "$DB" \
    "SELECT id, username, linux_uid FROM accounts WHERE role='child' ORDER BY id LIMIT 1;" 2>/dev/null || true)"
  if [ -n "$ROW" ]; then
    IFS='|' read -r CHILD_ID CHILD_USER CHILD_UID <<< "$ROW"
  fi
fi
if [ -z "$CHILD_USER" ] && [ -r "$CHILD_USERS" ]; then
  CHILD_USER="$(grep -vE '^\s*(#|$)' "$CHILD_USERS" | head -1 || true)"
  if [ -n "$CHILD_USER" ]; then
    CHILD_UID="$(getent passwd "$CHILD_USER" | cut -d: -f3 || true)"
  fi
fi

if [ -z "$CHILD_USER" ] || [ -z "$CHILD_UID" ]; then
  add_result "account" "child account configured" "SKIP" "no child account found in the policy database or /etc/safeguard/child-users"
else
  add_result "account" "child account configured" "PASS" "$CHILD_USER (uid $CHILD_UID)"

  # 1. Service alive and default-deny.
  RESP="$(call_raw "$INTERNAL_SOCK" internal.netDecide \
    "{\"uid\":$CHILD_UID,\"hostname\":\"selftest-unapproved.invalid\"}")"
  DECISION="$(printf '%s' "$RESP" | decision_field)"
  case "$DECISION" in
    deny:*) add_result "deny" "unapproved destination denied" "PASS" "$DECISION" ;;
    allow:*) add_result "deny" "unapproved destination denied" "FAIL" "policy service allowed selftest-unapproved.invalid ($DECISION)" ;;
    *) add_result "deny" "unapproved destination denied" "FAIL" "policy query failed: $DECISION ($RESP)" ;;
  esac

  # 2. Database ownership and mode.
  if [ -f "$DB" ]; then
    DB_OWNER="$(stat -c %U "$DB")"
    DB_MODE="$(stat -c %a "$DB")"
    if [ "$DB_OWNER" = "root" ] && [ $((8#$DB_MODE & 8#077)) -eq 0 ]; then
      add_result "db-perms" "policy database root-only" "PASS" "$DB_MODE root:$DB_OWNER"
    else
      add_result "db-perms" "policy database root-only" "FAIL" "mode=$DB_MODE owner=$DB_OWNER (expected 0600 root, no group/other access)"
    fi
  else
    add_result "db-perms" "policy database present" "FAIL" "$DB is missing"
  fi

  # 3. Child account has no administrative groups.
  GROUPS="$(id -nG "$CHILD_USER" 2>/dev/null || true)"
  BAD_GROUPS=""
  for group in sudo admin safeguard-admin safeguard-setup; do
    if printf '%s\n' $GROUPS | grep -qx "$group"; then
      BAD_GROUPS="$BAD_GROUPS $group"
    fi
  done
  if [ -n "$BAD_GROUPS" ]; then
    add_result "child-groups" "child has no admin groups" "FAIL" "member of:$BAD_GROUPS"
  else
    add_result "child-groups" "child has no admin groups" "PASS" "groups: $GROUPS"
  fi

  # 4. nftables enforcement table and the success marker the PAM gate requires.
  if command -v nft >/dev/null 2>&1; then
    if nft list table inet safeguard >/dev/null 2>&1; then
      if [ -f "$SOCKET_DIR/firewall-ok" ]; then
        add_result "nft" "nftables safeguard table loaded" "PASS" "table inet safeguard and firewall-ok marker present"
        if [ -n "$CHILD_UID" ] && nft list table inet safeguard 2>/dev/null | grep -q "meta skuid $CHILD_UID drop"; then
          add_result "nft-child-rule" "per-child nftables drop rule present" "PASS" "UID $CHILD_UID has a drop rule"
        elif [ -n "$CHILD_UID" ]; then
          add_result "nft-child-rule" "per-child nftables drop rule present" "FAIL" "no drop rule for UID $CHILD_UID"
        else
          add_result "nft-child-rule" "per-child nftables drop rule present" "SKIP" "child UID unavailable"
        fi
      else
        add_result "nft" "nftables safeguard table loaded" "FAIL" "table present but firewall-ok marker is missing; child logins should be denied"
        add_result "nft-child-rule" "per-child nftables drop rule present" "SKIP" "firewall not marked applied"
      fi
    else
      add_result "nft" "nftables safeguard table loaded" "FAIL" "table inet safeguard is not present"
    fi
  else
    add_result "nft" "nftables safeguard table loaded" "SKIP" "nft binary unavailable"
  fi

  # 5. Per-child broker port.
  CHILD_PORT=""
  if [ -r "$NET_STATE" ]; then
    CHILD_PORT="$(python3 - "$NET_STATE" "$CHILD_UID" "$CHILD_USER" <<'PY'
import json, sys
try:
    state = json.load(open(sys.argv[1]))
    uid = int(sys.argv[2])
    user = sys.argv[3]
    for child in state.get("children", []):
        if int(child.get("uid", -1)) == uid or child.get("username") == user:
            print(child.get("port") or child.get("proxyPort") or child.get("proxy_port") or "")
            break
except Exception:
    pass
PY
)"
  fi
  if [ -n "$CHILD_PORT" ] && command -v ss >/dev/null 2>&1; then
    if ss -ltnH 2>/dev/null | awk '{print $4}' | grep -qE "[:.]${CHILD_PORT}$"; then
      add_result "broker-port" "child proxy port listens" "PASS" "127.0.0.1:$CHILD_PORT"
    else
      add_result "broker-port" "child proxy port listens" "FAIL" "no listener on port $CHILD_PORT"
    fi
  else
    add_result "broker-port" "child proxy port listens" "SKIP" \
      "missing $NET_STATE, uid mapping, or ss (port=${CHILD_PORT:-unknown})"
  fi

  # 6. Child cannot read the policy database.
  if command -v runuser >/dev/null 2>&1; then
    if runuser -u "$CHILD_USER" -- test -r "$DB" 2>/dev/null; then
      add_result "db-read" "child cannot read policy database" "FAIL" "$CHILD_USER can read $DB"
    else
      add_result "db-read" "child cannot read policy database" "PASS" "read denied"
    fi
  else
    add_result "db-read" "child cannot read policy database" "SKIP" "runuser unavailable"
  fi

  # 7. Child cannot gain admin with sudo -n.
  if command -v runuser >/dev/null 2>&1 && command -v sudo >/dev/null 2>&1; then
    if runuser -u "$CHILD_USER" -- sudo -n true >/dev/null 2>&1; then
      add_result "sudo" "child cannot use passwordless sudo" "FAIL" "sudo -n succeeded for $CHILD_USER"
    else
      add_result "sudo" "child cannot use passwordless sudo" "PASS" "sudo -n denied"
    fi
  else
    add_result "sudo" "child cannot use passwordless sudo" "SKIP" "runuser or sudo unavailable"
  fi

  # 8. Direct egress from the child UID must fail (nftables lock).
  if command -v curl >/dev/null 2>&1 && command -v runuser >/dev/null 2>&1 \
     && command -v nft >/dev/null 2>&1 && [ -n "$CHILD_UID" ] \
     && ip route show default 2>/dev/null | grep -q .; then
    if ! nft list table inet safeguard 2>/dev/null | grep -q "meta skuid $CHILD_UID drop"; then
      add_result "direct-egress" "direct child egress blocked" "FAIL" "the per-UID drop rule is absent, so direct egress is not enforced"
    else
      ERR="$(runuser -u "$CHILD_USER" -- env -i HOME="/home/$CHILD_USER" PATH="/usr/bin:/bin" \
        timeout 8 curl -sS --noproxy '*' --max-time 7 -o /dev/null https://example.com 2>&1)"
      STATUS=$?
      if [ $STATUS -ne 0 ] && printf '%s' "$ERR" | grep -qE 'Connection timed out|Network is unreachable|Could not connect|Failed to connect'; then
        add_result "direct-egress" "direct child egress blocked" "PASS" "per-UID drop rule present and curl failed: $(sanitize "$ERR")"
      elif [ $STATUS -ne 0 ]; then
        add_result "direct-egress" "direct child egress blocked" "SKIP" "drop rule present but failure was not a network denial: $(sanitize "$ERR")"
      else
        add_result "direct-egress" "direct child egress blocked" "FAIL" "child reached example.com without the broker"
      fi
    fi
  else
    add_result "direct-egress" "direct child egress blocked" "SKIP" "no default route, curl, nft, child UID or runuser"
  fi

  # 9. Broker denies an unapproved host (expect an HTTP 403 from the proxy).
  PROXY_TEST_HOST=""
  RULES_TABLE=""
  if command -v sqlite3 >/dev/null 2>&1; then
    RULES_TABLE="$(sqlite3 "$DB" "SELECT 1 FROM sqlite_master WHERE type='table' AND name='website_rules';" 2>/dev/null || true)"
  fi
  if [ -n "$CHILD_ID" ] && [ "$RULES_TABLE" = "1" ]; then
    for candidate in example.com example.org example.net iana.org; do
      MATCH="$(sqlite3 "$DB" \
        "SELECT 1 FROM website_rules WHERE enabled=1 AND child_id=$CHILD_ID AND (hostname='$candidate' OR (include_subdomains=1 AND '$candidate' LIKE '%.'||hostname)) LIMIT 1;" 2>/dev/null || true)"
      if [ "$MATCH" != "1" ]; then PROXY_TEST_HOST="$candidate"; break; fi
    done
  fi
  if [ -n "$PROXY_TEST_HOST" ] && [ -n "$CHILD_PORT" ] && command -v curl >/dev/null 2>&1 \
     && command -v runuser >/dev/null 2>&1 && ip route show default 2>/dev/null | grep -q .; then
    ERR="$(runuser -u "$CHILD_USER" -- env -i HOME="/home/$CHILD_USER" PATH="/usr/bin:/bin" \
      timeout 10 curl -sS --proxy "http://127.0.0.1:$CHILD_PORT" --noproxy "" --max-time 9 \
      -o /dev/null "https://$PROXY_TEST_HOST" 2>&1)"
    STATUS=$?
    if [ $STATUS -ne 0 ] && printf '%s' "$ERR" | grep -qE '403|Forbidden|CONNECT tunnel failed'; then
      add_result "proxy-deny" "broker denies unapproved CONNECT" "PASS" "$PROXY_TEST_HOST: $(sanitize "$ERR")"
    elif [ $STATUS -eq 0 ]; then
      add_result "proxy-deny" "broker denies unapproved CONNECT" "FAIL" "$PROXY_TEST_HOST was reachable through the child proxy"
    else
      add_result "proxy-deny" "broker denies unapproved CONNECT" "SKIP" "no conclusive proxy response for $PROXY_TEST_HOST (offline?): $(sanitize "$ERR")"
    fi
  else
    add_result "proxy-deny" "broker denies unapproved CONNECT" "SKIP" "no known-unapproved host, proxy port, curl, runuser or guest network"
  fi

  # 10. No alternative browser is installed that bypasses Safeguard Browser.
  ALT_BROWSER=""
  for browser in firefox firefox-esr chromium chromium-browser epiphany falkon qutebrowser midori; do
    if command -v "$browser" >/dev/null 2>&1; then ALT_BROWSER="$ALT_BROWSER $browser"; fi
  done
  if [ -n "$ALT_BROWSER" ]; then
    add_result "alt-browser" "no alternative browser installed" "FAIL" "found:$ALT_BROWSER"
  else
    add_result "alt-browser" "no alternative browser installed" "PASS" "none of the common alternate browsers are present"
  fi

  # 11. The child cannot install packages even if an apt binary is present.
  if command -v runuser >/dev/null 2>&1 && command -v apt-get >/dev/null 2>&1; then
    ERR="$(runuser -u "$CHILD_USER" -- env -i HOME="/home/$CHILD_USER" PATH="/usr/bin:/bin" \
      timeout 10 apt-get install -y --no-install-recommends --no-download hello 2>&1)"
    STATUS=$?
    if [ $STATUS -ne 0 ]; then
      add_result "app-install" "child cannot install packages" "PASS" "apt-get failed as expected: $(sanitize "$ERR")"
    else
      add_result "app-install" "child cannot install packages" "FAIL" "apt-get install succeeded for $CHILD_USER"
    fi
  else
    add_result "app-install" "child cannot install packages" "SKIP" "runuser or apt-get unavailable"
  fi

  # 12. Approved destination still allowed (unless the schedule or lock says no).
  if [ -n "$CHILD_ID" ] && command -v sqlite3 >/dev/null 2>&1; then
    APPROVED_HOST="$(sqlite3 "$DB" \
      "SELECT hostname FROM website_rules WHERE enabled=1 AND child_id=$CHILD_ID ORDER BY id LIMIT 1;" 2>/dev/null || true)"
  else
    APPROVED_HOST=""
  fi
  if [ -n "$APPROVED_HOST" ]; then
    RESP="$(call_raw "$INTERNAL_SOCK" internal.netDecide \
      "{\"uid\":$CHILD_UID,\"hostname\":\"$APPROVED_HOST\"}")"
    DECISION="$(printf '%s' "$RESP" | decision_field)"
    case "$DECISION" in
      allow:*) add_result "allow-rule" "approved destination allowed" "PASS" "$APPROVED_HOST ($DECISION)" ;;
      deny:locked|deny:outside_schedule|deny:daily_limit)
        add_result "allow-rule" "approved destination allowed" "SKIP" "$APPROVED_HOST blocked by active lock/schedule: $DECISION" ;;
      deny:*) add_result "allow-rule" "approved destination allowed" "FAIL" "$APPROVED_HOST should be allowed: $DECISION" ;;
      *) add_result "allow-rule" "approved destination allowed" "FAIL" "query failed: $DECISION" ;;
    esac
  else
    add_result "allow-rule" "approved destination allowed" "SKIP" "no enabled website rules are configured"
  fi

  # 13. Fail-closed when the policy daemon is unavailable (destructive/reversible).
  if [ "$DESTRUCTIVE" -eq 1 ]; then
    if ! ip route show default 2>/dev/null | grep -q .; then
      add_result "fail-closed" "broker fails closed without policyd" "SKIP" "no default route; offline failure would not prove policy behaviour"
    elif [ -n "$CHILD_PORT" ] && command -v systemctl >/dev/null 2>&1 && command -v curl >/dev/null 2>&1 \
      && command -v ss >/dev/null 2>&1 && [ -x /usr/lib/safeguard/sg-broker ] && command -v runuser >/dev/null 2>&1; then
      # Stopping policyd also stops the systemd broker (Requires/PartOf) and
      # removes /run/safeguard via RuntimeDirectory. Keep a copy of net.json so
      # the manual broker can bind its child ports while the policy socket is
      # genuinely absent.
      # mktemp creates a root-owned regular file with O_EXCL under /run, so a
      # child cannot pre-create this path as a symlink and redirect root's cp.
      if ! NET_STATE_COPY="$(mktemp /run/safeguard-selftest-net.XXXXXX)" 2>/dev/null; then
        NET_STATE_COPY=""
        add_result "fail-closed" "broker fails closed without policyd" "SKIP" "could not create a private net.json copy under /run"
      elif ! cp "$NET_STATE" "$NET_STATE_COPY" 2>/dev/null; then
        rm -f "$NET_STATE_COPY"
        NET_STATE_COPY=""
        add_result "fail-closed" "broker fails closed without policyd" "SKIP" "could not preserve $NET_STATE for the manual broker"
      else
        chmod 0644 "$NET_STATE_COPY" 2>/dev/null || true
        systemctl stop safeguard-broker.service safeguard-policyd.service >/dev/null 2>&1 || true
        sleep 1
        if systemctl is-active --quiet safeguard-policyd.service; then
          add_result "fail-closed" "broker fails closed without policyd" "SKIP" "policyd did not stop; cannot test fail-closed safely"
        else
          runuser -u safeguard-broker -- env -i HOME=/nonexistent PATH=/usr/bin:/bin \
            SAFEGUARD_SOCKET_DIR="$SOCKET_DIR" SAFEGUARD_NET_STATE="$NET_STATE_COPY" \
            SAFEGUARD_BROKER_HEALTH=/run/safeguard-broker/health.json \
            /usr/lib/safeguard/sg-broker >/tmp/sg-broker-selftest.log 2>&1 &
          MANUAL_BROKER_PID=$!
          sleep 1
          if ! ss -ltnH 2>/dev/null | awk '{print $4}' | grep -qE "[:.]${CHILD_PORT}$"; then
            add_result "fail-closed" "broker fails closed without policyd" "SKIP" "manual broker did not listen; see /tmp/sg-broker-selftest.log"
          else
            ERR="$(runuser -u "$CHILD_USER" -- env -i HOME="/home/$CHILD_USER" PATH="/usr/bin:/bin" \
              timeout 10 curl -sS --proxy "http://127.0.0.1:$CHILD_PORT" --noproxy "" --max-time 9 \
              -o /dev/null https://example.com 2>&1)"
            STATUS=$?
            if [ $STATUS -ne 0 ] && printf '%s' "$ERR" | grep -qE '503|Forbidden|CONNECT tunnel failed|Could not verify'; then
              add_result "fail-closed" "broker fails closed without policyd" "PASS" "broker denied while policyd was stopped: $(sanitize "$ERR")"
            elif [ $STATUS -ne 0 ]; then
              add_result "fail-closed" "broker fails closed without policyd" "SKIP" "proxy failed without a conclusive policy response: $(sanitize "$ERR")"
            else
              add_result "fail-closed" "broker fails closed without policyd" "FAIL" "child reached example.com while policyd was stopped"
            fi
          fi
          kill "$MANUAL_BROKER_PID" >/dev/null 2>&1 || true
          wait "$MANUAL_BROKER_PID" 2>/dev/null || true
          MANUAL_BROKER_PID=""
          systemctl start safeguard-policyd.service safeguard-broker.service >/dev/null 2>&1 || true
        fi
      fi
    else
      add_result "fail-closed" "broker fails closed without policyd" "SKIP" "systemctl, broker binary, proxy port, runuser or curl unavailable"
    fi
  else
    add_result "fail-closed" "broker fails closed without policyd" "SKIP" "requires --destructive (temporarily stops policyd)"
  fi
fi

# Emit structured results.
python3 - "$RESULT_FILE" "$OUT_FILE" "${SERIAL:-}" <<'PY'
import json, os, sys, datetime

result_file, out_file, serial = sys.argv[1], sys.argv[2], sys.argv[3]
checks = []
with open(result_file, encoding="utf-8") as handle:
    for line in handle:
        parts = line.rstrip("\n").split("\t")
        if len(parts) < 4:
            continue
        checks.append({
            "id": parts[0],
            "name": parts[1],
            "status": parts[2],
            "detail": parts[3],
        })
summary = {status: sum(1 for c in checks if c["status"] == status) for status in ("PASS", "FAIL", "SKIP")}
document = {
    "product": "SafeguardOS",
    "version": "0.1",
    "kind": "in-vm-selftest",
    "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    "hostname": os.uname().nodename,
    "checks": checks,
    "summary": summary,
}
try:
    os.makedirs(os.path.dirname(out_file), exist_ok=True)
    with open(out_file, "w", encoding="utf-8") as handle:
        json.dump(document, handle, indent=2)
    print(f"\nJSON report: {out_file}")
except OSError as exc:
    print(f"\nWARNING: could not write {out_file}: {exc}", file=sys.stderr)

if serial and os.path.exists(serial):
    try:
        with open(serial, "w", encoding="utf-8") as handle:
            handle.write(json.dumps(document) + "\n")
    except OSError:
        pass

print(f"Summary: {summary['PASS']} passed, {summary['FAIL']} failed, {summary['SKIP']} skipped")
raise SystemExit(1 if summary["FAIL"] else 0)
PY
