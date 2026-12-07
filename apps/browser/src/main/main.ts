/**
 * Safeguard Browser main process.
 *
 * Security model:
 *  - The policy service is the only authority on destinations. This process
 *    never implements allowlist matching.
 *  - Every HTTP(S) request made by page content passes through
 *    `webRequest.onBeforeRequest`, which consults the policy service and fails
 *    closed. Main-frame, sub-frame and redirect destinations are checked on
 *    every request; only subresources use a short-lived per-host cache.
 *  - Chromium always uses the per-child loopback proxy, QUIC is disabled, and
 *    DNS is unavailable to the renderer. The OS firewall is the next layer.
 *  - The chrome renderer is a local file with a strict CSP and no network
 *    access; it talks to this process over a narrow, sender-validated IPC
 *    bridge. Page content never gets a preload or Node access.
 */
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  session,
  WebContentsView,
  type IpcMainInvokeEvent,
  type Session,
} from "electron";
import type { BlockedInfo, MethodName } from "../../../../shared/src/types";
import { parseDestination } from "../../../../shared/src/navigation";
import { PolicyClient, PolicyError } from "../../../../shared/src/main/policy-client";
import { blockedInfo, evaluateNavigation, SubresourceDecisionCache, type DecideFn } from "./guard";
import type { BrowserState, HomeData, InitData, Result, TabMode, TabState } from "../common/types";

const PARTITION = "persist:safeguard-browser";
const SG_DEV = process.env.SG_DEV === "1";
const MAX_TABS = 12;
const HOME_TITLE = "New tab";

// Hardened Chromium defaults, applied before app readiness.
app.commandLine.appendSwitch("disable-quic");
// History navigation must re-request the destination so the policy service can
// evaluate it; BackForwardCache could otherwise restore a page after approval
// was removed without any request. UI-initiated back/forward is also checked.
app.commandLine.appendSwitch("disable-features", "BackForwardCache");
app.commandLine.appendSwitch("dns-prefetch-disable");
app.commandLine.appendSwitch("force-webrtc-ip-handling-policy", "disable_non_proxied_udp");
// Page content resolves nothing locally: names go to the policy-checked proxy.
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND");

interface Tab {
  id: string;
  view: WebContentsView;
  mode: TabMode;
  blocked: BlockedInfo | null;
  error: string | null;
  title: string;
  url: string;
  loading: boolean;
  redirectCount: number;
}

// The socket directory can only be overridden in an explicit development run.
// Otherwise a child could point the browser at a fake policy socket; the OS
// broker would still deny traffic, but the browser must not trust a fake peer.
const policy = new PolicyClient({
  ...(SG_DEV && process.env.SAFEGUARD_SOCKET_DIR ? { socketDir: process.env.SAFEGUARD_SOCKET_DIR } : {}),
  socket: "policy",
  timeoutMs: 4000,
});
const decide: DecideFn = async (hostname, source, scheme) => {
  const result = await policy.request("child.decideWeb", { hostname, source, scheme });
  return {
    allowed: result.allowed,
    hostname: result.hostname,
    displayHost: result.displayHost,
    reason: result.reason,
    ruleId: result.ruleId,
  };
};
const subresourceCache = new SubresourceDecisionCache(decide, 10_000);

const tabs: Tab[] = [];
const tabByWebContents = new Map<number, Tab>();
let win: BrowserWindow | null = null;
let ses: Session | null = null;
let activeId: string | null = null;
let attachedView: WebContentsView | null = null;
let chromeHeight = 96;
let serviceDown = false;
let bootstrapped = false;
let initPromise: Promise<Result<InitData>> | null = null;
let initialArg: string | null = initialUrlFromArgv(process.argv);

function initialUrlFromArgv(argv: string[]): string | null {
  for (const arg of argv.slice(1)) {
    if (/^https?:\/\//i.test(arg)) return arg;
  }
  return null;
}

function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

function fail<T>(code: string, message: string): Result<T> {
  return { ok: false, error: { code, message } };
}

function forbidden<T>(): Result<T> {
  return fail("forbidden", "This action is not available from the browser interface.");
}

function toFailure<T>(error: unknown): Result<T> {
  if (error instanceof PolicyError) return fail(error.code, error.message);
  const message = error instanceof Error ? error.message : "Unexpected SafeguardOS error";
  return fail("internal", message);
}

async function wrap<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return ok(await fn());
  } catch (error) {
    return toFailure(error);
  }
}

