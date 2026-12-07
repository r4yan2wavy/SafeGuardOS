# SafeguardOS Threat Model

Scope: SafeguardOS 0.1, a single-family computer running the SafeguardOS live
image (or later installed system) with one parent administrator and one or more
child standard accounts.

This is a parental-control system, not a high-assurance prison. It is designed
to make circumvention non-trivial for a child using the computer normally, to
fail closed, and to be honest about what it cannot do. **No claim of being
“bypass-proof” is made anywhere.**

## 1. Assets

- Integrity of the website and application allowlists, schedules, locks and
  approvals.
- Confidentiality and availability of parent credentials and recovery code.
- Integrity of the privileged services, firewall rules, broker and browser.
- Child privacy: destination events must stay minimal and local.
- Availability of a usable computer for the child within the parent's rules.
- Integrity of the boot image and installed system.

## 2. Adversaries and assumptions

| Adversary | Capability | In scope? |
|---|---|---|
| Curious child | standard Linux account, browser, keyboard/mouse, can open any installed app, can try URLs/redirects/new tabs/protocols, can attempt to read files or start services | **Yes** |
| Child with physical access | can power off, plug in USB, enter firmware, boot external media, remove the disk | Partly; cannot be prevented by an ordinary OS, documented |
| Malicious website | controls content on an approved host or an approved host's subresources, tries redirects/popups/downloads/WebRTC/QUIC | **Yes** |
| Malicious or vulnerable approved app | arbitrary network use, tries direct IP/DNS/UDP, tries to disable controls | **Yes** (network and privileges) |
| Local unprivileged process | can connect to sockets, probe files, race, exhaust resources | **Yes** |
| Network attacker | intercepts/modifies traffic, DNS spoofing, captive portal | Partly; TLS validation preserved, destination allowlisting |
| Malicious parent/administrator | root | Out of scope (root is trusted) |
| Supply-chain attacker | compromised package, Electron update, build host | Partly; pinned versions and Debian archive trust, no signing yet |

Assumptions: the Linux kernel and firmware are not compromised; root is trusted;
the parent sets a strong password and keeps the recovery code private; the
system timezone/database is correct; the build host is trusted.

## 3. Trust boundaries

1. **Child session → policy service.** The child can call the policy socket but
   cannot write policy. Requests are validated; the kernel-provided peer UID is
   authoritative; launch is by catalog ID only; no shell interpolation.
2. **Child session → network.** Firewall limits egress to the child's loopback
   broker port. The broker independently asks the policy service for every
   destination; browser cooperation is not required.
3. **Browser content → browser main process.** Site content runs sandboxed with
   context isolation, no Node integration; navigation and permission handlers
   live in the main process and fail closed.
4. **Parent dashboard → policy service.** UI is not a security boundary. Writes
   require a parent UID plus an unexpired token minted from the Linux password;
   destructive operations require a fresh token; the service re-validates every
   field.
5. **Setup wizard → policy service.** Only the `safeguard-setup` UID while setup
   is incomplete (or an armed recovery); account creation is server-side.
6. **System services ↔ root.** Root is trusted; units are hardened and policy
   files are root-owned.

## 4. Threats and mitigations

