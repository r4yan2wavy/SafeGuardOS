import { describe, expect, it } from "vitest";
import { evaluateNavigation, SubresourceDecisionCache, type DecideFn } from "./guard";

function decider(allowedHosts: string[], calls: Array<{ hostname: string; source: string; scheme: string }> = []): DecideFn {
  return async (hostname, source, scheme) => {
    calls.push({ hostname, source, scheme });
    const allowed = allowedHosts.includes(hostname);
    return {
      allowed,
      hostname,
      displayHost: hostname,
      reason: allowed ? "matched_rule" : "not_approved",
      ruleId: allowed ? "rule-1" : null,
    };
  };
}

describe("evaluateNavigation", () => {
  it("allows an approved destination", async () => {
    const verdict = await evaluateNavigation("https://wikipedia.org/wiki/Main_Page", "address", decider(["wikipedia.org"]));
    expect(verdict.allowed).toBe(true);
    if (verdict.allowed) expect(verdict.hostname).toBe("wikipedia.org");
  });

  it("upgrades plain HTTP to HTTPS before loading", async () => {
    const calls: Array<{ hostname: string; source: string; scheme: string }> = [];
    const verdict = await evaluateNavigation("http://wikipedia.org/wiki", "address", decider(["wikipedia.org"], calls));
    expect(verdict.allowed).toBe(true);
    if (verdict.allowed) expect(verdict.url.startsWith("https://")).toBe(true);
    expect(calls[0]?.scheme).toBe("https");
  });

  it("denies non-standard ports instead of tunnelling them", async () => {
    const calls: Array<{ hostname: string; source: string; scheme: string }> = [];
    const verdict = await evaluateNavigation("https://wikipedia.org:8443/", "address", decider(["wikipedia.org"], calls));
    expect(verdict.allowed).toBe(false);
    if (!verdict.allowed) expect(verdict.blocked.reason).toBe("unsupported_port");
    expect(calls).toHaveLength(0);
  });

  it("checks subframe destinations independently", async () => {
    const calls: Array<{ hostname: string; source: string; scheme: string }> = [];
    const verdict = await evaluateNavigation("https://embed.example.net/frame", "frame", decider([], calls));
    expect(verdict.allowed).toBe(false);
    expect(calls[0]?.source).toBe("frame");
  });

  it("blocks an unapproved destination and keeps the request hostname", async () => {
    const verdict = await evaluateNavigation("https://example.com/", "address", decider(["wikipedia.org"]));
    expect(verdict.allowed).toBe(false);
    if (!verdict.allowed) {
      expect(verdict.blocked.reason).toBe("not_approved");
      expect(verdict.blocked.canRequest).toBe(true);
      expect(verdict.blocked.hostname).toBe("example.com");
    }
  });

  it("normalises case and trailing dots for the decision", async () => {
    const calls: Array<{ hostname: string; source: string; scheme: string }> = [];
    const verdict = await evaluateNavigation("HTTPS://Wikipedia.ORG./wiki", "address", decider(["wikipedia.org"], calls));
    expect(verdict.allowed).toBe(true);
    expect(calls[0]?.hostname).toBe("wikipedia.org");
  });

  it("checks a redirect destination independently instead of trusting the source host", async () => {
    const calls: Array<{ hostname: string; source: string; scheme: string }> = [];
    const verdict = await evaluateNavigation(
      "https://tracking.example.net/landing",
      "redirect",
      decider(["wikipedia.org"], calls),
    );
    expect(verdict.allowed).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.hostname).toBe("tracking.example.net");
    expect(calls[0]?.source).toBe("redirect");
  });

  it("checks a window.open destination independently and marks its source", async () => {
    const calls: Array<{ hostname: string; source: string; scheme: string }> = [];
    const verdict = await evaluateNavigation("https://example.org/", "window.open", decider([], calls));
    expect(verdict.allowed).toBe(false);
    expect(calls[0]?.hostname).toBe("example.org");
    expect(calls[0]?.source).toBe("window.open");
  });

  it("denies unsupported protocols without asking for a decision", async () => {
    const calls: Array<{ hostname: string; source: string; scheme: string }> = [];
    const verdict = await evaluateNavigation("mailto:parent@example.com", "link", decider([], calls));
    expect(verdict.allowed).toBe(false);
    if (!verdict.allowed) expect(verdict.blocked.reason).toBe("unsupported_scheme");
    expect(calls).toHaveLength(0);
  });

  it("denies direct IP navigation", async () => {
    const calls: Array<{ hostname: string; source: string; scheme: string }> = [];
    const verdict = await evaluateNavigation("https://127.0.0.1/admin", "address", decider([], calls));
    expect(verdict.allowed).toBe(false);
    if (!verdict.allowed) expect(verdict.blocked.reason).toBe("ip_address");
    expect(calls).toHaveLength(0);
  });

  it("denies when the policy service fails (fail closed)", async () => {
    const failing: DecideFn = async () => {
      throw new Error("socket unavailable");
    };
    const verdict = await evaluateNavigation("https://wikipedia.org", "address", failing);
    expect(verdict.allowed).toBe(false);
    if (!verdict.allowed) expect(verdict.blocked.reason).toBe("unavailable");
  });
});

