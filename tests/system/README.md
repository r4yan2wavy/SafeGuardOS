# In-VM self-test

`selftest.sh` verifies operating-system enforcement inside a booted
SafeguardOS VM as root. It intentionally does **not** pass by default: every
check reports `PASS`, `FAIL` or `SKIP` with a reason, writes
`/run/safeguard/selftest.json`, and exits non-zero only on `FAIL`.

## What it checks

| Check | Proves |
|---|---|
| `deny` | The policy service is alive and denies an unapproved destination |
| `db-perms` | `/var/lib/safeguard/policy.db` is root-owned with no group/other access |
| `child-groups` | The child account is not in `sudo`, `admin`, `safeguard-admin` or `safeguard-setup` |
| `nft` | `table inet safeguard` is loaded |
| `broker-port` | The child's per-UID loopback proxy port is listening |
| `db-read` | The child UID cannot read the policy database |
| `sudo` | `sudo -n true` fails for the child |
| `direct-egress` | A child process cannot reach the internet without the broker |
| `proxy-deny` | The broker refuses an unapproved `CONNECT` |
| `alt-browser` | No alternate browser binary is installed |
| `app-install` | The child cannot install packages with `apt-get` |
| `allow-rule` | An enabled website rule still allows its host (unless locked/scheduled) |
| `fail-closed` | With `--destructive`, broker traffic fails while `sg-policyd` is stopped |

`--destructive` stops and restarts `safeguard-policyd.service`. It is opt-in
because it briefly affects a live system. The default run is non-destructive.

## Run it in the VM

The harness is installed at `/usr/lib/safeguard/tests/selftest.sh` by the image
build. Inside a booted VM, log in as a parent (or use the root console) and run:

```sh
sudo /usr/lib/safeguard/tests/selftest.sh
# fail-closed test:
sudo /usr/lib/safeguard/tests/selftest.sh --destructive
```

A systemd unit called `safeguard-selftest.service`, when present, runs the same
script non-destructively. The serial console receives the JSON report when
`/dev/ttyS0` is writable, which is useful for headless QEMU runs.

## Limits

`direct-egress` and `proxy-deny` require QEMU user networking and a working
external route; otherwise they report `SKIP` rather than a false `PASS`.
Schedule/lock enforcement can be verified only when the current policy allows
the rule; a locked or scheduled child produces `SKIP` for `allow-rule`.
The script never changes website rules, locks or schedules.

The cloud build sandbox cannot run this script: it has no root, no QEMU and no
SafeguardOS image. It has only been syntax-checked there.
