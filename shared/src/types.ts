/**
 * SafeguardOS shared domain types.
 *
 * These types are the contract between the privileged policy service
 * (services/policyd, Rust) and every UI. Keep in sync with
 * services/sg-common/src/protocol.rs and docs/IPC_PROTOCOL.md.
 */

export type Role = "parent" | "child" | "setup";
export type SocketRole = "policy" | "admin" | "setup" | "internal";

export interface ChildSummary {
  id: number;
  username: string;
  displayName: string;
  uid: number;
}

export interface WebsiteRule {
  id: string;
  childId: number;
  hostname: string;
  displayHost: string;
  includeSubdomains: boolean;
  enabled: boolean;
  label: string | null;
  category: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface WebsiteTile {
  ruleId: string;
  hostname: string;
  displayHost: string;
  label: string;
  category: string | null;
}

export interface AppInfo {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  approved: boolean;
}

export interface ScheduleWindow {
  weekday: number; // 1 = Monday ... 7 = Sunday
  start: string; // "HH:MM" local wall clock
  end: string; // "HH:MM"; end <= start means the window crosses midnight
}

export interface Schedule {
  childId: number;
  enabled: boolean;
  timezone: string;
  dailyLimitMinutes: number | null;
  windows: ScheduleWindow[];
}

export interface AccessRequest {
  id: number;
  childId: number;
  childUsername: string;
  hostname: string;
  displayHost: string;
  note: string | null;
  status: "pending" | "approved" | "denied";
  requestedAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  resultingRuleId: string | null;
}

export interface ActivityEvent {
  id: number;
  childId: number;
  hostname: string | null;
  displayHost: string | null;
  appId: string | null;
  result: "allowed" | "blocked";
  reason: string;
  source: string;
  createdAt: string;
}

export interface Health {
  policyService: "ok" | "degraded";
  database: "ok" | "error";
  firewall: "ok" | "unknown" | "error";
  broker: "ok" | "unknown" | "down";
  checkedAt: string;
  detail: string | null;
}

export interface LockState {
  locked: boolean;
  reason: string | null;
  updatedAt: string | null;
}

export interface TodayUsage {
  usageSeconds: number;
  limitMinutes: number | null;
  remainingMinutes: number | null;
}

export interface OverviewCounts {
  websites: number;
  apps: number;
  pendingRequests: number;
}

export interface Overview {
  child: ChildSummary | null;
  lock: LockState;
  today: TodayUsage;
  schedule: Schedule | null;
  counts: OverviewCounts;
  recentBlocked: ActivityEvent[];
  recentEvents: ActivityEvent[];
  health: Health;
  setupComplete: boolean;
}

export interface ReportDay {
  date: string; // YYYY-MM-DD local
  usageSeconds: number;
  allowed: number;
  blocked: number;
}

export interface HostReport {
  hostname: string;
  displayHost: string;
  allowed: number;
  blocked: number;
}

export interface AppReport {
  appId: string;
  name: string;
  launches: number;
}

export interface Report {
  days: number;
  daily: ReportDay[];
  topHosts: HostReport[];
  apps: AppReport[];
  totals: {
    usageSeconds: number;
    allowed: number;
    blocked: number;
    launches: number;
  };
}

export interface BackupBundle {
  format: "safeguard-policy-backup";
  version: number;
  exportedAt: string;
  checksum: string;
  data: BackupData;
}

export interface BackupData {
  sites: WebsiteRule[];
  schedules: Schedule[];
  appApprovals: Array<{ childId: number; appId: string; approved: boolean }>;
  locks: Array<{ childId: number; locked: boolean; reason: string | null }>;
  settings: Record<string, string>;
}

export interface LoginResult {
  token: string;
  expiresAt: string;
  username: string;
  displayName: string;
  role: Role;
}

export interface AuthStatus {
  authenticated: boolean;
  username: string | null;
  expiresAt: string | null;
}

export interface ChildStatus {
  child: ChildSummary;
  locked: boolean;
  withinSchedule: boolean;
  scheduleEnabled: boolean;
  usageTodaySeconds: number;
  remainingMinutes: number | null;
  timezone: string;
}

export interface BlockedInfo {
  hostname: string;
  displayHost: string;
  reason: string;
  canRequest: boolean;
}

export interface RequestResult {
  requestId: number;
  status: "pending" | "already_pending" | "already_approved";
}

export interface SiteValidation {
  valid: boolean;
  hostname: string | null;
  displayHost: string | null;
  errors: string[];
  warnings: string[];
}

export interface AppLaunchResult {
  pid: number;
}

export interface BrowserBootstrap {
  child: ChildSummary;
  proxyPort: number;
  websites: WebsiteTile[];
}

export interface SetupStatus {
  complete: boolean;
  parentExists: boolean;
  childExists: boolean;
  parentUsername: string | null;
  childUsername: string | null;
  timezone: string;
  setupAllowed: boolean;
  recoveryAllowed: boolean;
}

export interface SetupConfigureInput {
  timezone: string;
  sites: Array<{ hostname: string; includeSubdomains: boolean; label?: string | null }>;
  approvedAppIds: string[];
  schedule: {
    enabled: boolean;
    dailyLimitMinutes: number | null;
    windows: ScheduleWindow[];
  } | null;
}

export interface SecurityEvent {
  id: number;
  kind: string;
  detail: string;
  createdAt: string;
}

export interface PolicyMethods {
  "health.ping": { params: Record<string, never>; result: { version: string; uptimeSeconds: number; setupComplete: boolean } };
  "child.bootstrap": { params: Record<string, never>; result: BrowserBootstrap };
  "child.home": { params: Record<string, never>; result: { child: ChildSummary; websites: WebsiteTile[]; apps: AppInfo[] } };
  "child.status": { params: Record<string, never>; result: ChildStatus };
  "child.decideWeb": {
    params: { hostname: string; source?: string; scheme?: string };
    result: { allowed: boolean; hostname: string; displayHost: string; reason: string; ruleId: string | null };
  };
  "child.requestAccess": { params: { hostname: string; note?: string | null }; result: RequestResult };
  "child.requestStatus": { params: { hostname: string }; result: { status: "none" | "pending" | "approved" | "denied" } };
  "child.launchApp": {
    params: {
      appId: string;
      display?: string | null;
      xauthority?: string | null;
      dbusAddress?: string | null;
    };
    result: AppLaunchResult;
  };

