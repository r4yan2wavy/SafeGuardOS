import type {
  AppInfo,
  BackupBundle,
  ChildSummary,
  MethodName,
  MethodParams,
  MethodResult,
} from "../../../shared/src/types";

export type AdminMethod = Extract<MethodName, `admin.${string}`> | "auth.changePassword";

export interface DashboardUser {
  username: string;
  displayName: string;
  role: "parent";
}

export interface ApiErrorShape {
  code: string;
  message: string;
}

export type Envelope<T> = { ok: true; value: T } | { ok: false; error: ApiErrorShape };

export interface ExportResult {
  saved: boolean;
  path?: string;
}

export interface ReadResult {
  canceled: boolean;
  fileName?: string;
  content?: string;
}

export interface DashboardBridge {
  appInfo(): Promise<{ name: string; version: string; role: "dashboard" }>;
  login(username: string, password: string): Promise<Envelope<DashboardUser>>;
  logout(): Promise<void>;
  authStatus(): Promise<{ authenticated: boolean; user: DashboardUser | null }>;
  reauthenticate(password: string): Promise<Envelope<{ ok: true }>>;
  ping(): Promise<void>;
  request<M extends AdminMethod>(method: M, params?: MethodParams<M>): Promise<Envelope<MethodResult<M>>>;
  exportJson(suggestedName: string, content: string): Promise<Envelope<ExportResult>>;
  readJson(): Promise<Envelope<ReadResult>>;
  onAuthExpired(listener: () => void): () => void;
}

export type ParseBackupResult =
  | { ok: true; bundle: BackupBundle }
  | { ok: false; error: string };

export type { AppInfo, BackupBundle, ChildSummary };
