# Known Limitations

These are deliberate or inherent limits of SafeguardOS 0.1. They must be read
alongside [THREAT_MODEL.md](THREAT_MODEL.md).

## Security and enforcement

1. **Physical access defeats the model.** Firmware changes, boot-order changes,
   external media, disk removal, a root recovery console or hardware keyloggers
   are outside an ordinary OS's control. Use a firmware password, boot-order lock,
   case lock and supervised use. No bypass-proof claim is made.
2. **Hostname allowlisting, not content filtering.** A parent approves a
   hostname. That host may serve any content, may be a shared host or CDN, and may
   embed other approved hosts. SafeguardOS does not inspect page contents or
   decrypted traffic.
3. **No TLS interception by design.** Filtering is based on destination hostname,
   `CONNECT` target and SNI. HTTPS remains end-to-end validated. There is no
   certificate authority installed by SafeguardOS.
4. **Non-HTTP protocols are blocked for the child.** DNS, QUIC/UDP 443, SSH, FTP,
   VPN and WebSocket traffic has no approved path. Some legitimate sites and apps
   will not work; this is a fail-closed trade-off, not a bug to “fix” casually.
5. **Subresource blocking can break pages.** Approved pages referencing
   unapproved image/CDN hosts render partially until the parent explicitly adds
   those hosts. Automatic extension is intentionally not done.
6. **Direct IP connections are always denied.** Sites reachable only by IP, and
   tools that need direct IP, do not work for the child.
7. **AppArmor is not enforced in 0.1.** The profile ships in complain mode. The
   account model, mediated launcher, absence of package tools/terminals and
   network lock remain active; AppArmor becomes an enforced layer only after VM
   validation.
8. **No secure boot or release signing.** The ISO is unsigned. Secure Boot must be
   disabled or manually trusted with a MOK. Image integrity is not attested.
9. **Browser runtime updates are image updates.** Electron bundles Chromium.
   There is no signed auto-update channel in 0.1; a Chromium/Electron CVE remains
   until the parent installs an updated image/bundle.
10. **Parent session compromise is administrator compromise.** Malware running as
    the parent can alter policy; root is trusted.
11. **Denial of service is possible.** A child can fill the disk, crash a session
    or exhaust resources within their own account. The system is designed to fail
    closed, not to stay available under abuse.
12. **Clock/timezone dependence.** Schedules depend on correct system time and
    timezone configuration. The child cannot set the clock; the parent must.
13. **Shared-machine threat.** Anyone who knows a parent password is a parent.

## Product and platform

1. **Live-only in 0.1.** No installer and no automatic partitioning. Accounts and
   policy require a persistence partition and do not survive a reboot otherwise.
   Persistence is not encrypted.
2. **x86-64 only** in 0.1; UEFI and legacy BIOS are targeted, Secure Boot is not
   signed. No ARM, no unusual storage/RAID, no guaranteed Wi-Fi firmware.
3. **Hardware is untested.** No laptop or desktop model has been validated. The
   image uses Debian firmware and mainstream drivers only.
4. **Application catalog is fixed at image build time.** Parents can approve or
   block catalog entries; they cannot install arbitrary software from the
   dashboard. A signed bundle flow is roadmap 0.2.
5. **Browser features are intentionally limited.** No extensions, no devtools in
   production, no unrestricted settings, no downloads in 0.1, no external protocol
   handlers, no WebSockets. Some modern sites will not function fully.
6. **Reports are approximate.** Usage comes from logind sessions; application
   duration is not measured (launch counts only). Days are local-time days and
   may not align with arbitrary parental expectations around midnight/DST.
7. **Dashboard/parent UI is local-only.** There is no remote dashboard or phone
   app by design. The parent must be at the machine (or use administrative access)
   to change policy.
8. **No cloud backup/sync.** Backups are local JSON exports; losing the disk means
   losing policy unless the parent exported a backup.
9. **Application approval is launcher-enforced in 0.1.** A child can start an
   installed local binary outside the launcher; AppArmor is in complain mode
   until VM validation. This does not bypass the network lock.

10. **Recovery requires the recovery code or physical administrator access.**
   Losing both means the data cannot be recovered by design; there is no vendor
   backdoor.
10. **Localization is not complete.** 0.1 is English-first; translations are a
    roadmap item.
11. **UI and boot integration are unverified in this environment.** The cloud
    sandbox cannot boot the ISO; claims about the greeter, panel, browser rendering
    and boot splash must be validated in QEMU before release.

## Honesty requirements

Documentation, release notes and marketing must not describe SafeguardOS as
“unhackable”, “impossible to bypass”, “content filtering”, “monitoring everything
your child does”, “Secure Boot verified”, or “ISO tested” without the specific
evidence. Where a control is only intended (e.g. AppArmor enforce mode), say so.
