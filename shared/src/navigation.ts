/**
 * Pure navigation helpers shared by the Safeguard Browser main process, its
 * renderer, and tests. The policy service remains the authority; these helpers
 * normalise input and reject obviously unsupported destinations early.
 */

const SUPPORTED_SCHEMES = new Set(["http:", "https:"]);

export interface ParsedDestination {
  ok: true;
  url: string;
  hostname: string;
  scheme: "http" | "https";
}

export interface DestinationError {
  ok: false;
  reason: string;
  message: string;
}

export function isIpLiteral(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  if (host.includes(":")) return true;
  return false;
}

/** Convert address-bar input into an absolute URL, defaulting to HTTPS. */
export function absolutiseInput(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return trimmed;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  if (/^localhost([:/]|$)/i.test(trimmed)) return `https://${trimmed}`;
  return `https://${trimmed}`;
}

export function parseDestination(input: string): ParsedDestination | DestinationError {
  const absolute = absolutiseInput(input);
  if (!absolute) {
    return { ok: false, reason: "empty", message: "Enter a website address." };
  }
  let url: URL;
  try {
    url = new URL(absolute);
  } catch {
    return { ok: false, reason: "invalid", message: "That doesn't look like a website address." };
  }
  if (!SUPPORTED_SCHEMES.has(url.protocol)) {
    return { ok: false, reason: "unsupported_scheme", message: "Only secure web pages can be opened." };
  }
  if (url.username || url.password) {
    return { ok: false, reason: "invalid", message: "Addresses with sign-in details are not supported." };
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname) {
    return { ok: false, reason: "invalid", message: "That address has no website name." };
  }
  if (isIpLiteral(hostname)) {
    return { ok: false, reason: "ip_address", message: "Direct IP addresses are not approved by SafeguardOS." };
  }
  return {
    ok: true,
    url: url.toString(),
    hostname,
    scheme: url.protocol === "https:" ? "https" : "http",
  };
}

export function friendlyReason(reason: string): string {
  switch (reason) {
    case "not_approved":
    case "subdomain_not_allowed":
      return "This website hasn't been approved yet.";
    case "locked":
      return "The computer is locked by a parent right now.";
    case "outside_schedule":
    case "daily_limit":
      return "Computer time is finished for now.";
    case "invalid_hostname":
    case "ip_address":
      return "This kind of address isn't allowed.";
    case "unavailable":
    case "service_error":
      return "SafeguardOS can't check this website right now, so it stayed blocked.";
    default:
      return "This website hasn't been approved yet.";
  }
}

export function hostFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (!SUPPORTED_SCHEMES.has(parsed.protocol)) return null;
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}
