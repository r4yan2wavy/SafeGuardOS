# Troubleshooting

Diagnose first; never “fix” a policy problem by disabling the policy service,
firewall or authentication. If you must experiment, do it in a disposable VM.

## Logs and state

```bash
journalctl -b -u safeguard-policyd -u safeguard-broker --no-pager
journalctl -b -p warning --no-pager
systemctl status safeguard-policyd safeguard-broker safeguard-net lightdm
ls -l /run/safeguard /var/lib/safeguard
df -h / /var
```

Useful files: `/run/safeguard/net.json` (child UID → proxy port),
`/run/safeguard/safeguard.nft` (rendered firewall), `/var/lib/safeguard/policy.db`
(root only), `/etc/safeguard/child-users`, LightDM logs in
`/var/log/lightdm/`, session errors in the user's `~/.xsession-errors`.

## The child sees “SafeguardOS can't check this website” or everything is blocked

The system is failing closed. Causes:

1. `sg-policyd` is not running or cannot read the database.
   `systemctl status safeguard-policyd`, then the journal. Check free disk space;
   SQLite needs room for WAL files.
2. Socket permissions or groups were changed. Do **not** `chmod 777` a socket.
   Restore the packaged modes and unit definitions.
3. The database is corrupt. `sg-policyd` refuses to start rather than grant
   access. Restore a validated backup (below) or recover with the parent account.
4. The broker cannot reach the internal socket or has no listener for the child's
   port. Compare `/run/safeguard/net.json` with
   `ss -ltnp | grep 184` and `nft list table inet safeguard`.

## Websites load as blank or partially rendered

An approved page may reference unapproved third-party hosts (CDNs, image hosts).
The broker blocks those destinations independently. This is default-deny, not a
browser bug. The parent can add the specific support host to the allowlist if
appropriate. Do not add broad wildcard or suffix-like hosts; enter exact
hostnames.

## I cannot log in as the parent

- Verify the account with `getent passwd parent` and `passwd -S parent` from a
  root recovery console.
- The greeter only accepts real Linux passwords; keyboard layout and Caps Lock are
  common causes.
- Use the recovery code from setup in the recovery flow. At the GRUB menu press
  `e`, append `safeguard.recovery=1` to the kernel command line and boot. The
  setup/recovery session opens automatically; choose the recovery code option.
  The code is one-time and stored only as a hash. A successful reset removes the
  temporary autologin, re-locks the setup account and clears any `pam_faillock`
  lockout for the parent account.
- If the recovery code is lost, an administrator with physical access can reset
  the password from a root console (`passwd parent`). This weakens the security
  model and should be logged; it is not a child-accessible path.

Do not attempt to convert a child account into an administrator account to fix
login problems.

## A schedule/lock is not enforced

- Check the configured IANA timezone (`timedatectl`, parent dashboard) and the
  current wall-clock time. Schedules use the child profile's timezone.
- `systemctl status safeguard-policyd`; a stopped service means the login gate
  denies new child logins, but the session termination timer also stops. Restart
  the service; never bypass the gate.
- Confirm the child account is registered in the database and listed in
  `/etc/safeguard/child-users`.
- After changing a schedule, verify the next `sessionCheck` in the journal.

## The child can still reach an unapproved site

1. Check the event in Parent Mode → Activity. If it is not logged, the traffic did
   not pass the broker (direct network path) — inspect the firewall.
2. `nft list ruleset` must contain the `inet safeguard` output rules for the child
   UID. `systemctl restart safeguard-net` reapplies the generated ruleset.
3. Verify the browser is the packaged Safeguard Browser and uses the per-child
   proxy port; do not run it with `--no-sandbox`, `--proxy-server` overrides or
   developer tools flags.
4. This is a security defect: capture logs and the exact URL/hostname, then file
   an issue. Do not work around it by installing another browser.

## The greeter loops or setup repeats

- The setup account is meant to autologin only while setup is incomplete.
  `safeguard-policyd` writes a LightDM drop-in after completion; check
  `/etc/lightdm/lightdm.conf.d/` and `lightdm --show-config`.
- Without persistence, everything resets at reboot. Attach a persistence disk;
  see [INSTALLATION.md](INSTALLATION.md).
- Ensure the setup session did not finish with a failed database write; check the
  service journal.

## Disk full / database growth

Website/usage events are pruned after 90 days (security events after 365).
Check `du -sh /var/lib/safeguard`, prune old events
(`DELETE FROM events WHERE created_at < date('now','-90 day')`) and run
`VACUUM` as root in a maintenance window. Never delete the live database; stop the
service first, copy it, and validate integrity with
`PRAGMA integrity_check;` using the bundled SQLite library or `sqlite3`.

## Backup and restore

Export the policy backup from Parent Mode → Security (JSON + checksum). Restore
requires a fresh parent password confirmation; an invalid checksum, unknown
schema version, malformed hostname or altered field is rejected as a whole.
Restoring never restores credentials or grants administrator access. If the
dashboard is unavailable, use `sgctl` on the local machine as the parent; do not
edit `policy.db` by hand.

## Display, sound, Wi-Fi, battery

Use the XFCE panel applets in the parent session to diagnose hardware. Child
network policy forbids changing protected network settings; connect Wi-Fi in the
parent session, then log the child back in. Missing firmware is a build/image
issue (see `dmesg`); 0.1 does not promise support for every wireless device.

## Boot problems in QEMU

- **UEFI:** confirm the OVMF code and writable vars files exist and are passed
  with `if=pflash`. A read-only code file plus a copied vars file is correct.
- **BIOS:** omit the pflash drives and select the CD-ROM as boot device.
- **Black screen after boot:** try `-vga std`, disable 3D acceleration, or boot
  with `nomodeset` at the GRUB editor for diagnosis.
- **No persistence:** the disk must be labelled `persistence` and contain
  `persistence.conf` with `/ union`; see [INSTALLATION.md](INSTALLATION.md).

## What not to do

- Do not disable nftables, the broker, AppArmor or PAM to “see if it works”.
- Do not add wildcard domains, suffix rules or “allow all subdomains of a public
  suffix”.
- Do not put the parent password or recovery code in a file, environment variable,
  screenshot or chat.
- Do not install another browser or terminal “temporarily” on a child machine.
