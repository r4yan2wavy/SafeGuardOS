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

contextBridge.exposeInMainWorld("setup", {
  status: () => call("setup:status"),
  catalog: () => call("setup:catalog"),
  createParent: (username: string, displayName: string, password: string) =>
    call("setup:parent", { username, displayName, password }),
  createChild: (username: string, displayName: string, password: string) =>
    call("setup:child", { username, displayName, password }),
  configure: (input: unknown) => call("setup:configure", input),
  finish: () => call("setup:finish"),
  recovery: (code: string, newPassword: string) => call("setup:recovery", { code, newPassword }),
  copyText: (text: string) => call("setup:copy-text", { text }),
  logout: () => call("setup:logout"),
  windowControl: (action: "minimise" | "maximise" | "close") => call("setup:window", { action }),
});
