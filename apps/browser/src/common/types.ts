import type {
  AppInfo,
  BlockedInfo,
  ChildStatus,
  ChildSummary,
  MethodName,
  MethodParams,
  MethodResult,
  RequestResult,
  WebsiteTile,
} from "../../../../shared/src/types";

export type Result<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

export type TabMode = "home" | "site" | "blocked" | "error";

export interface TabState {
  id: string;
  title: string;
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  mode: TabMode;
  blocked: BlockedInfo | null;
  error: string | null;
}

export interface BrowserState {
  tabs: TabState[];
  activeId: string | null;
  serviceDown: boolean;
  maximized: boolean;
}

export interface InitData {
  child: ChildSummary;
  state: BrowserState;
}

export interface HomeData {
  child: ChildSummary;
  websites: WebsiteTile[];
  apps: AppInfo[];
}

export type AppEvent =
  | { type: "state"; payload: BrowserState }
  | { type: "notice"; payload: { message: string } };

export interface BrowserBridge {
  request<M extends MethodName>(method: M, params?: MethodParams<M>): Promise<MethodResult<M>>;
  appInfo(): Promise<{ name: string; version: string; role: "browser" }>;
  onEvent(listener: (event: AppEvent) => void): () => void;

  init(): Promise<Result<InitData>>;
  home(): Promise<Result<HomeData>>;
  status(): Promise<Result<ChildStatus>>;
  requestAccess(hostname: string, note: string | null): Promise<Result<RequestResult>>;
  requestStatus(hostname: string): Promise<Result<{ status: "none" | "pending" | "approved" | "denied" }>>;

  navigate(input: string): Promise<Result<null>>;
  newTab(): Promise<Result<null>>;
  closeTab(id: string): Promise<Result<null>>;
  selectTab(id: string): Promise<Result<null>>;
  back(): Promise<Result<null>>;
  forward(): Promise<Result<null>>;
  reload(): Promise<Result<null>>;
  stop(): Promise<Result<null>>;
  showHome(): Promise<Result<null>>;

  setChromeHeight(height: number): Promise<Result<null>>;
  windowControl(action: "minimize" | "maximize" | "close"): Promise<Result<null>>;
}