| Threat | Mitigation | Residual risk |
|---|---|---|
| Child opens an unapproved site directly | default-deny policy; exact/Label-boundary subdomain matching; browser block page | none for hostname allowlisting |
| Similar-looking domain (`notwikipedia.org`) | no substring matching; public-suffix validation; exact match | none |
| External link/redirect from approved page | every navigation re-evaluated; redirects and new tabs checked; broker re-checks every CONNECT | partial pages when subresources are blocked |
| Child opens another browser/network client | no alternate browser/terminal installed; nftables restricts child UID to the broker; broker queries policy per CONNECT | a child who can execute arbitrary installed binaries could use an allowed network path only; AppArmor not yet enforced |
| Child runs `curl` to direct IP/HTTP/DNS/QUIC | all non-proxy egress dropped for child UIDs; broker rejects IP literals, plaintext HTTP and non-443 ports | none for direct paths; approved hostname resolution may point to a shared CDN |
| Child tries to stop/alter services/firewall | no sudo; child not in admin/polkit groups; sockets peer-UID checked; files root-owned | kernel/root compromise |
| Child reads activity database | DB root-owned 0600, service root; child cannot read policy or logs | root/physical access |
| Child guesses parent password | yescrypt Linux hashes; policyd rate limiting for the dashboard; PAM `pam_faillock` (5 failures / 15 min, 15 min lockout) for LightDM, TTY, `su` and `sudo` | weak parent password; recovery code theft; root console with physical access |
| Child accesses parent session via switch user | switch returns to greeter and locks session; parent password required | parent leaves session unlocked (operational) |
| Child changes schedule/clock | child cannot set system time (polkit denied); schedule evaluated server-side | incorrect timezone configured by parent |
| Policy service crashes | browser and broker deny; login gate denies child; parent can still log in and repair | child temporarily sees a blocked computer — intended fail-closed |
| Database corruption/tampering | integrity check at startup; fail closed; validated backups; root-only files | restore requires parent; data loss without backup |
| Malicious approved site | content is untrusted; no page inspection; downloads denied; permissions denied | hostname filtering cannot judge page content |
| Shared hosting/CDN | allowlist is hostname-based; a shared host may serve unrelated content | **documented limitation** |
| Encrypted DNS / VPN / alternate protocols | all child egress except broker port dropped; QUIC/UDP blocked; broker only TLS :443 with SNI match | approved sites using non-HTTP protocols will not work |
| WebRTC/geolocation/camera/mic abuse | browser denies permissions; UFW-style network lock blocks non-proxied UDP; no device permissions granted | browser/renderer compromise could try, but network still restricted |
| Parent dashboard compromised | sandboxed renderer, no token in renderer, fresh auth for destructive ops | parent session malware with parent UID |
| Electron/Chromium CVE | pinned current Electron; updates require image/app update (roadmap) | **no automatic browser security updates in 0.1** |
| Boot from USB / firmware changes | none; documented physical-access limitation | **complete bypass possible with physical access** |
| Unsigned ISO / Secure Boot | 0.1 ISO is unsigned; Secure Boot must be disabled or a MOK enrolled by the parent | boot integrity not attested |
| Child screenshots/photos of screen | outside scope; no monitoring malware is installed | a camera/phone can always capture the screen |
| Parent over-collection | hostname-only events, no content/keystrokes/screenshots, 90-day default retention | parent can export logs; they remain local |

## 5. Explicitly out of scope / residual risks

- **Physical access.** Anyone who can change firmware, disable Secure Boot, boot
  external media or remove the disk can bypass or read the system. Mitigations
  are operational: firmware password, boot-order lock, case lock, disk
  encryption (roadmap), supervised use.
- **Root compromise.** A local privilege-escalation bug in the kernel or a
  privileged service defeats the model.
- **Hostname allowlisting cannot inspect page content.** Approved sites and
  shared/CDN hosts may contain material the parent did not intend, and a page may
  embed allowed third-party hosts if the parent approved them.
- **No TLS interception.** SafeguardOS deliberately does not install a MITM CA.
  It restricts destinations, not content; HTTPS remains end-to-end validated.
- **Protocols.** Non-HTTP(S) traffic from the child is blocked, including QUIC,
  DNS, VPN, SSH, FTP and WebSockets. Some approved sites or apps that require them
  will not work; that is a deliberate fail-closed trade-off.
- **Browser update cadence.** Electron bundles Chromium; 0.1 has no signed update
  channel. A CVE in the bundled runtime remains until an updated image/bundle is
  installed. Do not describe 0.1 as continuously patched.
- **AppArmor in 0.1** ships in complain mode and is not an enforced boundary
  until validated in a VM. See [LIMITATIONS.md](LIMITATIONS.md).
- **No Secure Boot signing.** The ISO is unsigned; firmware trust is not
  established.
- **Live image.** Without a persistence partition, accounts and policies reset on
  reboot; the image is not an installer in 0.1.

## 6. Security claims we will not make

- “Impossible to bypass”, “child-proof”, “unhackable”.
- “Blocks every website” when only hostnames are filtered (shared hosts, IP
  literals are denied, but content on an approved host is not judged).
- “Monitors everything the child does” — the system deliberately does not.
- “Secure Boot verified” or “signed release” — not in 0.1.
- “ISO tested” unless a specific ISO was built and booted in QEMU on a recorded
  build host; the documentation environment cannot do that.
