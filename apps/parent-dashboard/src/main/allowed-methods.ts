import type { AdminMethod } from "../ipc-types";

/**
 * The complete set of methods the dashboard main process will forward.
 * Anything else — auth.login, setup.*, internal.*, health.ping — is refused,
 * so a compromised renderer cannot use this bridge to reach unrelated IPC.
 */
export const ADMIN_ALLOWED_METHODS: ReadonlySet<string> = new Set<AdminMethod>([
  "admin.overview",
  "admin.children.list",
  "admin.sites.list",
  "admin.sites.validate",
  "admin.sites.add",
  "admin.sites.update",
  "admin.sites.remove",
  "admin.activity.websites",
  "admin.apps.list",
  "admin.apps.setApproval",
  "admin.schedules.get",
  "admin.schedules.set",
  "admin.schedules.extend",
  "admin.requests.list",
  "admin.requests.decide",
  "admin.lock.get",
  "admin.lock.set",
  "admin.reports.get",
  "admin.events.security",
  "admin.health",
  "admin.backup.export",
  "admin.backup.restore",
  "admin.recovery.issue",
  "auth.changePassword",
]);

export function isAllowedAdminMethod(method: unknown): method is AdminMethod {
  return typeof method === "string" && ADMIN_ALLOWED_METHODS.has(method);
}
