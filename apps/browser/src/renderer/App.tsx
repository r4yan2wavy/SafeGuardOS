import { useCallback, useEffect, useRef, useState } from "react";
import type { BlockedInfo, ChildStatus, WebsiteTile } from "@shared/types";
import type { BrowserState, HomeData } from "../common/types";
import { bridge } from "./bridge";
import { Chrome } from "./Chrome";
import { HomeView } from "./HomeView";
import { BlockedView } from "./BlockedView";
import { ErrorView } from "./ErrorView";
import { ServiceView } from "./ServiceView";
import { RequestAccessModal } from "./RequestAccessModal";
import { Toast } from "./Toast";
import { BootScreen, StateTitleBar } from "./BootScreen";

interface InitError {
  code: string;
  message: string;
}

const EMPTY_STATE: BrowserState = {
  tabs: [],
  activeId: null,
  serviceDown: false,
  maximized: false,
};

export function App() {
  const [booting, setBooting] = useState(true);
  const [initError, setInitError] = useState<InitError | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [state, setState] = useState<BrowserState>(EMPTY_STATE);
  const [home, setHome] = useState<HomeData | null>(null);
  const [homeLoading, setHomeLoading] = useState(false);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [status, setStatus] = useState<ChildStatus | null>(null);
  const [address, setAddress] = useState("");
  const [addressError, setAddressError] = useState<string | null>(null);
  const [requestTarget, setRequestTarget] = useState<BlockedInfo | null>(null);
  const [requestedHosts, setRequestedHosts] = useState<Set<string>>(() => new Set());
  const [notice, setNotice] = useState<string | null>(null);

  const chromeRef = useRef<HTMLDivElement | null>(null);
  const addressRef = useRef<HTMLInputElement | null>(null);
  const addressFocused = useRef(false);

  const activeTab = state.tabs.find((tab) => tab.id === state.activeId) ?? null;

  const loadHome = useCallback(async () => {
    setHomeLoading(true);
    setHomeError(null);
    const result = await bridge.home();
    if (result.ok) setHome(result.data);
    else setHomeError(result.error.message);
    setHomeLoading(false);
  }, []);

  const loadStatus = useCallback(async () => {
    const result = await bridge.status();
    if (result.ok) setStatus(result.data);
  }, []);

  const start = useCallback(async () => {
    setInitError(null);
    setBooting(true);
    const result = await bridge.init();
    if (!result.ok) {
      setInitError(result.error);
      setBooting(false);
      return;
    }
    setState(result.data.state);
    setBooting(false);
    await Promise.all([loadHome(), loadStatus()]);
  }, [loadHome, loadStatus]);

  useEffect(() => {
    const off = bridge.onEvent((event) => {
      if (event.type === "state") setState(event.payload);
      if (event.type === "notice") setNotice(event.payload.message);
    });
    void start();
    const statusTimer = window.setInterval(() => void loadStatus(), 60_000);
    return () => {
      off();
      window.clearInterval(statusTimer);
    };
  }, [start, loadStatus]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 7000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Tell the main process the exact chrome height so the page view sits below it.
  useEffect(() => {
    const el = chromeRef.current;
    if (!el) return;
    const send = () => {
      void bridge.setChromeHeight(Math.round(el.getBoundingClientRect().height));
    };
    send();
    const observer = new ResizeObserver(send);
    observer.observe(el);
    return () => observer.disconnect();
  }, [booting, initError, state.activeId]);

  // Keep the address bar in sync with the active page, except while typing.
  useEffect(() => {
    if (addressFocused.current) return;
    setAddress(activeTab?.mode === "home" ? "" : activeTab?.url ?? "");
    setAddressError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.activeId, activeTab?.url, activeTab?.mode]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === "l") {
        event.preventDefault();
        addressRef.current?.focus();
        addressRef.current?.select();
      } else if (key === "t") {
        event.preventDefault();
        void bridge.newTab();
      } else if (key === "w") {
        event.preventDefault();
        if (state.activeId) void bridge.closeTab(state.activeId);
      } else if (key === "r") {
        event.preventDefault();
        void bridge.reload();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state.activeId]);

  const retry = useCallback(async () => {
    setRetrying(true);
    await start();
    setRetrying(false);
  }, [start]);

  const submitAddress = useCallback(async () => {
    const value = address.trim();
    if (!value) {
      setAddressError("Enter an approved website address.");
      addressRef.current?.focus();
      return;
    }
    const result = await bridge.navigate(value);
    if (!result.ok) {
      setAddressError(result.error.message);
      return;
    }
    setAddressError(null);
    addressRef.current?.blur();
  }, [address]);

  const openSite = useCallback(async (site: WebsiteTile) => {
    const result = await bridge.navigate(`https://${site.hostname}`);
    if (!result.ok) setAddressError(result.error.message);
  }, []);

  const markRequested = useCallback((hostname: string) => {
    setRequestedHosts((previous) => {
      const next = new Set(previous);
      next.add(hostname);
      return next;
    });
  }, []);

  const scheduleBlocked = Boolean(
    status &&
      (status.locked ||
        !status.withinSchedule ||
        (status.remainingMinutes !== null && status.remainingMinutes <= 0)),
  );

  if (booting) {
    return (
      <div className="app app--state">
        <StateTitleBar />
        <BootScreen />
      </div>
    );
  }

  if (initError) {
    return (
      <div className="app app--state">
        <StateTitleBar />
        <ServiceView error={initError} onRetry={() => void retry()} retrying={retrying} />
      </div>
    );
  }

  const contentMode = activeTab?.mode ?? "home";

  return (
    <div className="app">
      <div className="chrome" ref={chromeRef}>
        <Chrome
          tabs={state.tabs}
          activeId={state.activeId}
          maximized={state.maximized}
          address={address}
          addressError={addressError}
          onAddressChange={(value) => {
            setAddress(value);
            if (addressError) setAddressError(null);
          }}
          onAddressFocus={() => {
            addressFocused.current = true;
          }}
          onAddressBlur={() => {
            addressFocused.current = false;
          }}
          onSubmit={submitAddress}
          onNewTab={() => void bridge.newTab()}
          onCloseTab={(id) => void bridge.closeTab(id)}
          onSelectTab={(id) => void bridge.selectTab(id)}
          onBack={() => void bridge.back()}
          onForward={() => void bridge.forward()}
          onReload={() => void bridge.reload()}
          onStop={() => void bridge.stop()}
          onHome={() => void bridge.showHome()}
          addressRef={addressRef}
        />
        {activeTab?.loading && <div className="loadingbar" aria-hidden="true" />}
      </div>

      <main className={`content content--${contentMode}`}>
        {contentMode === "home" && (
          <HomeView
            home={home}
            status={status}
            loading={homeLoading}
            error={homeError}
            scheduleBlocked={scheduleBlocked}
            onRefresh={() => void loadHome()}
            onOpenSite={(site) => void openSite(site)}
          />
        )}
        {contentMode === "blocked" && activeTab?.blocked && (
          <BlockedView
            info={activeTab.blocked}
            childName={home?.child.displayName ?? status?.child.displayName ?? null}
            alreadyRequested={requestedHosts.has(activeTab.blocked.hostname)}
            onRequest={() => activeTab.blocked && setRequestTarget(activeTab.blocked)}
            onHome={() => void bridge.showHome()}
          />
        )}
        {contentMode === "error" && (
          <ErrorView
            message={activeTab?.error ?? "The page could not be loaded."}
            onRetry={() => void bridge.reload()}
            onHome={() => void bridge.showHome()}
          />
        )}
        {(contentMode === "site" || !activeTab) && <div className="content__fill" aria-hidden="true" />}
      </main>

      {requestTarget && (
        <RequestAccessModal
          open={requestTarget !== null}
          hostname={requestTarget.hostname}
          displayHost={requestTarget.displayHost}
          onClose={() => setRequestTarget(null)}
          onSubmitted={markRequested}
        />
      )}

      {notice && <Toast message={notice} onClose={() => setNotice(null)} />}
    </div>
  );
}
