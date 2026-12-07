import { spawn } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, ipcMain, Menu, session } from "electron";
import { PolicyClient } from "../../../../shared/src/main/policy-client";
import { parseDestination } from "../../../../shared/src/navigation";
import type { MethodName, MethodParams, MethodResult } from "../../../../shared/src/types";

const DEV = process.env.SG_DEV === "1";
const rendererFile = path.join(__dirname, "renderer", "index.html");
const preloadFile = path.join(__dirname, "preload.cjs");
const rendererUrl = pathToFileURL(rendererFile).toString();
const browserBinary = process.env.SG_BROWSER_BIN?.trim() || "/usr/bin/sg-browser";
const policy = new PolicyClient({ socket: "policy" });

const ALLOWED_METHODS = new Set<MethodName>([
  "child.bootstrap",
  "child.home",
  "child.status",
  "child.requestAccess",
  "child.requestStatus",
]);

type IpcResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

let mainWindow: BrowserWindow | null = null;

function failure(code: string, message: string): { ok: false; error: { code: string; message: string } } {
  return { ok: false, error: { code, message } };
}

function errorDetails(error: unknown): { code: string; message: string } {
  if (error && typeof error === "object" && "code" in error && "message" in error) {
    return { code: String((error as { code: unknown }).code), message: String((error as { message: unknown }).message) };
  }
  return { code: "internal", message: "SafeguardOS could not complete that request." };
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

function clampText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return null;
  return trimmed;
}

async function launchBrowser(hostname: string): Promise<void> {
  const parsed = parseDestination(hostname);
  if (!parsed.ok) throw new Error(parsed.message);
  const url = `https://${parsed.hostname}/`;
  await new Promise<void>((resolve, reject) => {
    const child = spawn(browserBinary, [url], {
      detached: true,
      stdio: "ignore",
      env: process.env,
    });
    child.once("error", (error: NodeJS.ErrnoException) => {
      reject(
        new Error(
          error.code === "ENOENT"
            ? "The Safeguard Browser is not installed."
            : "The Safeguard Browser could not be opened.",
        ),
      );
    });
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 880,
    minHeight: 620,
    frame: false,
    show: false,
    backgroundColor: "#0a1f38",
    title: "SafeguardOS",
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
    const key = input.key.toLowerCase();
    if (input.key === "F12" || (input.control && input.shift && key === "i")) {
      event.preventDefault();
    }
  });
}

app.name = "SafeguardOS Home";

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

    ipcMain.handle("sg:app-info", (event) =>
      guard(event, async () => ({
        name: "SafeguardOS Home",
        version: app.getVersion(),
        role: "launcher" as const,
      })),
    );

    ipcMain.handle("sg:request", (event, payload: unknown) =>
      guard(event, async () => {
        if (!payload || typeof payload !== "object") throw new Error("Invalid request.");
        const { method, params } = payload as { method?: unknown; params?: unknown };
        if (typeof method !== "string" || !ALLOWED_METHODS.has(method as MethodName)) {
          throw new Error("That request is not available here.");
        }
        const typed = method as MethodName;
        return policy.request(typed, (params ?? {}) as MethodParams<typeof typed>) as Promise<MethodResult<typeof typed>>;
      }),
    );

    ipcMain.handle("sg:launch-app", (event, payload: unknown) =>
      guard(event, async () => {
        const appId = payload && typeof payload === "object" ? (payload as { appId?: unknown }).appId : null;
        if (typeof appId !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(appId)) {
          throw new Error("Unknown application.");
        }
        return policy.request("child.launchApp", {
          appId,
          display: process.env.DISPLAY ?? null,
          xauthority: process.env.XAUTHORITY ?? null,
          dbusAddress: process.env.DBUS_SESSION_BUS_ADDRESS ?? null,
        });
      }),
    );

    ipcMain.handle("sg:open-website", (event, payload: unknown) =>
      guard(event, async () => {
        const hostname =
          payload && typeof payload === "object" ? (payload as { hostname?: unknown }).hostname : null;
        const clean = clampText(hostname, 253);
        if (!clean) throw new Error("That website address is not valid.");
        await launchBrowser(clean);
        return { opened: true };
      }),
    );

    ipcMain.handle("sg:request-access", (event, payload: unknown) =>
      guard(event, async () => {
        if (!payload || typeof payload !== "object") throw new Error("Invalid request.");
        const { hostname, note } = payload as { hostname?: unknown; note?: unknown };
        const cleanHost = clampText(hostname, 253);
        if (!cleanHost) throw new Error("Enter a website address.");
        const parsed = parseDestination(cleanHost);
        if (!parsed.ok) throw new Error(parsed.message);
        const cleanNote = note === undefined || note === null || note === "" ? null : clampText(note, 200);
        if (note && cleanNote === null) throw new Error("Keep your note under 200 characters.");
        return policy.request("child.requestAccess", { hostname: parsed.hostname, note: cleanNote });
      }),
    );

    ipcMain.handle("sg:window", (event, payload: unknown) =>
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

    createWindow();
  });

  app.on("window-all-closed", () => app.quit());
  app.on("activate", () => {
    if (mainWindow === null) createWindow();
  });
}
