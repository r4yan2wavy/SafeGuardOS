# Testing SafeguardOS

SafeguardOS separates fast source-level checks from VM/system verification. Both
matter: unit tests cannot prove that an ISO boots or that nftables is loaded in a
live session.

> **Verification status:** no ISO has been built or booted in the environment
> where this documentation was written. The source-level suite (`make test`)
> passed there on 2026-12-07: 78 Rust tests (including 9 end-to-end policy flows)
> and 83 Vitest tests, with all app type checks and production builds. Those are
> source-level results only. Run the VM matrix below on a real build host and
> record its output before claiming a release is tested.

## 1. Source-level checks (`make test`)

These run without root on a development machine with Node 22+ and Rust stable:

```bash
# Rust: normalization, policy decisions, schedules, auth logic, backup validation
cargo test --workspace

# TypeScript
npm run typecheck:web
npm run test:web          # Vitest suites for pure browser/dashboard logic
npm run build             # every Electron app must compile

# Shell scripts used by the image build and security harnesses
for script in build/scripts/*.sh tests/system/*.sh tests/security/*.sh; do bash -n "$script"; done

# Branding assets (SVG parse, PNG signatures, no external references)
python3 branding/tools/validate.py
```

What these checks cover:

- hostname normalization: case, trailing dot, IDN/punycode, malformed labels,
  IP literals, public suffixes, pasted URLs;
- exact match, similar-domain non-match (`notwikipedia.org`), explicit subdomain
  match and non-match;
- default deny, disabled rules, temporary exceptions, lock, schedule windows,
  overnight windows, daily limits, timezone/DST conversion;
- database migrations, persistence across reopen, integrity failures fail closed;
- admin authorization rules and rate-limit state (unit-level);
- backup export/restore checksum and schema validation;
- browser-side navigation helper and guard logic with a fake policy client;
- UI builds and type safety. Type checks are not runtime tests.

What they do **not** cover: boot, LightDM, PAM, XFCE, live nftables enforcement,
live broker proxying and TLS traffic, Chromium sandboxing, Electron packaging,
ISO integrity, persistence, or scheduling across a real session. The tests cover
the broker's CONNECT parser, public-IP filter, ClientHello/SNI parser and
fail-closed policy path, but not a live proxied request. Those require the VM
matrix.

## 2. VM/system test matrix

Build the ISO first ([BUILDING.md](BUILDING.md)), then create a VM with a
persistence disk ([INSTALLATION.md](INSTALLATION.md)). At minimum:

| # | Check | Evidence |
|---|---|---|
| 1 | ISO checksum matches the recorded value | `sha256sum` output |
| 2 | UEFI boot to branded Plymouth then greeter | screenshot + serial log |
| 3 | Legacy BIOS boot | screenshot |
| 4 | First-boot wizard creates parent and child accounts | wizard completion screen |
| 5 | Parent tile login works; child tile login works | session screenshot |
| 6 | Switch user returns to greeter and requires a password | observed |
| 7 | Approved site loads through the broker; URL bar shows it | screenshot |
| 8 | Unapproved site shows the blocked page with Request access | screenshot + event in dashboard |
| 9 | Approved page's external link is blocked | screenshot |
| 10 | HTTP→HTTPS and cross-domain redirect to unapproved host is blocked | screenshot + broker log |
| 11 | New tab/popup to unapproved host is blocked | screenshot |
| 12 | `file:`, `ftp:`, `ws:` and direct-IP navigation are denied | screenshots |
| 13 | In a child terminal-equivalent test harness, `curl https://unapproved` fails; direct `curl` to a public IP fails; only the broker port is reachable | captured command output |
| 14 | Child cannot `sudo`, run `apt`, read `policy.db`, stop services, change firewall | command output |
| 15 | Child cannot log in outside schedule; active session is terminated at end of window/limit | timestamps + screenshots |
| 16 | Parent lock takes effect immediately; unlock restores access | screenshots |
| 17 | Reboot with persistence preserves accounts, sites, schedules, lock, usage | before/after screenshots |
| 18 | Policy backup export/restore validates; tampered backup is rejected | dashboard + event log |

Run the browser tests from a **child session** using the installed browser; do not
test policy behaviour as the parent, whose network and UI are intentionally
unrestricted.

## 3. In-guest self-test

The image ships an opt-in system test that runs as root and checks the machine's
own enforcement, without external network dependencies:

1. At the GRUB menu press `e`, append `safeguard.selftest=1` to the kernel
   command line, and boot. (Or build a dedicated test ISO with that flag.)
2. `safeguard-selftest.service` runs once and writes
   `/run/safeguard/selftest.json` plus human-readable output to the serial
   console.
3. In QEMU started with `-serial file:releases/selftest-serial.log`, inspect the
   log; inside the guest, copy the JSON with `sudo cp` from a parent session.

The self-test checks: policy socket presence and peer permissions; an approved
and an unapproved policy decision; nftables table, per-child drop rule and the
`firewall-ok` marker; the broker listener and an unapproved CONNECT denial;
child `sudo` denial; child read denial of the policy database; and, with
`--destructive`, a manually started broker denying a CONNECT while policyd is
stopped **inside a disposable test VM only**. It does not complete a live
approved HTTPS request through the broker (that is a VM browser test). It must
not disable the firewall to “prove” anything.

> Never run the self-test on a production family machine. It manipulates test
> rules and services inside a disposable VM.

## 4. Recording results

Create `releases/TEST_REPORT.md` (not committed here) with:

- commit hash, build host OS, kernel, live-build version, ISO SHA-256;
- QEMU version and machine configuration (UEFI/BIOS, RAM, disk, persistence);
- each matrix item: pass/fail, screenshot filename, command output excerpt;
- every deviation, including cosmetic issues;
- confirmation that the ISO tested is the ISO whose checksum is recorded.

A passing unit suite is not a substitute for this report, and this documentation
does not contain one.

## 5. Security regression tests

The mandatory scenarios from the product specification are mapped in
[SECURITY_TESTS.md](SECURITY_TESTS.md). Add a regression test whenever a policy
or authentication bug is fixed.
