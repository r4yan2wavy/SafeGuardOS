import type { Health, LockState } from "@shared/types";

export type Tone = "neutral" | "success" | "warning" | "danger" | "info";

const REASONS: Record<string, { label: string; tone: Tone }> = {
  matched_rule: { label: "Approved website", tone: "success" },
  matched_subdomain: { label: "Approved subdomain", tone: "success" },
  temp_exception: { label: "Temporary approval", tone: "info" },
  not_approved: { label: "Not approved", tone: "warning" },
  subdomain_not_allowed: { label: "Subdomain not approved", tone: "warning" },
  outside_schedule: { label: "Outside allowed time", tone: "warning" },
  daily_limit: { label: "Daily limit reached", tone: "warning" },
  locked: { label: "Computer locked", tone: "warning" },
  invalid_hostname: { label: "Invalid address", tone: "danger" },
  ip_address: { label: "IP address blocked", tone: "danger" },
  unknown_account: { label: "Unknown account", tone: "danger" },
  service_error: { label: "Policy service error", tone: "danger" },
  unavailable: { label: "Service unavailable", tone: "danger" },
  unknown: { label: "Not approved", tone: "warning" },
};

export function reasonLabel(reason: string): string {
  return REASONS[reason]?.label ?? reason.replace(/_/g, " ");
}

export function reasonTone(reason: string): Tone {
  return REASONS[reason]?.tone ?? "neutral";
}

export function requestStatusTone(status: "pending" | "approved" | "denied"): Tone {
  return status === "pending" ? "warning" : status === "approved" ? "success" : "danger";
}

export function sourceLabel(source: string): string {
  const labels: Record<string, string> = {
    browser: "Safeguard Browser",
    launcher: "Launcher",
    dashboard: "Parent dashboard",
    system: "System",
  };
  return labels[source] ?? source.replace(/_/g, " ");
}

export function healthTone(health: Health | null, serviceUnavailable: boolean): Tone {
  if (serviceUnavailable || !health) return "danger";
  if (health.policyService !== "ok" || health.database !== "ok") return "danger";
  if (health.firewall !== "ok" || health.broker !== "ok") return "warning";
  return "success";
}

export function healthLabel(health: Health | null, serviceUnavailable: boolean): string {
  if (serviceUnavailable) return "Protection unavailable";
  if (!health) return "Checking protection…";
  if (health.policyService !== "ok" || health.database !== "ok") return "Protection degraded";
  if (health.firewall === "unknown" || health.broker === "unknown" || health.broker === "down") {
    return "Protection limited";
  }
  return "Protection active";
}

export function lockLabel(lock: LockState | null): string {
  if (!lock) return "Unknown";
  return lock.locked ? "Locked" : "Unlocked";
}

export function appCategoryTone(category: string): Tone {
  const normalized = category.toLowerCase();
  if (normalized.includes("internet") || normalized.includes("web")) return "info";
  if (normalized.includes("learn") || normalized.includes("educ")) return "success";
  if (normalized.includes("creat") || normalized.includes("art")) return "warning";
  return "neutral";
}

export function reasonDescription(reason: string): string {
  switch (reason) {
    case "subdomain_not_allowed":
      return "The parent approved the main site but not its subdomains.";
    case "not_approved":
      return "No matching website approval exists for this hostname.";
    case "outside_schedule":
      return "The request happened outside an allowed time window.";
    case "daily_limit":
      return "The child's daily usage limit had already been reached.";
    case "locked":
      return "Child Mode was locked by a parent.";
    case "matched_rule":
    case "matched_subdomain":
      return "An active parent approval matched this hostname.";
    default:
      return "SafeguardOS recorded this decision from the local policy engine.";
  }
}
