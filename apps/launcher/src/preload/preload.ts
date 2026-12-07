import { contextBridge, ipcRenderer } from "electron";

type IpcResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

async function call<T>(channel: string, payload?: unknown): Promise<T> {
  const result = (await ipcRenderer.invoke(channel, payload)) as IpcResult<T>;
  if (!result.ok) {
    const error = new Error(result.error.message) as Error & { code?: string };
    error.code = result.error.code;
    throw error;
  }
  return result.data;
}

contextBridge.exposeInMainWorld("safeguard", {
  request: (method: string, params?: unknown) => call("sg:request", { method, params }),
  appInfo: () => call("sg:app-info"),
});

contextBridge.exposeInMainWorld("launcher", {
  launchApp: (appId: string) => call("sg:launch-app", { appId }),
  openWebsite: (hostname: string) => call("sg:open-website", { hostname }),
  requestAccess: (hostname: string, note?: string | null) =>
    call("sg:request-access", { hostname, note: note ?? null }),
  windowControl: (action: "minimise" | "maximise" | "close") => call("sg:window", { action }),
});