function activeTab(): Tab | null {
  return tabs.find((tab) => tab.id === activeId) ?? null;
}

function canGoBack(tab: Tab): boolean {
  try {
    return tab.view.webContents.navigationHistory.canGoBack();
  } catch {
    return false;
  }
}

function canGoForward(tab: Tab): boolean {
  try {
    return tab.view.webContents.navigationHistory.canGoForward();
  } catch {
    return false;
  }
}

function tabState(tab: Tab): TabState {
  return {
    id: tab.id,
    title: tab.title,
    url: tab.url,
    loading: tab.loading,
    canGoBack: canGoBack(tab),
    canGoForward: canGoForward(tab),
    mode: tab.mode,
    blocked: tab.blocked,
    error: tab.error,
  };
}

function buildState(): BrowserState {
  return {
    tabs: tabs.map(tabState),
    activeId,
    serviceDown,
    maximized: win?.isMaximized() ?? false,
  };
}

function pushState(): void {
  if (win && !win.isDestroyed()) {
    win.webContents.send("sg:event", { type: "state", payload: buildState() });
  }
}

function sendNotice(message: string): void {
  if (win && !win.isDestroyed()) {
    win.webContents.send("sg:event", { type: "notice", payload: { message } });
  }
}

function updateBounds(): void {
  if (!win || win.isDestroyed() || !attachedView) return;
  const [width = 0, height = 0] = win.getContentSize();
  attachedView.setBounds({
    x: 0,
    y: chromeHeight,
    width,
    height: Math.max(0, height - chromeHeight),
  });
}

function attachActive(): void {
  if (!win || win.isDestroyed()) return;
  const tab = activeTab();
  if (attachedView) {
    try {
      win.contentView.removeChildView(attachedView);
    } catch {
      // already detached
    }
    attachedView = null;
  }
  if (tab && tab.mode === "site") {
    win.contentView.addChildView(tab.view);
    attachedView = tab.view;
    updateBounds();
  }
}

function setBlocked(tab: Tab, blocked: BlockedInfo, attemptedUrl?: string): void {
  if (!tabs.includes(tab)) return;
  tab.mode = "blocked";
  tab.blocked = blocked;
  tab.error = null;
  tab.loading = false;
  tab.title = blocked.displayHost || "Blocked website";
  if (attemptedUrl) tab.url = attemptedUrl;
  if (tab.id === activeId) attachActive();
  pushState();
}

function setError(tab: Tab, message: string): void {
  if (!tabs.includes(tab)) return;
  tab.mode = "error";
  tab.blocked = null;
  tab.error = message;
  tab.loading = false;
  tab.title = "Page couldn't open";
  if (tab.id === activeId) attachActive();
  pushState();
}

function showHome(tab: Tab = activeTab() as Tab): void {
  if (!tab) return;
  try {
    tab.view.webContents.stop();
  } catch {
    // detached or destroyed
  }
  tab.mode = "home";
  tab.blocked = null;
  tab.error = null;
  tab.loading = false;
  tab.title = HOME_TITLE;
  tab.url = "";
  tab.redirectCount = 0;
  if (tab.id === activeId) attachActive();
  pushState();
}

function loadApproved(tab: Tab, url: string, displayHost: string): void {
  if (!tabs.includes(tab)) return;
  tab.mode = "site";
  tab.blocked = null;
  tab.error = null;
  tab.url = url;
  tab.title = displayHost;
  if (tab.id === activeId) attachActive();
  pushState();
  void tab.view.webContents.loadURL(url).catch((error: unknown) => {
    if (!tabs.includes(tab) || tab.mode === "blocked") return;
    const message = error instanceof Error ? error.message : "The page could not be loaded.";
    // A prevented redirect re-issues the load, so the previous load rejects
    // with ERR_ABORTED. That is expected, not a page error.
    if (/ERR_ABORTED|\(-3\)/.test(message)) return;
    setError(tab, message);
  });
}

function createTab(): Tab {
  const view = new WebContentsView({
    webPreferences: {
      partition: PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: SG_DEV,
      spellcheck: false,
    },
  });
  const tab: Tab = {
    id: randomUUID(),
    view,
    mode: "home",
    blocked: null,
    error: null,
    title: HOME_TITLE,
    url: "",
    loading: false,
    redirectCount: 0,
  };
  tabs.push(tab);
  tabByWebContents.set(view.webContents.id, tab);
  wireTab(tab);
  selectTab(tab.id);
  return tab;
}

