# Mandatory security tests — coverage map

The table below is deliberately conservative. It distinguishes checks that are
automated in the repository, checks that must run inside a booted VM, and
checks that are manual. **No row is marked passed merely because a script
exists.** The cloud build sandbox cannot run the VM tests (no root, no QEMU, no
image); only shell syntax and static review happened there.

| # | Mandatory scenario | Automated coverage | How to execute | Notes / limits |
|---|---|---|---|---|
| 1 | Approved website | Rust policy engine tests | `tests/security/policy-tests.sh` (`cargo test`) | Exact-host allow |
| 2 | Unapproved website | Rust policy engine tests | same | Default deny |
| 3 | Similar-looking domain (`notwikipedia.org`) | Rust normalisation/matching tests | same | No substring matching |
| 4 | Unapproved subdomain | Rust policy engine tests | same | Subdomains require the explicit flag |
| 5 | Approved page linking elsewhere | Rust decision tests + browser navigation tests | `policy-tests.sh` | Broker re-checks every CONNECT |
| 6 | Redirect to unapproved host | Browser navigation guard tests | `policy-tests.sh` (web suite) | Browser is not the only layer |
| 7 | New tab / popup | Browser navigation guard tests | same | Every tab is checked |
| 8 | Unsupported protocol | Normalisation + browser tests | same | Only `https` navigation in 0.1 |
| 9 | Direct IP navigation | Normalisation tests | same | IP literals always denied |
| 10 | Alternative browser | VM only | `check-accounts.sh`, `check-network.sh`, `tests/system/selftest.sh` | Selftest asserts no alternate browser binary and no admin; egress is proxy-only |
| 11 | Application installation | VM only | `check-accounts.sh`, `tests/system/selftest.sh` | No sudo, no package-manager UI; selftest runs an `apt-get install` as the child and expects failure; catalog approval is enforced on launch |
| 12 | Parent authentication | VM + service tests | `check-accounts.sh`; Rust auth tests | Linux password verified by policyd (PAM at login) |
| 13 | Policy service unavailable | Rust fail-closed tests + optional VM destructive run | `selftest.sh --destructive` | Broker denies when policyd is unreachable; destructive run briefly stops policyd |
| 14 | Parent removes approval | Rust policy engine tests | `policy-tests.sh` | Rule deactivation checked on the next decision |
| 15 | Restart persistence | VM only, partly manual | `check-persistence.sh`, then reboot and re-run | The script cannot prove reboot survival; it says so |
| 16 | Schedule enforcement | Rust schedule tests + VM manual | `check-schedule.sh`; PAM/session gate | Outside-window test mutates a schedule and is manual |
| 17 | Network restrictions | VM only | `check-network.sh`, `selftest.sh` | nftables per-UID lock + broker 403 + direct-egress denial |
| 18 | Backup and recovery | Rust backup/restore validation tests; live restore manual | `policy-tests.sh`; parent dashboard | Restore requires fresh parent auth; passwords are never exported |

## Scripts

- `policy-tests.sh` — host builder; runs the Rust workspace and web workspace
  tests. Prints the table above; exits non-zero if either suite fails or if
  Cargo exits green without executing any tests.
- `check-accounts.sh` — inside the VM as root; account separation, sudoers,
  PAM gate, database confidentiality.
- `check-network.sh` — inside the VM as root; wraps the in-VM self-test and
  summarises network checks. Add `--destructive` for test 13.
- `check-persistence.sh` — inside the VM; storage inspection and a manual
  reboot instruction.
- `check-schedule.sh` — inside the VM; static enforcement plumbing and honest
  `SKIP` for disruptive schedule tests.

Each script exits `0` only when nothing failed; `SKIP` is not a pass. Run them
from the build host only where stated; VM scripts require root inside the
SafeguardOS guest.

## Explicit non-claims

- The cloud sandbox never booted an ISO; no OS-level test result exists from
  this environment.
- AppArmor is shipped in complain mode for 0.1 until it is proven not to break
  the child session in the VM; it is documented as defence-in-depth, not the
  primary boundary.
- A hostname allowlist cannot inspect encrypted page contents or guarantee every
  page on a shared CDN. Residual risks are documented in
  `docs/THREAT_MODEL.md` and `docs/LIMITATIONS.md`.
