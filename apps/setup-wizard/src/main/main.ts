import { spawn } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, clipboard, ipcMain, Menu, session } from "electron";
import { PolicyClient } from "../../../../shared/src/main/policy-client";
import type { ScheduleWindow, SetupConfigureInput } from "../../../../shared/src/types";

const DEV = process.env.SG_DEV === "1";
const rendererFile = path.join(__dirname, "renderer", "index.html");
const preloadFile = path.join(__dirname, "preload.cjs");
const rendererUrl = pathToFileURL(rendererFile).toString();
const policy = new PolicyClient({ socket: "setup" });

let mainWindow: BrowserWindow | null = null;
let allowWindowClose = false;

async function logoutSession(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn("xfce4-session-logout", ["--logout"], {
      detached: true,
      stdio: "ignore",
      env: process.env,
    });
    child.once("error", (error: NodeJS.ErrnoException) => {
      reject(
        new Error(
          error.code === "ENOENT"
            ? "The desktop log-out command is unavailable. Use the desktop's Log Out button."
            : "SafeguardOS could not sign out automatically.",
        ),
      );
    });
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

type IpcResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

function failure(code: string, message: string): { ok: false; error: { code: string; message: string } } {
  return { ok: false, error: { code, message } };
}

function errorDetails(error: unknown): { code: string; message: string } {
  if (error && typeof error === "object" && "code" in error && "message" in error) {
    return { code: String((error as { code: unknown }).code), message: String((error as { message: unknown }).message) };
  }
  return { code: "internal", message: "Setup could not complete that step." };
}

function trustedSender(event: Electron.IpcMainInvokeEvent): boolean {
  const sender = event.senderFrame?.url ?? "";
  if (sender === rendererUrl) return true;
  if (DEV && /^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(sender)) return true;
  return false;
}

async function guard<T>(event: Electron.IpcMainInvokeEvent, action: () => Promise<T>): Promise<IpcResult<T>> {
  if (!trustedSender(event)) return failure("forbidden", "Request rejected.");
  try {
    return { ok: true, data: await action() };
  } catch (error) {
    return { ok: false, error: errorDetails(error) };
  }
}

function readText(value: unknown, field: string, min: number, max: number, trim = false): string {
  if (typeof value !== "string") throw new Error(`${field} is missing.`);
  const text = trim ? value.trim() : value;
  if (text.length < min || text.length > max) throw new Error(`${field} is not valid.`);
  return text;
}

function readUsername(value: unknown): string {
  const username = readText(value, "Username", 3, 32, true);
  if (!/^[a-z][a-z0-9_-]{2,31}$/.test(username)) throw new Error("That username is not valid.");
  return username;
}

function readDisplayName(value: unknown): string {
  const name = readText(value, "Display name", 1, 60, true);
  if (/[\r\n\t]/.test(name)) throw new Error("Display names cannot contain line breaks.");
  return name;
}

function readPassword(value: unknown): string {
  const password = readText(value, "Password", 8, 200);
  if (/[\u0000\r\n]/.test(password)) throw new Error("Passwords cannot contain line breaks.");
  return password;
}

function readConfigure(value: unknown): SetupConfigureInput {
  if (!value || typeof value !== "object") throw new Error("Setup configuration is missing.");
  const input = value as Record<string, unknown>;
  const timezone = readText(input.timezone, "Time zone", 1, 64, true);

  if (!Array.isArray(input.sites) || input.sites.length > 100) throw new Error("Too many websites for setup.");
  const sites = input.sites.map((entry) => {
    if (!entry || typeof entry !== "object") throw new Error("A website entry is invalid.");
    const site = entry as Record<string, unknown>;
    const hostname = readText(site.hostname, "Website address", 3, 253, true);
    if (typeof site.includeSubdomains !== "boolean") throw new Error("A website entry is invalid.");
    const label =
      site.label === undefined || site.label === null
        ? null
        : readText(site.label, "Website label", 1, 80, true);
    return { hostname, includeSubdomains: site.includeSubdomains, label };
  });

  if (!Array.isArray(input.approvedAppIds) || input.approvedAppIds.length > 500) {
    throw new Error("The application selection is invalid.");
  }
  const approvedAppIds = input.approvedAppIds.map((id) => {
    if (typeof id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id)) {
      throw new Error("An application selection is invalid.");
    }
    return id;
  });

  let schedule: SetupConfigureInput["schedule"] = null;
  if (input.schedule !== null) {
    if (!input.schedule || typeof input.schedule !== "object") throw new Error("The schedule is invalid.");
    const raw = input.schedule as Record<string, unknown>;
    if (typeof raw.enabled !== "boolean") throw new Error("The schedule is invalid.");
    let dailyLimitMinutes: number | null = null;
    if (raw.dailyLimitMinutes !== null) {
      if (
        typeof raw.dailyLimitMinutes !== "number" ||
        !Number.isInteger(raw.dailyLimitMinutes) ||
        raw.dailyLimitMinutes < 15 ||
        raw.dailyLimitMinutes > 1440
      ) {
        throw new Error("The daily limit must be between 15 and 1440 minutes.");
      }
      dailyLimitMinutes = raw.dailyLimitMinutes;
    }
    if (!Array.isArray(raw.windows) || raw.windows.length > 50) throw new Error("The schedule is invalid.");
    const windows: ScheduleWindow[] = raw.windows.map((entry) => {
      if (!entry || typeof entry !== "object") throw new Error("A schedule window is invalid.");
      const window = entry as Record<string, unknown>;
      const weekday = window.weekday;
      if (typeof weekday !== "number" || !Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
        throw new Error("A schedule window has an invalid day.");
      }
      const start = readText(window.start, "Start time", 5, 5);
      const end = readText(window.end, "End time", 5, 5);
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end)) {
        throw new Error("Schedule times must use 24-hour HH:MM format.");
      }
      return { weekday, start, end };
    });
    schedule = { enabled: raw.enabled, dailyLimitMinutes, windows };
  }

  return { timezone, sites, approvedAppIds, schedule };
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1060,
    height: 760,
    minWidth: 900,
    minHeight: 640,
    frame: false,
    show: false,
    backgroundColor: "#0a1f38",
    title: "SafeguardOS Setup",
    webPreferences: {
      preload: preloadFile,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      devTools: DEV,
      spellcheck: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(rendererFile);
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("close", (event) => {
    if (allowWindowClose) return;
    event.preventDefault();
    void logoutSession()
      .catch(() => undefined)
      .finally(() => {
        allowWindowClose = true;
        mainWindow?.close();
      });
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (url !== rendererUrl) event.preventDefault();
  });
  mainWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());
  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (DEV) return;
    if (input.key === "F12" || (input.control && input.shift && input.key.toLowerCase() === "i")) {
      event.preventDefault();
    }
  });
}