function selectTab(id: string): void {
  const tab = tabs.find((candidate) => candidate.id === id);
  if (!tab) return;
  activeId = tab.id;
  attachActive();
  pushState();
}

function closeTab(id: string): void {
  const index = tabs.findIndex((tab) => tab.id === id);
  if (index < 0) return;
  const [tab] = tabs.splice(index, 1);
  if (!tab) return;
  tabByWebContents.delete(tab.view.webContents.id);
  if (attachedView === tab.view) {
    if (win && !win.isDestroyed()) {
      try {
        win.contentView.removeChildView(tab.view);
      } catch {
        // ignore
      }
    }
    attachedView = null;
  }
  try {
    tab.view.webContents.close();
  } catch {
    // ignore
  }
  if (activeId === id) {
    activeId = tabs[Math.min(index, tabs.length - 1)]?.id ?? null;
    attachActive();
  }
  if (tabs.length === 0) {
    createTab();
  }
  pushState();
}

async function navigateHistory(tab: Tab, delta: -1 | 1): Promise<Result<null>> {
  try {
    const history = tab.view.webContents.navigationHistory;
    const targetIndex = history.getActiveIndex() + delta;
    if (targetIndex < 0 || targetIndex >= history.length()) return ok(null);
    const entry = history.getEntryAtIndex(targetIndex);
    if (!entry || !entry.url) return ok(null);
    const verdict = await evaluateNavigation(entry.url, delta === -1 ? "history-back" : "history-forward", decide);
    if (!verdict.allowed) {
      setBlocked(tab, verdict.blocked, entry.url);
      return ok(null);
    }
    tab.redirectCount = 0;
    if (delta === -1) history.goBack();
    else history.goForward();
    return ok(null);
  } catch {
    return fail("history", "That history entry couldn't be opened.");
  }
}

function newTab(): void {
  if (tabs.length >= MAX_TABS) {
    sendNotice("You've reached the tab limit. Close a tab to open another.");
    return;
  }
  createTab();
}

function safeUrlHost(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    return url.hostname || url.protocol.replace(":", "");
  } catch {
    return "unknown";
  }
}

function wireTab(tab: Tab): void {
  const contents = tab.view.webContents;
  tabByWebContents.set(contents.id, tab);

  contents.setWindowOpenHandler(({ url }) => {
    if (!/^https?:\/\//i.test(url)) {
      sendNotice("Only secure web pages can be opened.");
      return { action: "deny" };
    }
    void openUrlInNewTab(url, "window.open");
    return { action: "deny" };
  });

  // Synchronous guard for unsupported schemes. HTTP(S) is enforced per request
  // by webRequest below, so normal forms/redirects keep their semantics.
  contents.on("will-navigate", (event, url) => {
    if (!/^https?:\/\//i.test(url)) {
      event.preventDefault();
      const host = safeUrlHost(url);
      setBlocked(tab, blockedInfo("unsupported_scheme", host, host), url);
    }
  });

  // Server redirects are authorised on the destination, never on the origin.
  // Preventing the redirect and re-issuing the approved GET keeps the check
  // synchronous and prevents an unapproved redirect from ever being loaded.
  contents.on("will-redirect", (event, url) => {
    event.preventDefault();
    tab.redirectCount += 1;
    if (tab.redirectCount > 8) {
      setError(tab, "This page redirected too many times, so SafeguardOS stopped it.");
      return;
    }
    void (async () => {
      if (!/^https?:\/\//i.test(url)) {
        const host = safeUrlHost(url);
        setBlocked(tab, blockedInfo("unsupported_scheme", host, host), url);
        return;
      }
      const verdict = await evaluateNavigation(url, "redirect", decide);
      if (verdict.allowed) loadApproved(tab, verdict.url, verdict.displayHost);
      else setBlocked(tab, verdict.blocked, url);
    })().catch(() => {
      const host = safeUrlHost(url);
      setBlocked(tab, blockedInfo("unavailable", host, host), url);
    });
  });

  contents.on("did-start-navigation", (_event, url, _isInPlace, isMainFrame) => {
    if (!isMainFrame) return;
    tab.url = url;
    tab.loading = true;
    if (tab.mode === "site" && tab.id === activeId) attachActive();
    pushState();
  });

  contents.on("did-start-loading", () => {
    tab.loading = true;
    pushState();
  });

  contents.on("did-stop-loading", () => {
    tab.loading = false;
    pushState();
  });

  contents.on("page-title-updated", (_event, title) => {
    tab.title = title || tab.title;
    pushState();
  });

  contents.on("did-navigate", (_event, url) => {
    tab.mode = "site";
    tab.blocked = null;
    tab.error = null;
    tab.redirectCount = 0;
    tab.url = url;
    tab.title = contents.getTitle() || tab.title;
    if (tab.id === activeId) attachActive();
    pushState();
  });

  contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (!isMainFrame) return;
    tab.url = url;
    pushState();
  });

  contents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    if (errorCode === -3) return; // aborted: stop(), tab switch, cancellation
    if (tab.mode === "blocked" || tab.blocked) return;
    tab.url = validatedURL || tab.url;
    setError(tab, errorDescription || `The page could not be loaded (${errorCode}).`);
  });

  contents.on("render-process-gone", () => {
    setError(tab, "The page stopped unexpectedly. Try reloading it.");
  });

  contents.on("before-input-event", (event, input) => {
    if (SG_DEV) return;
    const key = input.key.toLowerCase();
    if (input.type !== "keyDown") return;
    if (key === "f12") {
      event.preventDefault();
      return;
    }
    if ((input.control || input.meta) && input.shift && ["i", "j", "c"].includes(key)) {
      event.preventDefault();
    }
  });
}

