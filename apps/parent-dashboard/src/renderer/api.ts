import type { MethodParams, MethodResult } from "@shared/types";
import type {
  AdminMethod,
  ApiErrorShape,
  DashboardUser,
  ExportResult,
  ReadResult,
} from "../ipc-types";

declare global {
  interface Window {
    safeguardDashboard: import("../ipc-types").DashboardBridge;
  }
}

export class ApiError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.code = code;
  }
}

export function asApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof Error) return new ApiError("internal", error.message);
  return new ApiError("internal", "An unexpected error occurred.");
}

function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: ApiErrorShape }): T {
  if (!result.ok) throw new ApiError(result.error.code, result.error.message);
  return result.value;
}

export async function request<M extends AdminMethod>(
  method: M,
  params?: MethodParams<M>,
): Promise<MethodResult<M>> {
  const result = await window.safeguardDashboard.request(method, params);
  return unwrap(result) as MethodResult<M>;
}

export const api = {
  request,
  appInfo: () => window.safeguardDashboard.appInfo(),

  async login(username: string, password: string): Promise<DashboardUser> {
    return unwrap(await window.safeguardDashboard.login(username, password));
  },

  async logout(): Promise<void> {
    await window.safeguardDashboard.logout();
  },

  authStatus: () => window.safeguardDashboard.authStatus(),

  async reauthenticate(password: string): Promise<void> {
    unwrap(await window.safeguardDashboard.reauthenticate(password));
  },

  ping: () => window.safeguardDashboard.ping(),

  async exportJson(suggestedName: string, content: string): Promise<ExportResult> {
    return unwrap(await window.safeguardDashboard.exportJson(suggestedName, content));
  },

  async readJson(): Promise<ReadResult> {
    return unwrap(await window.safeguardDashboard.readJson());
  },

  onAuthExpired: (listener: () => void) => window.safeguardDashboard.onAuthExpired(listener),
};

export function friendlyError(error: unknown): string {
  const apiError = asApiError(error);
  switch (apiError.code) {
    case "invalid_credentials":
      return "That password isn't right.";
    case "not_parent":
      return "This account is not a parent account.";
    case "rate_limited":
      return "Too many attempts. Wait a minute before trying again.";
    case "unavailable":
    case "timeout":
      return "SafeguardOS couldn't reach the policy service. Make sure it is running, then try again.";
    case "not_authenticated":
    case "token_expired":
      return "Your Parent Mode session has ended. Sign in again.";
    case "fresh_auth_required":
      return "Please confirm your parent password again to continue.";
    case "invalid_hostname":
      return "That website address isn't valid for SafeguardOS.";
    case "not_found":
      return "That item no longer exists. Refresh the page and try again.";
    case "conflict":
      return "An entry for that website already exists.";
    case "forbidden":
      return "SafeguardOS refused that request.";
    default:
      return apiError.message || "Something went wrong.";
  }
}
