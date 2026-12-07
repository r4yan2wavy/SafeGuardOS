# SafeguardOS system integration layer (0.1)

Everything under `system/rootfs/` mirrors the installed filesystem exactly and
is copied verbatim by the image build. No file here is a placeholder for a
privileged operation: units, PAM, polkit, LightDM, XFCE profiles and the
application catalog are the real system configuration.

## What the image build must provide

The build pipeline (owned by the build agent) must place these files before
the chroot hook runs:

| Path | Built from |
|---|---|
| `/usr/lib/safeguard/sg-policyd` | `services/policyd` release binary |
| `/usr/lib/safeguard/sg-broker` | `services/broker` release binary |
| `/usr/lib/safeguard/sg-session-gate` | `services/session-gate` release binary |
| `/usr/lib/safeguard/selftest.sh` | `tests/system/selftest.sh` |
| `/usr/bin/sgctl` | `services/policyd` `sgctl` binary |
| `/usr/bin/sg-browser`, `sg-parent`, `sg-launcher`, `sg-settings`, `sg-setup` | launch wrappers for `/opt/safeguard/electron/electron` |
| `/opt/safeguard/electron/` | pinned Electron runtime; `chrome-sandbox` root:root 4755 |
| `/opt/safeguard/apps/<app>/` | each app's `release/` bundle |

Additional chroot-hook obligations:

* create the one-time `safeguard-setup` account (no sudo, random unrecorded
  password so LightDM autologin works, primary group `safeguard-setup`; home
  from a minimal skeleton or `/etc/skel`);
* ensure groups `safeguard-admin`, `safeguard-child`, `safeguard-setup` and
  the unprivileged `safeguard-broker` user/group exist (also declared in
  `/usr/lib/sysusers.d/safeguard.conf`);
* install `/etc/sudoers.d/10-safeguard` as `root:root 0440`;
* install `/etc/safeguard/child-users` as `root:root 0644`;
* install `/usr/bin/sg-child-session`, `/usr/bin/safeguard-session` (selects
  parent/child from the Linux account), `/usr/bin/safeguard-setup-session`,
  `/usr/share/safeguard/launch-setup-if-needed.sh` and
  `/usr/share/safeguard/set-wallpaper.sh` as `root:root 0755`;
* enable `safeguard-policyd.service`, `safeguard-broker.service`,
  `safeguard-net.service`, `safeguard-recovery-mode.service` and
  `safeguard-selftest.service`;
* ship `etc/pam.d/common-auth` with `pam_faillock` and
  `etc/security/faillock.conf` so greeter, TTY, `su` and `sudo` share the
  lockout policy;
* do **not** add `safeguard-setup` or any child to `sudo` or `safeguard-admin`;
* keep `safeguard-setup` out of `/etc/safeguard/child-users`;
* install branding to `/usr/share/backgrounds/safeguard/`,
  `/usr/share/branding/safeguard/` and the icon theme.

## Runtime contract with `sg-policyd`

* Creates `/run/safeguard/` sockets with these exact modes:
  `policy.sock 0660 root:safeguard-child`,
  `admin.sock 0660 root:safeguard-admin`,
  `setup.sock 0660 root:safeguard-setup`,
  `internal.sock 0660 root:safeguard-broker`.
* Writes `/run/safeguard/net.json` (`children[].uid/port`, port base 18443)
  and `/run/safeguard/safeguard.nft` **before** `safeguard-net.service` can
  start. The unit waits up to 10 s for the ruleset and fails otherwise.
* Writes `/etc/safeguard/child-users` atomically whenever child accounts change.
* Launches catalog applications with `setgroups`/`setgid`/`setuid` to the
  child's UID; never through a shell.
* Creates parent accounts with `useradd -m -k /etc/skel-parent` and membership
  in `safeguard-admin` plus `sudo`; creates child accounts with
  `useradd -m -k /etc/skel-child` and membership in `safeguard-child` only.
  `useradd` does not apply these skeletons automatically, so `-k` is required.
* Writes `/etc/lightdm/lightdm.conf.d/90-safeguard-configured.conf` during
  `setup.finish` from a hard-coded body and restarts LightDM or asks the wizard
  to log out. A copy of the body remains packaged for reference outside
  `lightdm.conf.d/`, so LightDM can never parse the safe template as an active
  config before setup has run. Until the drop-in exists, LightDM autologins the
  setup account.
* Keeps the policy DB at `/var/lib/safeguard/policy.db` as `root:root 0600`.
* The setup wizard must be able to log out (`xfce4-session-logout`) so the
  parent sees the profile picker after setup; the setup account remains locked.

The session gate (`sg-session-gate`) is called for every LightDM login by PAM.
It must:

* allow users not listed in `/etc/safeguard/child-users` unconditionally,
  even when `sg-policyd` is unavailable (otherwise a daemon fault locks the
  parent out);
* fail closed for names listed there, using `internal.sessionCheck`;
* on `open_session`, call `internal.sessionStarted` (or the equivalent the
  policy service exposes) so usage accounting starts;
* finish quickly; PAM blocks the login while it runs.

## Enforcement summary

| Layer | File(s) |
|---|---|
| service isolation | `etc/systemd/system/safeguard-*.service` |
| egress lock | `safeguard-net.service` + `/run/safeguard/safeguard.nft` (written by policyd) |
| network broker | `safeguard-broker.service`; one loopback port per child UID |
| login/profile separation | `etc/lightdm/*`, `etc/pam.d/lightdm`, `etc/pam.d/login`, `etc/sudoers.d/10-safeguard` |
| fail-closed graphical login | `etc/systemd/system/lightdm.service.d/10-safeguard.conf` |
| admin API restriction | `usr/share/polkit-1/rules.d/10-safeguard.rules` |
| child desktop | `etc/skel-child/**`, `safeguard-session` -> `sg-child-session` (the separate child entry is hidden) |
| parent desktop | `etc/skel-parent/**`, `safeguard-session` -> XFCE, dashboard autostart |
| app execution catalog | `usr/share/safeguard/catalog.json` |
| experimental exec denylist | `etc/apparmor.d/safeguard-child-session` (**complain mode**) |
| console hardening | `etc/sysctl.d/90-safeguard.conf`, `etc/systemd/logind.conf.d/90-safeguard.conf` |

## Honest limitations / must be validated in a VM

* **AppArmor is not enforced.** The profile is complain-only and requires
  VM validation before `aa-enforce`; see `etc/apparmor.d/local/README`.
* **Electron sandbox + mediated launch:** the base unit sets
  `NoNewPrivileges=yes`, `MemoryDenyWriteExecute=yes`,
  `RestrictNamespaces=yes` and `PrivateDevices=yes`. The image hook installs
  `safeguard-policyd.service.d/70-launch-compat.conf`, which disables those four
  settings for the policy service because mediated child applications inherit
  them: V8 needs JIT, Chromium needs user namespaces/setuid `chrome-sandbox`,
  and the browser needs `/dev/dri` and `/dev/snd`. The policy daemon itself is
  still root with a narrow capability set and the catalog it executes is
  root-owned. Verify the Chromium sandbox in a booted VM before release.
* **XFCE panel editing** is not a security boundary. Child Mode has no
  terminal, package manager or alternate browser installed, but a child can
  still add panel launchers for installed binaries. Network and policy
  controls remain authoritative. A locked-down panel is future work.
* **Polkit rule** denies administrative action classes only; it does not block
  ordinary shutdown, lock or power actions.
* `safeguard-policyd` is allowed to write `/etc` and `/home` (needed for
  `useradd`, `chpasswd` and the LightDM drop-in), and has `ProtectHome=no`.
  It is the trusted root service; `/usr`, `/boot`, `/var` outside the state
  directory and the kernel remain read-only under `ProtectSystem=strict`.
* LightDM `Requires=` only the policy service; the broker separately
  `Requires=` the firewall. If nftables fails, the PAM gate still denies every
  child because the `firewall-ok` marker is absent, while the parent keeps a
  graphical repair path. If the session gate binary itself is missing, PAM auth
  fails for everyone except the setup autologin (which uses
  `lightdm-autologin`); this is deliberately fail-closed and covered by the
  recovery documentation.
* `safeguard-selftest.service` writes to `/dev/ttyS0`; on hardware without a
  serial port the unit is still harmless, but QEMU testing should attach one.
* The live ISO requires a persistence volume for accounts/policy to survive a
  reboot. Without it, setup repeats and no installed-system guarantee exists.
* AppArmor wrapper attachment to a shell script has not been tested in a VM.
  Test parent and child sessions separately before enforcement.
* `slick-greeter.conf` uses the shipped Adwaita GTK theme; SafeguardOS branding
  comes from the greeter background and logo, not a bespoke GTK theme.
* LightDM autologin for the random-password setup account is the standard
  Debian live pattern but **must** be boot-tested (including after persistence
  is enabled) before release.

## Validation performed while authoring (no root, no VM)

* All XML parsed with `python3 xml.etree.ElementTree`.
* `catalog.json` parsed with `python3 -m json.tool`.
* Shell helpers checked with `bash -n` (no execution).
* Polkit rule checked with `node --check`.
* Unit files inspected; `systemd-analyze verify` is run by the build pipeline
  where available (missing target binaries cause expected complaints).
* No service, login, firewall or ISO boot was executed in this environment.