async function openUrlInNewTab(rawUrl: string, source: string): Promise<void> {
  if (!bootstrapped) {
    const result = await init();
    if (!result.ok) {
      sendNotice("SafeguardOS can't open links until the policy service is available.");
      return;
    }
  }
  if (tabs.length >= MAX_TABS) {
    sendNotice("You've reached the tab limit. Close a tab to open another.");
    return;
  }
  const tab = createTab();
  const verdict = await evaluateNavigation(rawUrl, source, decide);
  if (verdict.allowed) {
    loadApproved(tab, verdict.url, verdict.displayHost);
  } else {
    setBlocked(tab, verdict.blocked, rawUrl);
  }
}

async function createInitialTab(): Promise<void> {
  const tab = createTab();
  const url = initialArg;
  initialArg = null;
  if (!url) {
    showHome(tab);
    return;
  }
  const verdict = await evaluateNavigation(url, "startup", decide);
  if (verdict.allowed) loadApproved(tab, verdict.url, verdict.displayHost);
  else setBlocked(tab, verdict.blocked, url);
}

function init(): Promise<Result<InitData>> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const result = await wrap<InitData>(async () => {
      const bootstrap = await policy.request("child.bootstrap", {});
      if (!Number.isInteger(bootstrap.proxyPort) || bootstrap.proxyPort < 1 || bootstrap.proxyPort > 65535) {
        throw new Error("The policy service returned an invalid network configuration.");
      }
      if (!ses) throw new Error("The browser session is not ready.");
      const proxyRules = `http=127.0.0.1:${bootstrap.proxyPort};https=127.0.0.1:${bootstrap.proxyPort}`;
      await ses.setProxy({ mode: "fixed_servers", proxyRules, proxyBypassRules: "<-loopback>" });
      serviceDown = false;
      bootstrapped = true;
      if (!tabs.length) {
        await createInitialTab();
      }
      return { child: bootstrap.child, state: buildState() };
    });
    if (!result.ok) {
      serviceDown = true;
      pushState();
    }
    initPromise = null;
    return result;
  })();
  return initPromise;
}

async function navigate(input: string): Promise<Result<null>> {
  const tab = activeTab();
  if (!tab) return fail("no_tab", "There is no open tab.");
  if (!input.trim()) return fail("empty", "Enter a website address.");
  if (input.length > 8192) return fail("invalid", "That address is too long.");

  const parsed = parseDestination(input);
  if (!parsed.ok) return fail(parsed.reason, parsed.message);

  tab.redirectCount = 0;
  const verdict = await evaluateNavigation(parsed.url, "address", decide);
  if (!verdict.allowed) {
    setBlocked(tab, verdict.blocked, parsed.url);
    return ok(null);
  }
  loadApproved(tab, verdict.url, verdict.displayHost);
  return ok(null);
}

