import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  session,
  type IpcMainInvokeEvent,
} from "electron";
import { PolicyClient, PolicyError as PolicyFailure } from "../../../../shared/src/main/policy-client";
import type { ApiErrorShape, DashboardUser, Envelope } from "../ipc-types";
import { isAllowedAdminMethod } from "./allowed-methods";

function policyErrorCode(error: unknown): string | null {
  if (typeof error === "object" && error !== null && typeof (error as { code?: unknown }).code === "string") {
    return (error as { code: string }).code;
  }
  return null;
}

const APP_TITLE = "SafeguardOS Parent Mode";
const isDev = process.env.SG_DEV === "1";
const IDLE_LIMIT_MS = 15 * 60 * 1000;
const MAX_BACKUP_BYTES = 2 * 1024 * 1024;
const MAX_EXPORT_BYTES = 8 * 1024 * 1024;

const policy = new PolicyClient({ socket: "admin", timeoutMs: 12_000 });

let mainWindow: BrowserWindow | null = null;
let currentUser: DashboardUser | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

/* ------------------------------------------------------------------ helpers */

function failure<T>(error: unknown): Envelope<T> {
  return { ok: false, error: toApiError(error) };
}

function toApiError(error: unknown): ApiErrorShape {
  const code = policyErrorCode(error);
  if (code) return { code, message: error instanceof Error ? error.message : "Policy request failed." };
  if (error instanceof Error) return { code: "internal", message: error.message };
  return { code: "internal", message: "An unexpected error occurred." };
}

function rendererUrl(): string {
  return pathToFileURL(path.join(__dirname, "renderer", "index.html")).href;
}

function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  if (!mainWindow || event.sender !== mainWindow.webContents) return false;
  const frame = event.senderFrame;
  if (!frame || frame.parent !== null) return false;
  const url = frame.url;
  const expected = rendererUrl();
  return url === expected || url.startsWith(`${expected}?`) || url.startsWith(`${expected}#`);
}

function sendAuthExpired(): void {
  try {
    mainWindow?.webContents.send("sg:auth-expired");
  } catch {
    // The window may be closing; the session is already cleared.
  }
}

function clearSession(notify: boolean): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  policy.setToken(null);
  currentUser = null;
  if (notify) sendAuthExpired();
}

function armIdleTimer(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (currentUser) clearSession(true);
  }, IDLE_LIMIT_MS);
}

function touchSession(): void {
  if (currentUser) armIdleTimer();
}

function hasLiveSession(): boolean {
  return currentUser !== null && policy.authenticated;
}

function sanitizeFileName(input: string): string {
  const base = path
    .basename(input || "safeguard-policy-backup.json")
    .replace(/[^A-Za-z0-9._-]/g, "-")
    .slice(0, 120);
  return base.toLowerCase().endsWith(".json") ? base : `${base}.json`;
}

function blockDevtools(win: BrowserWindow): void {
  if (isDev) return;
  win.webContents.on("before-input-event", (event, input) => {
    const key = input.key.toLowerCase();
    const modifier = input.control || input.meta;
    const devtoolsShortcut = key === "f12" || (modifier && input.shift && key === "i");
    if (devtoolsShortcut) event.preventDefault();
  });
}

/* -------------------------------------------------------------- main window */

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: "#0a1f38",
    title: APP_TITLE,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: isDev,
      spellcheck: false,
    },
  });

  mainWindow = win;
  win.setMenuBarVisibility(false);
  win.setTitle(APP_TITLE);
  blockDevtools(win);

  win.once("ready-to-show", () => win.show());
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
    clearSession(false);
  });

  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-attach-webview", (event) => event.preventDefault());
  win.webContents.on("will-navigate", (event, url) => {
    if (url !== rendererUrl()) event.preventDefault();
  });

  void win.loadFile(path.join(__dirname, "renderer", "index.html"));
}

/* -------------------------------------------------------------------- IPC */

