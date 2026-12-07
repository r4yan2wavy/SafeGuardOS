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

contextBridge.exposeInMainWorld("settings", {
  snapshot: () => call("settings:snapshot"),
  setVolume: (value: number) => call("settings:set-volume", { value }),
  setBrightness: (value: number) => call("settings:set-brightness", { value }),
  setDpi: (value: number) => call("settings:set-dpi", { value }),
  setWallpaper: (id: string) => call("settings:set-wallpaper", { id }),
  wallpaperPreview: (id: string) => call("settings:wallpaper-preview", { id }),
  windowControl: (action: "minimise" | "maximise" | "close") => call("settings:window", { action }),
});
