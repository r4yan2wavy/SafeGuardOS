import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { app, BrowserWindow, ipcMain, Menu, session } from "electron";
import { PolicyClient } from "../../../../shared/src/main/policy-client";
import {
  parseBrightnessPercent,
  parseMute,
  parseVolumePercent,
  validateBrightness,
  validateDpi,
  validateVolume,
} from "../logic";
import type {
  ApplyResult,
  BrightnessState,
  DpiState,
  SettingsSnapshot,
  VolumeChange,
  VolumeState,
  WallpaperOption,
} from "../types";

const DEV = process.env.SG_DEV === "1";
const rendererFile = path.join(__dirname, "renderer", "index.html");
const preloadFile = path.join(__dirname, "preload.cjs");
const rendererUrl = pathToFileURL(rendererFile).toString();
const policy = new PolicyClient({ socket: "policy" });

const WALLPAPER_DIR = "/usr/share/backgrounds/safeguard";
const WALLPAPER_DEFINITIONS = [
  { id: "safeguard-light", label: "Daylight", file: "safeguard-light.svg" },
  { id: "safeguard-dark", label: "Deep Focus", file: "safeguard-dark.svg" },
  { id: "safeguard-aurora", label: "Aurora", file: "safeguard-aurora.svg" },
] as const;

const execFileAsync = promisify(execFile);
let mainWindow: BrowserWindow | null = null;

type IpcResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

function failure(code: string, message: string): { ok: false; error: { code: string; message: string } } {
  return { ok: false, error: { code, message } };
}

function errorDetails(error: unknown): { code: string; message: string } {
  if (error && typeof error === "object" && "code" in error && "message" in error) {
    return { code: String((error as { code: unknown }).code), message: String((error as { message: unknown }).message) };
  }
  return { code: "internal", message: "That setting could not be changed." };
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

async function run(command: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync(command, args, {
    encoding: "utf8",
    timeout: 4000,
    maxBuffer: 256 * 1024,
    windowsHide: true,
  });
  return stdout;
}

function commandUnavailable(error: unknown, fallback: string): string {
  const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
  if (code === "ENOENT") return fallback;
  return error instanceof Error ? error.message : fallback;
}

function wallpaperOptions(): WallpaperOption[] {
  return WALLPAPER_DEFINITIONS.map((definition) => {
    const absolute = path.join(WALLPAPER_DIR, definition.file);
    return { id: definition.id, label: definition.label, path: absolute, available: fs.existsSync(absolute) };
  });
}

function selectedWallpaper(id: unknown): WallpaperOption {
  if (typeof id !== "string") throw new Error("Unknown wallpaper.");
  const option = wallpaperOptions().find((item) => item.id === id);
  if (!option) throw new Error("Unknown wallpaper.");
  if (!option.available) throw new Error("That wallpaper is not installed on this computer.");
  return option;
}

async function getVolume(): Promise<VolumeState> {
  try {
    const [volumeOut, muteOut] = await Promise.all([
      run("pactl", ["get-sink-volume", "@DEFAULT_SINK@"]),
      run("pactl", ["get-sink-mute", "@DEFAULT_SINK@"]),
    ]);
    const value = parseVolumePercent(volumeOut);
    if (value === null) throw new Error("No audio output is available.");
    return { available: true, value, muted: parseMute(muteOut), error: null };
  } catch (error) {
    return {
      available: false,
      value: null,
      muted: false,
      error: commandUnavailable(error, "Sound controls are not available on this device."),
    };
  }
}

async function getBrightness(): Promise<BrightnessState> {
  try {
    const output = await run("brightnessctl", ["-m"]);
    let value = parseBrightnessPercent(output);
    if (value === null) {
      const [currentRaw, maxRaw] = await Promise.all([run("brightnessctl", ["get"]), run("brightnessctl", ["max"])]);
      const current = Number.parseInt(currentRaw.trim(), 10);
      const maximum = Number.parseInt(maxRaw.trim(), 10);
      if (Number.isFinite(current) && Number.isFinite(maximum) && maximum > 0) {
        value = Math.max(0, Math.min(100, Math.round((current / maximum) * 100)));
      }
    }
    if (value === null) throw new Error("Brightness was not reported by the display.");
    return { available: true, value, error: null };
  } catch (error) {
    return {
      available: false,
      value: null,
      error: commandUnavailable(error, "Screen brightness is not available on this device."),
    };
  }
}

async function getDpi(): Promise<DpiState> {
  try {
    const output = await run("xfconf-query", ["-c", "xsettings", "-p", "/Xft/DPI"]);
    const value = Number.parseInt(output.trim(), 10);
    return { available: true, value: Number.isFinite(value) ? value : 96, error: null };
  } catch {
    // On a fresh profile the Xft/DPI property may not exist yet. If the XFCE
    // settings channel is reachable we can still offer the control and create
    // the property when the child picks a size.
    try {
      await run("xfconf-query", ["-c", "xsettings", "-l"]);
      return { available: true, value: 96, error: null };
    } catch (error) {
      return {
        available: false,
        value: 96,
        error: commandUnavailable(error, "Text size is controlled by the desktop settings service."),
      };
    }
  }
}

function readOsName(): { osName: string; osVersion: string } {
  try {
    const contents = fs.readFileSync("/etc/os-release", "utf8");
    const values = new Map<string, string>();
    for (const line of contents.split("\n")) {
      const match = /^([A-Z_]+)=(.*)$/.exec(line);
      if (match?.[1] && match[2] !== undefined) {
        values.set(match[1], match[2].replace(/^"|"$/g, ""));
      }
    }
    return {
      osName: values.get("PRETTY_NAME") ?? values.get("NAME") ?? "SafeguardOS",
      osVersion: values.get("VERSION_ID") ?? os.release(),
    };
  } catch {
    return { osName: "SafeguardOS", osVersion: os.release() };
  }
}

async function buildSnapshot(): Promise<SettingsSnapshot> {
  const user = os.userInfo();
  const [volume, brightness, dpi] = await Promise.all([getVolume(), getBrightness(), getDpi()]);
  let displayName = user.username;
  try {
    const status = await policy.request("child.status", {});
    if (status.child.username === user.username && status.child.displayName.trim()) {
      displayName = status.child.displayName;
    }
  } catch {
    // The settings app still works when the policy service is down; only policy
    // dependent information falls back to the local account name.
  }
  const osInfo = readOsName();
  return {
    account: { username: user.username, displayName, uid: user.uid },
    device: { hostname: os.hostname(), osName: osInfo.osName, osVersion: osInfo.osVersion },
    volume,
    brightness,
    dpi,
    wallpapers: wallpaperOptions(),
  };
}

async function applyWallpaper(option: WallpaperOption): Promise<ApplyResult> {
  const listing = await run("xfconf-query", ["-c", "xfce4-desktop", "-l"]);
  const properties = listing
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("/backdrop/") && line.endsWith("/last-image"));
  if (properties.length === 0) {
    throw new Error("The desktop background service is not ready. Try again after signing in.");
  }
  let applied = 0;
  for (const property of properties) {
    if (!/^\/backdrop\/[A-Za-z0-9/_.:-]+$/.test(property)) continue;
    await run("xfconf-query", ["-c", "xfce4-desktop", "-p", property, "-s", option.path]);
    applied += 1;
  }
  if (applied === 0) throw new Error("The desktop did not accept the wallpaper change.");
  return { applied };
}

