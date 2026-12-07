import { contextBridge, ipcRenderer } from "electron";
import type { DashboardBridge } from "../ipc-types";

const bridge: DashboardBridge = {
  appInfo: () => ipcRenderer.invoke("sg:app-info"),
  login: (username, password) => ipcRenderer.invoke("sg:login", username, password),
  logout: () => ipcRenderer.invoke("sg:logout"),
  authStatus: () => ipcRenderer.invoke("sg:auth-status"),
  reauthenticate: (password) => ipcRenderer.invoke("sg:reauth", password),
  ping: () => ipcRenderer.invoke("sg:ping"),
  request: (method, params) => ipcRenderer.invoke("sg:request", method, params ?? {}),
  exportJson: (suggestedName, content) => ipcRenderer.invoke("sg:export-json", suggestedName, content),
  readJson: () => ipcRenderer.invoke("sg:read-json"),
  onAuthExpired: (listener) => {
    const handler = () => listener();
    ipcRenderer.on("sg:auth-expired", handler);
    return () => {
      ipcRenderer.removeListener("sg:auth-expired", handler);
    };
  },
};

contextBridge.exposeInMainWorld("safeguardDashboard", bridge);
