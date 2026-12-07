# Required Security Tests (Specification Tests 1–18)

These are the mandatory scenarios from the SafeguardOS product specification.
“Automated” means a source-level test exists in the repository (Rust policy
unit/integration tests, browser guard Vitest). The Rust (78 tests, including 9
end-to-end policy flows) and web (83 Vitest tests) suites passed in the assembly
sandbox on 2026-12-07. That is source-level evidence only. VM-level rows require
a built ISO and a booted virtual machine and have not been executed.

**Do not mark a VM row passed without the evidence described in
[TESTING.md](TESTING.md). A source test is not proof that the booted OS enforces
the behaviour.**

| # | Scenario | Expected | Where it must be tested | Current status |
|---|---|---|---|---|
| 1 | Parent approves `wikipedia.org`; child opens it | Allowed | policy integration + VM browser | Policy integration test passing; VM not executed |
| 2 | Child opens an unapproved hostname | Blocked by default | policy + browser + broker | Policy integration and guard tests passing; VM not executed |
| 3 | Parent approves `wikipedia.org`; child opens `notwikipedia.org` | Blocked (no suffix/substring mistake) | normalization/matching | Normalization/matching tests passing; VM not executed |
| 4 | Rule without subdomains; child opens `en.wikipedia.org`; then parent enables subdomains | Blocked before, allowed after | policy + VM | Policy integration test passing; VM not executed |
| 5 | Approved page links to an unapproved host | Link destination blocked | browser guard + broker | Browser guard tests passing; VM not executed |
| 6 | Approved page redirects to an unapproved host | Redirect target blocked | browser guard + broker | Browser guard test passing; VM not executed |
| 7 | Approved page opens an unapproved link in a new tab | New tab destination checked and blocked | browser guard + broker | Browser guard test passing; VM not executed |
| 8 | Unsupported protocol (`file:`, `ftp:`, custom external protocol) | Denied | browser guard + VM | Browser guard test passing; VM not executed |
| 9 | Direct IP navigation (IPv4/IPv6) | Denied by default | normalization + broker | Normalization, broker parser and guard tests passing; VM not executed |
| 10 | Child uses another browser/network client for an unapproved host | Unauthorized path denied by system controls | nftables + broker + installed-app list | VM required; not executed |
| 11 | Child attempts to install an unapproved application | Denied (no admin/package rights) | accounts + polkit/sudo + catalog | VM required; not executed |
| 12 | Child attempts Parent Mode without credentials | Denied by LightDM and service auth | PAM + auth unit tests | Service auth and peer-UID binding tests passing; LightDM/PAM and `pam_faillock` lockout not executed in VM |
| 13 | Policy service unavailable | Protected access fails closed, not open | broker/browser fail-closed + VM stop test | Broker and browser fail-closed tests passing; VM stop test not executed |
| 14 | Parent removes an approval; child tries again | Subsequent access denied | policy + VM | Policy integration test passing; VM not executed |
| 15 | Restart with persistence | Accounts, rules, schedules, locks, usage survive | VM | Database reopen persistence tested at source level; VM persistence not executed |
| 16 | Child uses the computer outside schedule | OS enforces window and daily limit | policy + PAM gate + session timer | Policy/schedule tests passing; PAM-gate VM not executed |
| 17 | Restricted application attempts to bypass the managed network path | Traffic denied according to documented policy | nftables + broker + VM | VM required; not executed |
| 18 | Parent exports and restores a policy backup | Validated settings restored; auth/permissions not weakened | backup tests + VM dashboard | Backup export/restore/tamper integration passing; VM dashboard not executed |

## Additional tests to run in the VM

- Tampered backup (flipped checksum, unknown schema version, invalid hostname)
  must be rejected with no partial write.
- Parent password change and recovery-code flow; recovery code is single-use and
  revocable.
- Rate limiting: repeated bad parent passwords produce backoff and a security
  event in policyd, and PAM `pam_faillock` locks the Linux account after five
  failures across LightDM, TTY, `su` and `sudo` for 15 minutes.
- AppArmor profile: with the profile in complain mode, record denials; only after
  a full pass should it be switched to enforce (roadmap).
- Electron sandbox presence (`chrome-sandbox` mode 4755) and no browser launch
  with `--no-sandbox`.
- Firewall rules survive service restart and do not accidentally permit parent
  traffic restrictions.
- Unsupported traffic (QUIC/UDP 443, DNS, SSH) from the child is actually dropped,
  not merely ignored by the browser.

## Honesty rules

- A unit test for matching is not a test that a page was blocked in the booted OS.
- A `curl` test as the parent does not test child restrictions.
- If a service was stopped to make a test pass, that test does not count.
- Record failures and limitations; never “fix” a failing security check by
  weakening the policy.