function registerIpc(): void {
  ipcMain.handle("sg:app-info", (event) => {
    if (!isTrustedSender(event)) return { name: APP_TITLE, version: "0.1.0", role: "dashboard" as const };
    return { name: APP_TITLE, version: app.getVersion(), role: "dashboard" as const };
  });

  ipcMain.handle("sg:login", async (event, username: unknown, password: unknown): Promise<Envelope<DashboardUser>> => {
    if (!isTrustedSender(event)) return failure(new PolicyFailure("forbidden", "Request refused."));
    if (typeof username !== "string" || typeof password !== "string") {
      return failure(new PolicyFailure("invalid_request", "Enter your parent username and password."));
    }
    if (username.length > 64 || password.length > 512) {
      return failure(new PolicyFailure("invalid_request", "The username or password is too long."));
    }
    try {
      const result = await policy.login(username.trim(), password);
      if (result.role !== "parent") {
        policy.setToken(null);
        return failure(new PolicyFailure("not_parent", "This account is not a parent account."));
      }
      currentUser = { username: result.username, displayName: result.displayName, role: "parent" };
      armIdleTimer();
      return { ok: true, value: currentUser };
    } catch (error) {
      return failure(error);
    }
  });

  ipcMain.handle("sg:logout", async (event) => {
    if (!isTrustedSender(event)) return;
    try {
      await policy.logout();
    } catch {
      // The token is cleared locally regardless of whether the service answered.
    }
    clearSession(false);
  });

  ipcMain.handle("sg:auth-status", (event) => {
    if (!isTrustedSender(event)) return { authenticated: false, user: null };
    if (!hasLiveSession()) {
      if (currentUser) clearSession(false);
      return { authenticated: false, user: null };
    }
    return { authenticated: true, user: currentUser };
  });

  ipcMain.handle("sg:reauth", async (event, password: unknown): Promise<Envelope<{ ok: true }>> => {
    if (!isTrustedSender(event)) return failure(new PolicyFailure("forbidden", "Request refused."));
    if (!currentUser) return failure(new PolicyFailure("not_authenticated", "Your session has ended. Sign in again."));
    if (typeof password !== "string" || password.length === 0 || password.length > 512) {
      return failure(new PolicyFailure("invalid_credentials", "Enter your parent password."));
    }
    try {
      const result = await policy.login(currentUser.username, password);
      if (result.role !== "parent") {
        policy.setToken(null);
        currentUser = null;
        return failure(new PolicyFailure("not_parent", "This account is not a parent account."));
      }
      currentUser = { username: result.username, displayName: result.displayName, role: "parent" };
      armIdleTimer();
      return { ok: true, value: { ok: true } };
    } catch (error) {
      return failure(error);
    }
  });

  ipcMain.handle("sg:ping", (event) => {
    if (isTrustedSender(event)) touchSession();
  });

  ipcMain.handle("sg:request", async (event, method: unknown, params: unknown): Promise<Envelope<unknown>> => {
    if (!isTrustedSender(event)) return failure(new PolicyFailure("forbidden", "Request refused."));
    if (!currentUser) return failure(new PolicyFailure("not_authenticated", "Sign in to Parent Mode first."));
    if (!isAllowedAdminMethod(method)) {
      return failure(new PolicyFailure("method_not_allowed", "That operation is not available to the dashboard."));
    }
    try {
      if (JSON.stringify(params ?? {}).length > 512 * 1024) {
        return failure(new PolicyFailure("too_large", "That request is too large."));
      }
    } catch {
      return failure(new PolicyFailure("invalid_request", "That request could not be encoded."));
    }
    touchSession();
    try {
      const value = await policy.request(method, (params ?? {}) as never);
      return { ok: true, value };
    } catch (error) {
      const code = policyErrorCode(error);
      if (code === "not_authenticated" || code === "token_expired") {
        clearSession(true);
      }
      return failure(error);
    }
  });

  ipcMain.handle("sg:export-json", async (event, suggestedName: unknown, content: unknown): Promise<Envelope<{ saved: boolean; path?: string }>> => {
    if (!isTrustedSender(event)) return failure(new PolicyFailure("forbidden", "Request refused."));
    if (!currentUser) return failure(new PolicyFailure("not_authenticated", "Sign in to Parent Mode first."));
    if (typeof content !== "string" || Buffer.byteLength(content, "utf8") > MAX_EXPORT_BYTES) {
      return failure(new PolicyFailure("invalid_request", "That export is too large."));
    }
    const window = mainWindow;
    if (!window) return failure(new PolicyFailure("internal", "The dashboard window is not available."));
    try {
      const result = await dialog.showSaveDialog(window, {
        title: "Export parental-control backup",
        defaultPath: path.join(app.getPath("documents"), sanitizeFileName(String(suggestedName ?? ""))),
        filters: [{ name: "SafeguardOS backup", extensions: ["json"] }],
      });
      if (result.canceled || !result.filePath) return { ok: true, value: { saved: false } };
      await fs.writeFile(result.filePath, content, { encoding: "utf8", mode: 0o600 });
      return { ok: true, value: { saved: true, path: result.filePath } };
    } catch (error) {
      return failure(new PolicyFailure("export_failed", `Could not save the backup: ${(error as Error).message}`));
    }
  });

  ipcMain.handle("sg:read-json", async (event): Promise<Envelope<{ canceled: boolean; fileName?: string; content?: string }>> => {
    if (!isTrustedSender(event)) return failure(new PolicyFailure("forbidden", "Request refused."));
    if (!currentUser) return failure(new PolicyFailure("not_authenticated", "Sign in to Parent Mode first."));
    const window = mainWindow;
    if (!window) return failure(new PolicyFailure("internal", "The dashboard window is not available."));
    try {
      const result = await dialog.showOpenDialog(window, {
        title: "Choose a SafeguardOS backup",
        properties: ["openFile"],
        filters: [{ name: "SafeguardOS backup", extensions: ["json"] }],
      });
      const chosen = result.filePaths[0];
      if (result.canceled || !chosen) return { ok: true, value: { canceled: true } };
      const info = await fs.stat(chosen);
      if (!info.isFile() || info.size > MAX_BACKUP_BYTES) {
        return failure(new PolicyFailure("invalid_backup", "That file is not a valid backup or is too large."));
      }
      const content = await fs.readFile(chosen, "utf8");
      return { ok: true, value: { canceled: false, fileName: path.basename(chosen), content } };
    } catch (error) {
      return failure(new PolicyFailure("read_failed", `Could not read that file: ${(error as Error).message}`));
    }
  });
}

/* -------------------------------------------------------------------- boot */

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  void app.whenReady().then(() => {
    app.setName(APP_TITLE);
    Menu.setApplicationMenu(null);

    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);

    registerIpc();
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    clearSession(false);
    app.quit();
  });
}
