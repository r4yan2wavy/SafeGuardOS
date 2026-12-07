# ADR 0003 — Per-UID egress lock + allowlisting proxy, without TLS interception

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

The central requirement is that an approved website must not implicitly approve
links, redirects or other apps' connections. Browser-only filtering is
insufficient: the child could use another client. DNS filtering is easily
bypassed with DoH, direct IPs or alternative resolvers. A transparent MITM proxy
would allow URL/path inspection but requires installing a certificate authority,
breaks certificate validation guarantees and expands the privacy/security
footprint.

## Decision

Combine three independent layers for child accounts:

1. **nftables per-UID egress lock:** child UIDs may reach only their own loopback
   proxy port; all other IPv4/IPv6 UDP/TCP is dropped. This blocks DNS, QUIC,
   direct IP, VPN and alternate clients.
2. **Allowlisting `CONNECT` proxy (`sg-broker`)** on a per-child port: only
   destination port 443, destination hostname checked against `sg-policyd` for
   the kernel-attributed child UID, private/reserved resolved addresses denied,
   and the TLS SNI must match the requested hostname. Bytes are spliced; TLS is
   never terminated or decrypted.
3. **Browser-level checks** for user experience: each navigation, redirect,
   popup, new tab and unsupported protocol is checked and the blocked page is
   shown. The browser is never trusted to be the only control.

## Alternatives considered

- **DNS filtering:** bypassable via DoH/DoT/direct IP; rejected.
- **MITM with a local CA:** enables URL/content filtering but breaks the “keep
  HTTPS secure” principle, creates a high-value key, and increases privacy scope.
  Rejected for 0.1.
- **Browser proxy only:** bypassable by another client; rejected.
- **IPv4-only firewall:** incomplete; IPv6 would leak. Both families are covered.
- **Transparent TPROXY:** more complex original-destination handling; explicit
  per-child proxy ports keep attribution simple and robust.

## Consequences

- Only HTTPS on port 443 works for the child; plain HTTP is denied (the browser
  uses HTTPS). Non-HTTP protocols and WebSockets are blocked.
- Filtering is hostname-level, not URL/content-level. Shared hosts/CDNs are a
  documented residual risk.
- Approved pages requiring third-party subresources may need explicit support-host
  approvals.
- The broker is a critical fail-closed component: if it or the policy service is
  down, the child has no protected internet. This is intentional.
- No certificate authority is installed; certificate validation remains intact.
- Parent traffic is not restricted by these rules; the parent remains the
  administrator.
