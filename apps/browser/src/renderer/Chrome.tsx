import type { RefObject } from "react";
import { Badge, Icon, LogoMark } from "@shared/ui";
import type { TabState } from "../common/types";
import { bridge } from "./bridge";

interface ChromeProps {
  tabs: TabState[];
  activeId: string | null;
  maximized: boolean;
  address: string;
  addressError: string | null;
  onAddressChange: (value: string) => void;
  onAddressFocus: () => void;
  onAddressBlur: () => void;
  onSubmit: () => void;
  onNewTab: () => void;
  onCloseTab: (id: string) => void;
  onSelectTab: (id: string) => void;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onStop: () => void;
  onHome: () => void;
  addressRef: RefObject<HTMLInputElement | null>;
}

function tabLabel(tab: TabState): string {
  if (tab.mode === "blocked") return tab.blocked?.displayHost ?? "Blocked website";
  if (tab.mode === "error") return "Page couldn't open";
  return tab.title || (tab.mode === "home" ? "New tab" : "Loading…");
}

export function Chrome({
  tabs,
  activeId,
  maximized,
  address,
  addressError,
  onAddressChange,
  onAddressFocus,
  onAddressBlur,
  onSubmit,
  onNewTab,
  onCloseTab,
  onSelectTab,
  onBack,
  onForward,
  onReload,
  onStop,
  onHome,
  addressRef,
}: ChromeProps) {
  const activeTab = tabs.find((tab) => tab.id === activeId) ?? null;
  const loading = activeTab?.loading ?? false;

  return (
    <>
      <header className="titlebar">
        <div className="titlebar__drag">
          <LogoMark size={20} />
          <span className="titlebar__name">Safeguard Browser</span>
          <span className="titlebar__divider" aria-hidden="true" />
          <span className="titlebar__tagline">A safer place to explore</span>
          <Badge tone="info" className="titlebar__badge">
            Managed
          </Badge>
        </div>
        <div className="window-controls">
          <button
            type="button"
            className="window-control"
            aria-label="Minimise window"
            title="Minimise"
            onClick={() => void bridge.windowControl("minimize")}
          >
            <Icon name="minimise" size={14} />
          </button>
          <button
            type="button"
            className="window-control"
            aria-label={maximized ? "Restore window" : "Maximise window"}
            title={maximized ? "Restore" : "Maximise"}
            onClick={() => void bridge.windowControl("maximize")}
          >
            <Icon name="maximise" size={13} />
          </button>
          <button
            type="button"
            className="window-control window-control--close"
            aria-label="Close window"
            title="Close"
            onClick={() => void bridge.windowControl("close")}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      </header>

      <div className="tabstrip">
        <div className="tabs" role="tablist" aria-label="Open tabs">
          {tabs.map((tab) => {
            const selected = tab.id === activeId;
            return (
              <div className={`tab ${selected ? "tab--active" : ""}`.trim()} key={tab.id}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className="tab__main"
                  title={tab.mode === "home" ? "New tab" : tab.url || tabLabel(tab)}
                  onClick={() => onSelectTab(tab.id)}
                >
                  <span
                    className={`tab__status tab__status--${tab.mode}`}
                    aria-hidden="true"
                  >
                    {tab.loading ? <span className="tab__spinner" /> : null}
                  </span>
                  <span className="tab__title">{tabLabel(tab)}</span>
                </button>
                <button
                  type="button"
                  className="tab__close"
                  aria-label={`Close ${tabLabel(tab)}`}
                  title="Close tab"
                  onClick={(event) => {
                    event.stopPropagation();
                    onCloseTab(tab.id);
                  }}
                >
                  <Icon name="close" size={11} />
                </button>
              </div>
            );
          })}
        </div>
        <button type="button" className="tabstrip__new" aria-label="New tab" title="New tab (Ctrl+T)" onClick={onNewTab}>
          <Icon name="plus" size={15} />
        </button>
      </div>

      <div className="toolbar">
        <div className="toolbar__nav">
          <button
            type="button"
            className="iconbtn"
            aria-label="Back"
            title="Back"
            disabled={!activeTab?.canGoBack || activeTab?.mode === "home"}
            onClick={onBack}
          >
            <Icon name="arrow-left" size={16} />
          </button>
          <button
            type="button"
            className="iconbtn"
            aria-label="Forward"
            title="Forward"
            disabled={!activeTab?.canGoForward || activeTab?.mode !== "site"}
            onClick={onForward}
          >
            <Icon name="arrow-right" size={16} />
          </button>
          <button
            type="button"
            className="iconbtn"
            aria-label={loading ? "Stop loading" : "Reload"}
            title={loading ? "Stop" : "Reload (Ctrl+R)"}
            disabled={!activeTab || activeTab.mode === "home"}
            onClick={loading ? onStop : onReload}
          >
            <Icon name={loading ? "close" : "refresh"} size={15} />
          </button>
        </div>

        <form
          className={`address ${addressError ? "address--invalid" : ""}`.trim()}
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <span className="address__shield" aria-hidden="true">
            <Icon name="shield" size={15} />
          </span>
          <label className="sg-sr-only" htmlFor="browser-address">
            Website address
          </label>
          <input
            id="browser-address"
            ref={addressRef}
            className="address__input"
            type="text"
            value={address}
            onChange={(event) => onAddressChange(event.target.value)}
            onFocus={onAddressFocus}
            onBlur={onAddressBlur}
            placeholder="Enter an approved website address"
            spellCheck={false}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            aria-invalid={Boolean(addressError)}
            aria-describedby={addressError ? "browser-address-error" : undefined}
          />
          {addressError ? (
            <span className="address__error" id="browser-address-error" title={addressError}>
              <Icon name="alert" size={12} />
              {addressError}
            </span>
          ) : (
            <span className="address__badge" title="SafeguardOS checks every destination">
              <Icon name="lock" size={11} />
              Approved only
            </span>
          )}
          <span className="address__enter" aria-hidden="true">
            <Icon name="arrow-right" size={13} />
          </span>
        </form>

        <button type="button" className="iconbtn" aria-label="Approved websites" title="Approved websites" onClick={onHome}>
          <Icon name="home" size={16} />
        </button>
      </div>
    </>
  );
}