async function setTextSize(value: number): Promise<DpiState> {
  try {
    await run("xfconf-query", ["-c", "xsettings", "-p", "/Xft/DPI", "-s", String(value)]);
  } catch {
    await run("xfconf-query", ["-c", "xsettings", "-p", "/Xft/DPI", "-n", "-t", "int", "-s", String(value)]);
  }
  return getDpi();
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 680,
    minWidth: 760,
    minHeight: 560,
    frame: false,
    show: false,
    backgroundColor: "#0a1f38",
    title: "SafeguardOS Settings",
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
    if (input.key === "F12" || (input.control && input.shift && input.key.toLowerCase() === "i")) {
      event.preventDefault();
    }
  });
}

app.name = "SafeguardOS Settings";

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

    ipcMain.handle("settings:snapshot", (event) => guard(event, buildSnapshot));

    ipcMain.handle("settings:set-volume", (event, payload: unknown) =>
      guard(event, async () => {
        const value = payload && typeof payload === "object" ? (payload as { value?: unknown }).value : null;
        const validated = validateVolume(value);
        if (!validated.ok) throw new Error(validated.message);
        await run("pactl", ["set-sink-volume", "@DEFAULT_SINK@", `${validated.value}%`]);
        const state = await getVolume();
        if (!state.available || state.value === null) throw new Error("The volume change could not be verified.");
        return { value: state.value, muted: state.muted } satisfies VolumeChange;
      }),
    );

    ipcMain.handle("settings:set-brightness", (event, payload: unknown) =>
      guard(event, async () => {
        const value = payload && typeof payload === "object" ? (payload as { value?: unknown }).value : null;
        const validated = validateBrightness(value);
        if (!validated.ok) throw new Error(validated.message);
        await run("brightnessctl", ["set", `${validated.value}%`]);
        const state = await getBrightness();
        if (!state.available || state.value === null) throw new Error("The brightness change could not be verified.");
        return { value: state.value };
      }),
    );

    ipcMain.handle("settings:set-dpi", (event, payload: unknown) =>
      guard(event, async () => {
        const value = payload && typeof payload === "object" ? (payload as { value?: unknown }).value : null;
        const validated = validateDpi(value);
        if (!validated.ok) throw new Error(validated.message);
        return setTextSize(validated.value);
      }),
    );

    ipcMain.handle("settings:set-wallpaper", (event, payload: unknown) =>
      guard(event, async () => {
        const id = payload && typeof payload === "object" ? (payload as { id?: unknown }).id : null;
        return applyWallpaper(selectedWallpaper(id));
      }),
    );

    ipcMain.handle("settings:wallpaper-preview", (event, payload: unknown) =>
      guard(event, async () => {
        const id = payload && typeof payload === "object" ? (payload as { id?: unknown }).id : null;
        const option = selectedWallpaper(id);
        const buffer = fs.readFileSync(option.path);
        if (buffer.byteLength > 1024 * 1024) throw new Error("That wallpaper is too large to preview.");
        return { dataUrl: `data:image/svg+xml;base64,${buffer.toString("base64")}` };
      }),
    );

    ipcMain.handle("settings:window", (event, payload: unknown) =>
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