function setupSession(): void {
  ses = session.fromPartition(PARTITION);
  ses.setUserAgent(`${ses.getUserAgent()} SafeguardBrowser/0.1`);
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);

  ses.on("will-download", (event, item) => {
    event.preventDefault();
    item.cancel();
    sendNotice("Downloads aren't available in Safeguard Browser yet.");
  });

  ses.webRequest.onBeforeRequest({ urls: ["*://*/*"] }, (details, callback) => {
    let responded = false;
    const respond = (response: { cancel?: boolean }) => {
      if (responded) return;
      responded = true;
      callback(response);
    };

    const tab = details.webContentsId !== undefined ? tabByWebContents.get(details.webContentsId) : undefined;
    if (!tab) {
      respond({ cancel: true });
      return;
    }

    let url: URL;
    try {
      url = new URL(details.url);
    } catch {
      respond({ cancel: true });
      return;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      respond({ cancel: true });
      return;
    }

    if (details.resourceType === "mainFrame" || details.resourceType === "subFrame") {
      const source = details.resourceType === "mainFrame" ? "navigation" : "frame";
      void (async () => {
        const verdict = await evaluateNavigation(details.url, source, decide);
        if (!verdict.allowed) {
          respond({ cancel: true });
          if (details.resourceType === "mainFrame") setBlocked(tab, verdict.blocked, details.url);
          return;
        }
        respond({});
      })().catch(() => respond({ cancel: true }));
      return;
    }

    void subresourceCache
      .allowed(details.url)
      .then((result) => respond(result.allowed ? {} : { cancel: true }))
      .catch(() => respond({ cancel: true }));
  });
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    frame: false,
    backgroundColor: "#07172B",
    title: "Safeguard Browser",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: SG_DEV,
    },
  });

  Menu.setApplicationMenu(null);

  win.once("ready-to-show", () => win?.show());
  win.on("maximize", () => pushState());
  win.on("unmaximize", () => pushState());
  win.on("resize", () => updateBounds());
  win.on("closed", () => {
    for (const tab of tabs) {
      try {
        tab.view.webContents.close();
      } catch {
        // ignore
      }
    }
    tabs.length = 0;
    tabByWebContents.clear();
    activeId = null;
    attachedView = null;
    win = null;
  });

  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("before-input-event", (event, input) => {
    if (SG_DEV || input.type !== "keyDown") return;
    const key = input.key.toLowerCase();
    if (key === "f12" || ((input.control || input.meta) && input.shift && ["i", "j", "c"].includes(key))) {
      event.preventDefault();
    }
  });

  void win.loadFile(path.join(__dirname, "renderer", "index.html"));
}

function isChromeSender(event: IpcMainInvokeEvent): boolean {
  if (!win || win.isDestroyed()) return false;
  if (event.sender.id !== win.webContents.id) return false;
  const frame = event.senderFrame;
  if (!frame || !frame.url.startsWith("file://")) return false;
  try {
    const filePath = fileURLToPath(frame.url);
    const root = path.join(__dirname, "renderer");
    return filePath === path.join(root, "index.html") || filePath.startsWith(`${root}${path.sep}`);
  } catch {
    return false;
  }
}

