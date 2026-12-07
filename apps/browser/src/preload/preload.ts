/**
 * Narrow, typed bridge between the browser chrome and the main process.
 * Page content never receives this preload.
 */
import { contextBridge, ipcRenderer } from "electron";
import type {
  AppEvent,
  BrowserBridge,
  HomeData,
  InitData,
  Result,
  TabState,
  BrowserState,
} from "../common/types";
import type { ChildStatus, MethodName, MethodParams, MethodResult, RequestResult } from "../../../../shared/src/types";

const api: BrowserBridge = {
  request: <M extends MethodName>(method: M, params?: MethodParams<M>): Promise<MethodResult<M>> =>
    ipcRenderer.invoke("sg:policy", method, params) as Promise<MethodResult<M>>,

  appInfo: () => ipcRenderer.invoke("sg:app-info") as Promise<{ name: string; version: string; role: "browser" }>,

  onEvent: (listener: (event: AppEvent) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: AppEvent) => listener(payload);
    ipcRenderer.on("sg:event", handler);
    return () => ipcRenderer.removeListener("sg:event", handler);
  },

  init: () => ipcRenderer.invoke("sg:init") as Promise<Result<InitData>>,
  home: () => ipcRenderer.invoke("sg:home") as Promise<Result<HomeData>>,
  status: () => ipcRenderer.invoke("sg:status") as Promise<Result<ChildStatus>>,
  requestAccess: (hostname: string, note: string | null) =>
    ipcRenderer.invoke("sg:request-access", hostname, note) as Promise<Result<RequestResult>>,
  requestStatus: (hostname: string) =>
    ipcRenderer.invoke("sg:request-status", hostname) as Promise<
      Result<{ status: "none" | "pending" | "approved" | "denied" }>
    >,

  navigate: (input: string) => ipcRenderer.invoke("sg:navigate", input) as Promise<Result<null>>,
  newTab: () => ipcRenderer.invoke("sg:new-tab") as Promise<Result<null>>,
  closeTab: (id: string) => ipcRenderer.invoke("sg:close-tab", id) as Promise<Result<null>>,
  selectTab: (id: string) => ipcRenderer.invoke("sg:select-tab", id) as Promise<Result<null>>,
  back: () => ipcRenderer.invoke("sg:back") as Promise<Result<null>>,
  forward: () => ipcRenderer.invoke("sg:forward") as Promise<Result<null>>,
  reload: () => ipcRenderer.invoke("sg:reload") as Promise<Result<null>>,
  stop: () => ipcRenderer.invoke("sg:stop") as Promise<Result<null>>,
  showHome: () => ipcRenderer.invoke("sg:show-home") as Promise<Result<null>>,

  setChromeHeight: (height: number) => ipcRenderer.invoke("sg:chrome-height", height) as Promise<Result<null>>,
  windowControl: (action: "minimize" | "maximize" | "close") =>
    ipcRenderer.invoke("sg:window-control", action) as Promise<Result<null>>,
};

// Keep the shared Window.safeguard contract; the browser adds methods on top.
contextBridge.exposeInMainWorld("safeguard", api);

export type BrowserPreloadState = { state: BrowserState; tabs: TabState[] };