describe("SubresourceDecisionCache", () => {
  it("allows an approved subresource host", async () => {
    const cache = new SubresourceDecisionCache(decider(["upload.wikimedia.org"]));
    await expect(cache.allowed("https://upload.wikimedia.org/a.png")).resolves.toEqual({
      allowed: true,
      reason: "matched_rule",
    });
  });

  it("denies an unapproved subresource host", async () => {
    const cache = new SubresourceDecisionCache(decider([]));
    await expect(cache.allowed("https://ads.example.com/a.js")).resolves.toEqual({
      allowed: false,
      reason: "not_approved",
    });
  });

  it("caches only briefly and expires after the TTL", async () => {
    let clock = 0;
    const calls: string[] = [];
    const decide: DecideFn = async (hostname) => {
      calls.push(hostname);
      return { allowed: true, hostname, displayHost: hostname, reason: "matched_rule", ruleId: null };
    };
    const cache = new SubresourceDecisionCache(decide, 10_000, () => clock);
    await cache.allowed("https://cdn.example.org/app.js");
    await cache.allowed("https://cdn.example.org/app.js");
    expect(calls).toHaveLength(1);
    clock = 10_001;
    await cache.allowed("https://cdn.example.org/app.js");
    expect(calls).toHaveLength(2);
  });

  it("caches per hostname rather than globally", async () => {
    const calls: string[] = [];
    const decide: DecideFn = async (hostname) => {
      calls.push(hostname);
      return {
        allowed: hostname === "a.example.com",
        hostname,
        displayHost: hostname,
        reason: hostname === "a.example.com" ? "matched_rule" : "not_approved",
        ruleId: null,
      };
    };
    const cache = new SubresourceDecisionCache(decide);
    await cache.allowed("https://a.example.com/x");
    await cache.allowed("https://b.example.com/x");
    expect(calls).toEqual(["a.example.com", "b.example.com"]);
  });

  it("denies plaintext subresources", async () => {
    const cache = new SubresourceDecisionCache(decider(["cdn.example.org"]));
    await expect(cache.allowed("http://cdn.example.org/a.js")).resolves.toEqual({
      allowed: false,
      reason: "insecure",
    });
  });

  it("denies non-standard subresource ports", async () => {
    const cache = new SubresourceDecisionCache(decider(["cdn.example.org"]));
    await expect(cache.allowed("https://cdn.example.org:8443/a.js")).resolves.toEqual({
      allowed: false,
      reason: "unsupported_port",
    });
  });

  it("drops unsupported subresource schemes without a policy call", async () => {
    const decide = decider([]);
    const cache = new SubresourceDecisionCache(decide);
    await expect(cache.allowed("ws://example.com/socket")).resolves.toEqual({
      allowed: false,
      reason: "unsupported_scheme",
    });
  });

  it("fails closed when the policy call throws", async () => {
    const failing: DecideFn = async () => {
      throw new Error("unavailable");
    };
    const cache = new SubresourceDecisionCache(failing);
    await expect(cache.allowed("https://cdn.example.org/a.js")).resolves.toEqual({
      allowed: false,
      reason: "unavailable",
    });
  });
});