function registerIpc(): void {
  ipcMain.handle("sg:app-info", (event) => {
    if (!isChromeSender(event)) return forbidden();
    return ok({ name: "Safeguard Browser", version: app.getVersion(), role: "browser" as const });
  });

  ipcMain.handle("sg:init", (event) => (isChromeSender(event) ? init() : forbidden()));

  ipcMain.handle("sg:home", (event) => {
    if (!isChromeSender(event)) return forbidden();
    return wrap<HomeData>(async () => {
      const result = await policy.request("child.home", {});
      return { child: result.child, websites: result.websites, apps: result.apps };
    });
  });

  ipcMain.handle("sg:status", (event) => {
    if (!isChromeSender(event)) return forbidden();
    return wrap(async () => policy.request("child.status", {}));
  });

  ipcMain.handle("sg:request-access", (event, hostname: unknown, note: unknown) => {
    if (!isChromeSender(event)) return forbidden();
    if (typeof hostname !== "string" || hostname.length === 0 || hostname.length > 253) {
      return fail("invalid_hostname", "That website name can't be requested.");
    }
    if (note !== null && note !== undefined && (typeof note !== "string" || note.length > 200)) {
      return fail("invalid_note", "Please keep the note under 200 characters.");
    }
    return wrap(async () =>
      policy.request("child.requestAccess", {
        hostname,
        note: typeof note === "string" && note.trim() ? note.trim() : null,
      }),
    );
  });

  ipcMain.handle("sg:request-status", (event, hostname: unknown) => {
    if (!isChromeSender(event)) return forbidden();
    if (typeof hostname !== "string" || hostname.length === 0 || hostname.length > 253) {
      return fail("invalid_hostname", "That website name is not valid.");
    }
    return wrap(async () => policy.request("child.requestStatus", { hostname }));
  });

  ipcMain.handle("sg:policy", (event, method: unknown, params: unknown) => {
    if (!isChromeSender(event)) return forbidden();
    // The generic bridge is read-only. Requests and launches go through
    // dedicated handlers with their own validation.
    const allowed = new Set<MethodName>(["child.home", "child.status"]);
    if (typeof method !== "string" || !allowed.has(method as MethodName)) {
      return forbidden();
    }
    return wrap(async () => policy.request(method as MethodName, params as never));
  });

  ipcMain.handle("sg:navigate", (event, input: unknown) => {
    if (!isChromeSender(event)) return forbidden();
    if (typeof input !== "string") return fail("invalid", "Enter a website address.");
    return navigate(input);
  });

  ipcMain.handle("sg:new-tab", (event) => {

    if (!isChromeSender(event)) return forbidden();
    newTab();
    return ok(null);
  });

  ipcMain.handle("sg:close-tab", (event, id: unknown) => {
    if (!isChromeSender(event)) return forbidden();
    if (typeof id !== "string") return fail("invalid", "Unknown tab.");
    closeTab(id);
    return ok(null);
  });

  ipcMain.handle("sg:select-tab", (event, id: unknown) => {
    if (!isChromeSender(event)) return forbidden();
    if (typeof id !== "string") return fail("invalid", "Unknown tab.");
    selectTab(id);
    return ok(null);
  });

  ipcMain.handle("sg:back", async (event) => {
    if (!isChromeSender(event)) return forbidden();
    const tab = activeTab();
    if (!tab) return ok(null);
    if (tab.mode === "blocked" || tab.mode === "home") {
      showHome(tab);
      return ok(null);
    }
    return navigateHistory(tab, -1);
  });

  ipcMain.handle("sg:forward", async (event) => {
    if (!isChromeSender(event)) return forbidden();
    const tab = activeTab();
    if (!tab || tab.mode !== "site") return ok(null);
    return navigateHistory(tab, 1);
  });

  ipcMain.handle("sg:reload", (event) => {
    if (!isChromeSender(event)) return forbidden();
    const tab = activeTab();
    if (!tab) return ok(null);
    if (tab.mode === "home" || tab.mode === "blocked") return ok(null);
    try {
      tab.view.webContents.reload();
    } catch {
      // ignore
    }
    return ok(null);
  });

  ipcMain.handle("sg:stop", (event) => {
    if (!isChromeSender(event)) return forbidden();
    const tab = activeTab();
    if (!tab) return ok(null);
    try {
      tab.view.webContents.stop();
    } catch {
      // ignore
    }
    return ok(null);
  });

  ipcMain.handle("sg:show-home", (event) => {
    if (!isChromeSender(event)) return forbidden();
    const tab = activeTab();
    if (tab) showHome(tab);
    return ok(null);
  });

  ipcMain.handle("sg:chrome-height", (event, height: unknown) => {
    if (!isChromeSender(event)) return forbidden();
    if (typeof height !== "number" || !Number.isFinite(height)) return fail("invalid", "Invalid layout.");
    chromeHeight = Math.min(220, Math.max(40, Math.round(height)));
    updateBounds();
    return ok(null);
  });

  ipcMain.handle("sg:window-control", (event, action: unknown) => {
    if (!isChromeSender(event)) return forbidden();
    if (!win) return fail("no_window", "The window is not available.");
    if (action === "minimize") win.minimize();
    else if (action === "maximize") {
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    } else if (action === "close") win.close();
    else return fail("invalid", "Unknown window action.");
    return ok(null);
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const url = initialUrlFromArgv(argv);
    if (url) void openUrlInNewTab(url, "external");
  });

  app.on("certificate-error", (event, _contents, _url, _error, _certificate, callback) => {
    event.preventDefault();
    callback(false);
    sendNotice("A website presented an invalid security certificate, so the page was blocked.");
  });

  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });

  app.on("window-all-closed", () => app.quit());

  void app.whenReady().then(() => {
    setupSession();
    registerIpc();
    createWindow();
    app.on("activate", () => {
      if (!win) createWindow();
    });
  });
}