app.name = "SafeguardOS Setup";

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    session.defaultSession.setSpellCheckerEnabled(false);

    ipcMain.handle("setup:status", (event) => guard(event, () => policy.request("setup.status", {})));
    ipcMain.handle("setup:catalog", (event) => guard(event, () => policy.request("setup.catalog", {})));

    ipcMain.handle("setup:parent", (event, payload: unknown) =>
      guard(event, () => {
        if (!payload || typeof payload !== "object") throw new Error("Parent details are missing.");
        const data = payload as Record<string, unknown>;
        const password = readPassword(data.password);
        if (password.length < 12) throw new Error("Use at least 12 characters for the parent password.");
        return policy.request("setup.parent.create", {
          username: readUsername(data.username),
          displayName: readDisplayName(data.displayName),
          password,
        });
      }),
    );

    ipcMain.handle("setup:child", (event, payload: unknown) =>
      guard(event, () => {
        if (!payload || typeof payload !== "object") throw new Error("Child details are missing.");
        const data = payload as Record<string, unknown>;
        return policy.request("setup.child.create", {
          username: readUsername(data.username),
          displayName: readDisplayName(data.displayName),
          password: readPassword(data.password),
        });
      }),
    );

    ipcMain.handle("setup:configure", (event, payload: unknown) =>
      guard(event, () => policy.request("setup.configure", readConfigure(payload))),
    );

    ipcMain.handle("setup:finish", (event) => guard(event, () => policy.request("setup.finish", {})));

    ipcMain.handle("setup:recovery", (event, payload: unknown) =>
      guard(event, () => {
        if (!payload || typeof payload !== "object") throw new Error("Recovery details are missing.");
        const data = payload as Record<string, unknown>;
        const code = readText(data.code, "Recovery code", 4, 128, true);
        const newPassword = readPassword(data.newPassword);
        if (newPassword.length < 12) throw new Error("Use at least 12 characters for the new parent password.");
        return policy.request("setup.recovery", { code, newPassword });
      }),
    );

    ipcMain.handle("setup:copy-text", (event, payload: unknown) =>
      guard(event, async () => {
        const text = payload && typeof payload === "object" ? (payload as { text?: unknown }).text : null;
        if (typeof text !== "string") throw new Error("Nothing to copy.");
        if (text.length < 1 || text.length > 4000) throw new Error("That text is too long to copy.");
        clipboard.writeText(text);
        return { copied: true };
      }),
    );

    ipcMain.handle("setup:logout", (event) =>
      guard(event, async () => {
        allowWindowClose = true;
        await logoutSession();
        return { ok: true };
      }),
    );

    ipcMain.handle("setup:window", (event, payload: unknown) =>
      guard(event, async () => {
        if (!mainWindow) throw new Error("Window unavailable.");
        const action = payload && typeof payload === "object" ? (payload as { action?: unknown }).action : null;
        switch (action) {
          case "minimise":
            mainWindow.minimize();
            break;
          case "maximise":
            if (mainWindow.isMaximized()) mainWindow.unmaximize();
            else mainWindow.maximize();
            break;
          case "close":
            mainWindow.close();
            break;
          default:
            throw new Error("Unknown window action.");
        }
        return { ok: true };
      }),
    );

    ipcMain.handle("sg:app-info", (event) =>
      guard(event, async () => ({ name: "SafeguardOS Setup", version: app.getVersion(), role: "setup" as const })),
    );

    createWindow();
  });

  app.on("window-all-closed", () => app.quit());
  app.on("activate", () => {
    if (mainWindow === null) createWindow();
  });
}
