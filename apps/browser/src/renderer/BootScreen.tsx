import { Icon, LogoMark, Wordmark } from "@shared/ui";
import { bridge } from "./bridge";

export function BootScreen() {
  return (
    <div className="boot-screen" role="status" aria-live="polite">
      <div className="boot-screen__mark">
        <LogoMark size={64} />
      </div>
      <div className="boot-screen__word">
        <Wordmark size={26} tone="light" />
      </div>
      <div className="boot-screen__spinner">
        <span className="sg-spinner" aria-hidden="true" />
        <span>Starting Safeguard Browser…</span>
      </div>
      <p className="boot-screen__hint">Checking the protected policy service</p>
    </div>
  );
}

export function StateTitleBar() {
  return (
    <header className="titlebar titlebar--state">
      <div className="titlebar__drag">
        <LogoMark size={20} />
        <span className="titlebar__name">Safeguard Browser</span>
        <span className="titlebar__tagline">A safer place to explore</span>
      </div>
      <div className="window-controls">
        <button
          type="button"
          className="window-control"
          aria-label="Minimise window"
          onClick={() => void bridge.windowControl("minimize")}
        >
          <Icon name="minimise" size={14} />
        </button>
        <button
          type="button"
          className="window-control"
          aria-label="Close window"
          onClick={() => void bridge.windowControl("close")}
        >
          <Icon name="close" size={14} />
        </button>
      </div>
    </header>
  );
}