  "auth.login": { params: { username: string; password: string }; result: LoginResult };
  "auth.logout": { params: Record<string, never>; result: { ok: true } };
  "auth.status": { params: Record<string, never>; result: AuthStatus };
  "auth.changePassword": { params: { currentPassword: string; newPassword: string }; result: { ok: true } };

  "admin.overview": { params: Record<string, never>; result: Overview };
  "admin.children.list": { params: Record<string, never>; result: ChildSummary[] };
  "admin.sites.list": { params: { childId?: number | null; query?: string | null }; result: WebsiteRule[] };
  "admin.sites.validate": { params: { input: string }; result: SiteValidation };
  "admin.sites.add": {
    params: {
      childId: number;
      hostname: string;
      includeSubdomains: boolean;
      label?: string | null;
      category?: string | null;
      enabled?: boolean;
    };
    result: WebsiteRule;
  };
  "admin.sites.update": {
    params: {
      id: string;
      hostname?: string;
      includeSubdomains?: boolean;
      label?: string | null;
      category?: string | null;
      enabled?: boolean;
    };
    result: WebsiteRule;
  };
  "admin.sites.remove": { params: { id: string }; result: { removed: true } };
  "admin.activity.websites": {
    params: { childId?: number | null; result?: "allowed" | "blocked" | null; limit?: number; offset?: number };
    result: { events: ActivityEvent[]; total: number };
  };
  "admin.apps.list": { params: { childId: number }; result: AppInfo[] };
  "admin.apps.setApproval": { params: { childId: number; appId: string; approved: boolean }; result: AppInfo };
  "admin.schedules.get": { params: { childId: number }; result: Schedule };
  "admin.schedules.set": {
    params: {
      childId: number;
      enabled: boolean;
      timezone: string;
      dailyLimitMinutes: number | null;
      windows: ScheduleWindow[];
    };
    result: Schedule;
  };
  "admin.schedules.extend": { params: { childId: number; minutes: number }; result: { extendedUntil: string } };
  "admin.requests.list": { params: { status?: "pending" | "approved" | "denied" | "all" }; result: AccessRequest[] };
  "admin.requests.decide": {
    params: { id: number; approve: boolean; includeSubdomains?: boolean; label?: string | null };
    result: { request: AccessRequest; rule: WebsiteRule | null };
  };
  "admin.lock.get": { params: { childId: number }; result: LockState };
  "admin.lock.set": { params: { childId: number; locked: boolean; reason?: string | null }; result: LockState };
  "admin.reports.get": { params: { days: number }; result: Report };
  "admin.events.security": { params: { limit?: number }; result: SecurityEvent[] };
  "admin.health": { params: Record<string, never>; result: Health };
  "admin.backup.export": { params: Record<string, never>; result: BackupBundle };
  "admin.backup.restore": { params: { bundle: BackupBundle }; result: { restored: true; sites: number; schedules: number } };
  "admin.recovery.issue": { params: { password: string }; result: { code: string } };

  "setup.status": { params: Record<string, never>; result: SetupStatus };
  "setup.catalog": { params: Record<string, never>; result: { apps: AppInfo[] } };
  "setup.parent.create": { params: { username: string; displayName: string; password: string }; result: { ok: true } };
  "setup.child.create": { params: { username: string; displayName: string; password: string }; result: { child: ChildSummary } };
  "setup.configure": { params: SetupConfigureInput; result: { ok: true } };
  "setup.finish": { params: Record<string, never>; result: { complete: true; recoveryCode: string } };
  "setup.recovery": { params: { code: string; newPassword: string }; result: { ok: true } };

  "internal.netDecide": {
    params: { uid: number; hostname: string };
    result: { allowed: boolean; reason: string };
  };
  "internal.sessionCheck": { params: { username: string }; result: { allowed: boolean; reason: string } };
  "internal.sessionStarted": { params: { username: string }; result: { ok: true } };
}

export type MethodName = keyof PolicyMethods & string;
export type MethodParams<M extends MethodName> = PolicyMethods[M]["params"];
export type MethodResult<M extends MethodName> = PolicyMethods[M]["result"];

export interface WireRequest {
  id: string;
  method: MethodName;
  params: unknown;
  token?: string;
}

export interface WireError {
  code: string;
  message: string;
}

export type WireResponse =
  | { id: string; ok: true; result: unknown }
  | { id: string; ok: false; error: WireError };

export interface SafeguardBridge {
  request<M extends MethodName>(method: M, params?: MethodParams<M>): Promise<MethodResult<M>>;
  appInfo(): Promise<{ name: string; version: string; role: "browser" | "dashboard" | "launcher" | "settings" | "setup" }>;
  onEvent(listener: (event: { type: string; payload: unknown }) => void): () => void;
}

declare global {
  interface Window {
    safeguard: SafeguardBridge;
  }
}
