#!/usr/bin/env bash
# Automated policy-level security tests (host build machine).
#
# This runs the Rust workspace tests (authoritative policy engine) and the web
# workspace tests (browser navigation helpers). It does not claim that OS-level
# tests 10, 11, 13, 16, 17 passed: those require a booted VM and are covered by
# tests/system/selftest.sh and tests/security/check-*.sh.
set -Eeuo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

STATUS=0
RUST_RESULT="SKIP"
WEB_RESULT="SKIP"

echo "== Rust policy / service tests =="
if command -v cargo >/dev/null 2>&1; then
  CARGO_LOG="$(mktemp /tmp/safeguard-cargo-test.XXXXXX)"
  if cargo test --workspace 2>&1 | tee "$CARGO_LOG"; then
    # A green run with zero tests is not evidence for any mandatory scenario.
    if grep -Eq 'test result: ok\. [1-9][0-9]* passed' "$CARGO_LOG"; then
      RUST_RESULT="PASS"
    else
      echo "FAIL: cargo test succeeded but executed zero passing tests."
      RUST_RESULT="FAIL (no tests executed)"
      STATUS=1
    fi
  else
    RUST_RESULT="FAIL"
    STATUS=1
  fi
  rm -f "$CARGO_LOG"
else
  echo "SKIP: cargo is not installed; policy tests were not run."
fi

echo
echo "== Browser/navigation tests =="
if command -v npm >/dev/null 2>&1 && [ -d node_modules ]; then
  if npm run test:web; then
    WEB_RESULT="PASS"
  else
    WEB_RESULT="FAIL"
    STATUS=1
  fi
else
  echo "SKIP: npm workspace dependencies are not installed."
fi

cat <<EOF

Mandatory security test coverage
--------------------------------
 1 approved website                  Rust policy tests ($RUST_RESULT)
 2 unapproved website                Rust policy tests ($RUST_RESULT)
 3 similar-looking domain            Rust policy tests ($RUST_RESULT)
 4 unapproved subdomain              Rust policy tests ($RUST_RESULT)
 5 approved page linking elsewhere   policy decision + browser guard tests ($RUST_RESULT/$WEB_RESULT)
 6 redirect                          browser navigation tests ($WEB_RESULT)
 7 new tab                           browser navigation tests ($WEB_RESULT)
 8 unsupported protocol              policy + browser navigation tests ($RUST_RESULT/$WEB_RESULT)
 9 direct IP navigation              policy normalisation tests ($RUST_RESULT)
10 alternative browser               VM only: check-accounts/network + selftest
11 application installation          VM only: check-accounts (no admin), catalog
12 parent authentication             VM only: check-accounts; auth integration tests
13 policy service unavailable        VM only: selftest --destructive
14 parent removes approval           Rust policy tests ($RUST_RESULT)
15 restart persistence               VM only: check-persistence after reboot
16 schedule enforcement              VM only: PAM gate + selftest context
17 network restrictions              VM only: check-network + selftest
18 backup and recovery               Rust backup tests + manual live restore

A passing suite is evidence for its rows only when the corresponding test
names are present in the output above. Rows marked VM only are not executed
by this script, and this script never reports them as passed.
EOF

exit "$STATUS"
