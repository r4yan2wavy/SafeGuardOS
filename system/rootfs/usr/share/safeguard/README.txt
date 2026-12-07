SafeguardOS 0.1 — on-system notes
=================================

What this is
------------
SafeguardOS is a Debian-based Linux system for shared family computers. The
child gets an ordinary desktop with a managed browser and parent-approved
applications. A parent can sign in separately to change website and app
permissions, schedules and locks.

Policy and data locations
-------------------------
  /var/lib/safeguard/policy.db   SQLite policy database (root-only, mode 0600)
  /var/lib/safeguard             state directory (root-only)
  /run/safeguard/net.json        child UID -> loopback broker port mapping
  /run/safeguard/safeguard.nft   rendered nftables ruleset
  /etc/safeguard/child-users     names subject to fail-closed session gates
  /etc/lightdm/lightdm.conf.d/   login configuration (setup autologin drop-in)
  /usr/share/safeguard/catalog.json  root-owned application catalog

Local IPC
---------
The policy service listens only on Unix sockets in /run/safeguard:
  policy.sock    child applications (0660 root:safeguard-child)
  admin.sock     parent dashboard (0660 root:safeguard-admin)
  setup.sock     first-run wizard (0660 root:safeguard-setup)
  internal.sock  broker and session gate (0660 root:safeguard-broker)

Each connection is authenticated with kernel-supplied SO_PEERCRED. There is
no privileged TCP listener and no cloud account.

Network enforcement (short version)
-----------------------------------
For every child UID, nftables drops all outgoing traffic except that child's
dedicated loopback broker port. The broker accepts HTTPS CONNECT requests,
checks the destination hostname against the policy service and then connects
upstream. Plain HTTP, QUIC/UDP, DNS, VPNs and direct IP connections are denied
for child accounts. A failure of the policy service denies access. HTTPS is
not intercepted or decrypted and normal certificate validation remains on.

Privacy
-------
Stored activity is limited to hostnames, source application, allow/block
result, reason and timestamp. There are no keystroke logs, screenshots,
microphone or camera recordings, password collection or message interception.
Reports are generated locally. Nothing is uploaded to a service. Retention is
bounded by the policy service (90 days by default).

Account model
-------------
Parent is a real administrator in the safeguard-admin group with sudo. Each
child is a standard Linux account in safeguard-child, with no sudo and no
access to the policy database or sockets. Switching users returns to the
login screen; the parent must authenticate there. The first-run setup account
is locked once setup finishes.

Known limitations
-----------------
* Hostname allowlisting cannot make every page on a shared/CDN domain safe,
  and it cannot inspect encrypted URLs or page content.
* Physical access, firmware changes, external boot media and hardware attacks
  are outside the system's control. Use a firmware password and physical
  security if they matter to you.
* The AppArmor child-session profile ships in complain mode pending VM
  validation and is not an enforced boundary in 0.1.
* The browser is Electron/Chromium; its security updates require updating the
  SafeguardOS image or application bundle.
* The live ISO needs a persistence volume to retain accounts and policy
  between reboots; a disk installer is planned for a later release.

Do not describe SafeguardOS as impossible to bypass. It provides layered,
honest parental controls, not a guarantee against a determined person with
physical access.
