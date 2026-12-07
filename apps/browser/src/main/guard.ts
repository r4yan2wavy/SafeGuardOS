import type { BlockedInfo } from "../../../../shared/src/types";
import { parseDestination } from "../../../../shared/src/navigation";

/** Shape returned by `child.decideWeb`. The service, not the browser, owns matching. */
export interface PolicyDecision {
  allowed: boolean;
  hostname: string;
  displayHost: string;
  reason: string;
  ruleId: string | null;
}

export type DecideFn = (hostname: string, source: string, scheme: string) => Promise<PolicyDecision>;

export type NavigationVerdict =
  | { allowed: true; url: string; hostname: string; displayHost: string }
  | { allowed: false; blocked: BlockedInfo };

export function blockedInfo(reason: string, hostname: string, displayHost: string): BlockedInfo {
  return {
    hostname,
    displayHost,
    reason,
    canRequest: reason === "not_approved" || reason === "subdomain_not_allowed",
  };
}

function displayDestination(rawUrl: string): { hostname: string; displayHost: string } {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (host) return { hostname: host, displayHost: host };
    if (parsed.protocol === "mailto:") {
      return { hostname: "mailto", displayHost: "email link" };
    }
    return { hostname: parsed.protocol.replace(":", ""), displayHost: "unsupported link" };
  } catch {
    return { hostname: "unknown", displayHost: "unsupported link" };
  }
}

/**
 * Parse and authorise one destination. Failures (policy service unavailable,
 * malformed decisions, thrown errors) always deny. This function does not
 * implement allowlist matching — it asks the policy service for each URL.
 */
export async function evaluateNavigation(
  rawUrl: string,
  source: string,
  decide: DecideFn,
): Promise<NavigationVerdict> {
  if (!rawUrl || rawUrl.length > 8192) {
    return { allowed: false, blocked: blockedInfo("invalid_hostname", "unknown", "invalid address") };
  }

  const parsed = parseDestination(rawUrl);
  if (!parsed.ok) {
    const fallback = displayDestination(rawUrl);
    return { allowed: false, blocked: blockedInfo(parsed.reason, fallback.hostname, fallback.displayHost) };
  }

  // SafeguardOS only browses over TLS. Upgrade plain HTTP rather than sending
  // credentials/content unencrypted, and reject non-standard ports (the proxy
  // only permits 443).
  let targetUrl = parsed.url;
  try {
    const target = new URL(parsed.url);
    if (target.protocol === "http:") target.protocol = "https:";
    if (target.port && target.port !== "443") {
      return { allowed: false, blocked: blockedInfo("unsupported_port", parsed.hostname, parsed.hostname) };
    }
    targetUrl = target.toString();
  } catch {
    return { allowed: false, blocked: blockedInfo("invalid_hostname", parsed.hostname, parsed.hostname) };
  }

  try {
    const decision = await decide(parsed.hostname, source, "https");
    if (!decision || decision.allowed !== true) {
      return {
        allowed: false,
        blocked: blockedInfo(
          decision?.reason ?? "not_approved",
          decision?.hostname ?? parsed.hostname,
          decision?.displayHost ?? parsed.hostname,
        ),
      };
    }
    return {
      allowed: true,
      url: targetUrl,
      hostname: decision.hostname || parsed.hostname,
      displayHost: decision.displayHost || parsed.hostname,
    };
  } catch {
    return { allowed: false, blocked: blockedInfo("unavailable", parsed.hostname, parsed.hostname) };
  }
}

export interface SubresourceResult {
  allowed: boolean;
  reason: string;
}

/**
 * Short-lived cache for non-navigation subresources only. Main-frame,
 * redirect and frame navigations bypass this cache entirely.
 */
export class SubresourceDecisionCache {
  private readonly entries = new Map<string, { allowed: boolean; reason: string; expiresAt: number }>();

  constructor(
    private readonly decide: DecideFn,
    private readonly ttlMs: number = 10_000,
    private readonly now: () => number = Date.now,
  ) {}

  async allowed(url: string): Promise<SubresourceResult> {
    let hostname: string;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:") {
        return { allowed: false, reason: parsed.protocol === "http:" ? "insecure" : "unsupported_scheme" };
      }
      if (parsed.port && parsed.port !== "443") {
        return { allowed: false, reason: "unsupported_port" };
      }
      hostname = parsed.hostname.toLowerCase();
    } catch {
      return { allowed: false, reason: "invalid_hostname" };
    }
    if (!hostname) return { allowed: false, reason: "invalid_hostname" };

    const cached = this.entries.get(hostname);
    if (cached && cached.expiresAt > this.now()) {
      return { allowed: cached.allowed, reason: cached.reason };
    }

    try {
      const decision = await this.decide(hostname, "subresource", "https");
      const result = {
        allowed: decision.allowed === true,
        reason: decision.reason ?? (decision.allowed ? "matched_rule" : "not_approved"),
      };
      const ttl = Math.min(Math.max(0, this.ttlMs), 10_000);
      this.entries.set(hostname, { ...result, expiresAt: this.now() + ttl });
      return result;
    } catch {
      return { allowed: false, reason: "unavailable" };
    }
  }

  clear(): void {
    this.entries.clear();
  }
}
