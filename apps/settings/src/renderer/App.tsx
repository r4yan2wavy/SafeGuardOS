import { useCallback, useEffect, useMemo, useState } from "react";
import type { SettingsSnapshot, WallpaperOption } from "../types";
import { validateBrightness, validateVolume } from "../logic";
import {
  Alert,
  Badge,
  Button,
  Card,
  Icon,
  Loading,
  LogoMark,
  PageHeader,
  Segmented,
  Wordmark,
  type IconName,
} from "@shared/ui";

type Section = "appearance" | "sound" | "display" | "accessibility" | "about";
type Theme = "light" | "dark";
type Toast = { tone: "success" | "danger"; message: string };

const THEME_KEY = "safeguard.settings.theme";
const WALLPAPER_KEY = "safeguard.settings.wallpaper";

const NAV: Array<{ id: Section; label: string; icon: IconName }> = [
  { id: "appearance", label: "Appearance", icon: "star" },
  { id: "sound", label: "Sound", icon: "volume" },
  { id: "display", label: "Display", icon: "eye" },
  { id: "accessibility", label: "Accessibility", icon: "user" },
  { id: "about", label: "About", icon: "info" },
];

const SECTION_META: Record<Section, { title: string; description: string }> = {
  appearance: {
    title: "Appearance",
    description: "Make SafeguardOS feel like yours with a light or dark look and a different wallpaper.",
  },
  sound: {
    title: "Sound",
    description: "Set the volume for this computer. Headphones and speakers are managed by the desktop.",
  },
  display: {
    title: "Display",
    description: "Adjust screen brightness where this device supports it.",
  },
  accessibility: {
    title: "Accessibility",
    description: "Make text easier to read. Keyboard navigation works everywhere in SafeguardOS.",
  },
  about: {
    title: "About this computer",
    description: "Your account, this device, and what SafeguardOS protects.",
  },
};

function readTheme(): Theme {
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    // localStorage can be unavailable in a restricted session.
  }
  return "light";
}

function readWallpaperId(): string | null {
  try {
    return window.localStorage.getItem(WALLPAPER_KEY);
  } catch {
    return null;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "That setting could not be changed.";
}

function WallpaperSwatch({ option }: { option: WallpaperOption }) {
  return (
    <span
      className="st-wallpaper__swatch"
      data-variant={option.id.includes("dark") ? "dark" : option.id.includes("aurora") ? "aurora" : "light"}
      aria-hidden="true"
    >
      <span className="st-wallpaper__sun" />
      <span className="st-wallpaper__ridge st-wallpaper__ridge--back" />
      <span className="st-wallpaper__ridge st-wallpaper__ridge--front" />
    </span>
  );
}

export function App() {
  const [section, setSection] = useState<Section>("appearance");
  const [snapshot, setSnapshot] = useState<SettingsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [wallpaperId, setWallpaperId] = useState<string | null>(readWallpaperId);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [volume, setVolume] = useState(50);
  const [brightness, setBrightness] = useState(50);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const next = await window.settings.snapshot();
      setSnapshot(next);
      setVolume(next.volume.value ?? 50);
      setBrightness(next.brightness.value ?? 50);
      const available = next.wallpapers.filter((item) => item.available);
      if (!readWallpaperId() && available[0]) setWallpaperId(available[0].id);
    } catch (error) {
      setLoadError(messageOf(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Preference still applies for this session.
    }
  }, [theme]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!snapshot) return;
    let cancelled = false;
    const available = snapshot.wallpapers.filter((item) => item.available && !previews[item.id]);
    if (available.length === 0) return;
    void (async () => {
      const loaded: Record<string, string> = {};
      await Promise.all(
        available.map(async (option) => {
          try {
            const preview = await window.settings.wallpaperPreview(option.id);
            loaded[option.id] = preview.dataUrl;
          } catch {
            // A missing preview is shown as a designed swatch instead.
          }
        }),
      );
      if (!cancelled && Object.keys(loaded).length > 0) {
        setPreviews((current) => ({ ...current, ...loaded }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [snapshot, previews]);

  const selectedWallpaper = useMemo(
    () => snapshot?.wallpapers.find((item) => item.id === wallpaperId) ?? null,
    [snapshot, wallpaperId],
  );

  const commitVolume = async (value: number) => {
    const validated = validateVolume(value);
    if (!validated.ok) {
      setToast({ tone: "danger", message: validated.message });
      return;
    }
    setBusy("volume");
    try {
      const result = await window.settings.setVolume(validated.value);
      setSnapshot((current) =>
        current
          ? { ...current, volume: { ...current.volume, value: result.value, muted: result.muted } }
          : current,
      );
      setVolume(result.value);
      setToast({ tone: "success", message: `Volume set to ${result.value}%` });
    } catch (error) {
      setToast({ tone: "danger", message: messageOf(error) });
    } finally {
      setBusy(null);
    }
  };

  const commitBrightness = async (value: number) => {
    const validated = validateBrightness(value);
    if (!validated.ok) {
      setToast({ tone: "danger", message: validated.message });
      return;
    }
    setBusy("brightness");
    try {
      const result = await window.settings.setBrightness(validated.value);
      setSnapshot((current) =>
        current ? { ...current, brightness: { ...current.brightness, value: result.value } } : current,
      );
      setBrightness(result.value);
      setToast({ tone: "success", message: `Brightness set to ${result.value}%` });
    } catch (error) {
      setToast({ tone: "danger", message: messageOf(error) });
    } finally {
      setBusy(null);
    }
  };

  const applyWallpaper = async (option: WallpaperOption) => {
    if (!option.available || busy) return;
    setBusy(`wallpaper:${option.id}`);
    try {
      const result = await window.settings.setWallpaper(option.id);
      setWallpaperId(option.id);
      try {
        window.localStorage.setItem(WALLPAPER_KEY, option.id);
      } catch {
        // Selection remains active for this session.
      }
      setToast({
        tone: "success",
        message:
          result.applied > 1
            ? `Wallpaper applied to ${result.applied} displays`
            : "Wallpaper applied",
      });
    } catch (error) {
      setToast({ tone: "danger", message: messageOf(error) });
    } finally {
      setBusy(null);
    }
  };

  const applyTextSize = async (value: 96 | 120) => {
    if (busy) return;
    setBusy("text-size");
    try {
      const result = await window.settings.setDpi(value);
      setSnapshot((current) => (current ? { ...current, dpi: result } : current));
      setToast({
        tone: "success",
        message: value === 120 ? "Text size set to larger" : "Text size set to normal",
      });
    } catch (error) {
      setToast({ tone: "danger", message: messageOf(error) });
    } finally {
      setBusy(null);
    }
  };

  const windowControl = (action: "minimise" | "maximise" | "close") => {
    void window.settings.windowControl(action);
  };

  const textSize = snapshot && snapshot.dpi.value >= 108 ? 120 : 96;

  return (
    <div className="st-root">
      <header className="st-titlebar">
        <div className="st-brand">
          <LogoMark size={21} />
          <Wordmark size={13} tone="light" />
          <span className="st-brand__divider" aria-hidden="true" />
          <span className="st-brand__label">Settings</span>
        </div>
        <div className="st-titlebar__drag" />
        <div className="st-window-actions">
          <button type="button" className="st-window-btn" aria-label="Minimise" onClick={() => windowControl("minimise")}>
            <Icon name="minimise" size={15} />
          </button>
          <button type="button" className="st-window-btn" aria-label="Maximise" onClick={() => windowControl("maximise")}>
            <Icon name="maximise" size={14} />
          </button>
          <button
            type="button"
            className="st-window-btn st-window-btn--close"
            aria-label="Close settings"
            onClick={() => windowControl("close")}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      </header>

      <div className="st-body">
        <aside className="st-sidebar">
          <nav className="st-nav" aria-label="Settings sections">
            {NAV.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`st-nav__item ${section === item.id ? "st-nav__item--active" : ""}`}
                aria-current={section === item.id ? "page" : undefined}
                onClick={() => setSection(item.id)}
              >
                <Icon name={item.icon} size={17} />
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
          <div className="st-sidebar__footer">
            <div className="st-sidebar__shield">
              <Icon name="shield" size={16} />
              <span>Protected account</span>
            </div>
            <p>Network, safety and parent controls are managed by a parent.</p>
          </div>
        </aside>

        <main className="st-content">
          {loading ? (
            <Loading label="Reading this computer's settings…" />
          ) : loadError || !snapshot ? (
            <div className="st-error">
              <Alert tone="danger" title="Settings could not be loaded">
                {loadError ?? "The settings service did not respond."}
              </Alert>
              <Button variant="primary" icon="refresh" onClick={() => void load()}>
                Try again
              </Button>
            </div>
          ) : (
            <>
              <PageHeader
                eyebrow="SafeguardOS Settings"
                title={SECTION_META[section].title}
                description={SECTION_META[section].description}
              />

              {section === "appearance" && (
                <div className="st-sections">
                  <Card title="Theme" subtitle="Choose the look of SafeguardOS windows and the browser.">
                    <div className="st-row">
                      <Segmented
                        label="Theme"
                        value={theme}
                        onChange={(next) => setTheme(next)}
                        options={[
                          { value: "light", label: "Light" },
                          { value: "dark", label: "Dark" },
                        ]}
                      />
                      <span className="sg-small sg-muted">
                        {theme === "light" ? "Soft neutral surfaces with navy accents." : "Calm navy surfaces for darker rooms."}
                      </span>
                    </div>
                  </Card>

                  <Card
                    title="Wallpaper"
                    subtitle="Wallpapers are chosen from the SafeguardOS collection installed on this computer."
                  >
                    <div className="st-wallpapers">
                      {snapshot.wallpapers.map((option) => {
                        const selected = wallpaperId === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            className={`st-wallpaper ${selected ? "st-wallpaper--selected" : ""}`}
                            disabled={!option.available || busy !== null}
                            onClick={() => void applyWallpaper(option)}
                            aria-pressed={selected}
                          >
                            <span className="st-wallpaper__preview">
                              {previews[option.id] ? (
                                <img src={previews[option.id]} alt="" />
                              ) : (
                                <WallpaperSwatch option={option} />
                              )}
                              {selected && (
                                <span className="st-wallpaper__check" aria-hidden="true">
                                  <Icon name="check" size={14} />
                                </span>
                              )}
                            </span>
                            <span className="st-wallpaper__label">
                              {option.label}
                              {!option.available && (
                                <Badge tone="warning">Not installed</Badge>
                              )}
                              {selected && option.available && <Badge tone="success">In use</Badge>}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {selectedWallpaper && (
                      <p className="sg-small sg-muted st-note">
                        Selected: <strong>{selectedWallpaper.label}</strong>. Changes apply to the desktop immediately.
                      </p>
                    )}
                  </Card>
                </div>
              )}

              {section === "sound" && (
                <div className="st-sections">
                  <Card
                    title="Output volume"
                    subtitle="This controls the computer's speakers or headphones."
                    actions={
                      snapshot.volume.available && snapshot.volume.value !== null ? (
                        <Badge tone={snapshot.volume.muted ? "warning" : "info"}>
                          {snapshot.volume.muted ? "Muted" : `${snapshot.volume.value}%`}
                        </Badge>
                      ) : null
                    }
                  >
                    {snapshot.volume.available ? (
                      <div className="st-slider-block">
                        <div className="st-slider-value">
                          <Icon name="volume" size={22} />
                          <span>{volume}%</span>
                          {snapshot.volume.muted && <Badge tone="warning">Audio is muted</Badge>}
                        </div>
                        <input
                          className="st-slider"
                          type="range"
                          min={0}
                          max={150}
                          step={5}
                          value={volume}
                          aria-label="Output volume"
                          onChange={(event) => setVolume(Number(event.target.value))}
                          onPointerUp={() => void commitVolume(volume)}
                          onPointerCancel={() => void commitVolume(volume)}
                          onKeyUp={(event) => {
                            if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
                              void commitVolume(volume);
                            }
                          }}
                          disabled={busy !== null}
                        />
                        <div className="st-slider-scale" aria-hidden="true">
                          <span>Off</span>
                          <span>100%</span>
                          <span>150%</span>
                        </div>
                        <p className="sg-small sg-muted st-note">
                          Volume changes are saved by the audio system and verified after each change.
                          {snapshot.volume.muted
                            ? " Unmute from the desktop panel or the app you are using."
                            : ""}
                        </p>
                      </div>
                    ) : (
                      <Alert tone="warning" title="Sound controls are not available">
                        {snapshot.volume.error ?? "No audio output was found."} You can still use the volume control on the
                        desktop panel.
                      </Alert>
                    )}
                  </Card>
                </div>
              )}

              {section === "display" && (
                <div className="st-sections">
                  <Card
                    title="Screen brightness"
                    subtitle="Lowering brightness can make the screen easier on your eyes."
                    actions={
                      snapshot.brightness.available && snapshot.brightness.value !== null ? (
                        <Badge tone="info">{snapshot.brightness.value}%</Badge>
                      ) : null
                    }
                  >
                    {snapshot.brightness.available ? (
                      <div className="st-slider-block">
                        <div className="st-slider-value">
                          <Icon name="eye" size={22} />
                          <span>{brightness}%</span>
                        </div>
                        <input
                          className="st-slider"
                          type="range"
                          min={10}
                          max={100}
                          step={5}
                          value={brightness}
                          aria-label="Screen brightness"
                          onChange={(event) => setBrightness(Number(event.target.value))}
                          onPointerUp={() => void commitBrightness(brightness)}
                          onPointerCancel={() => void commitBrightness(brightness)}
                          onKeyUp={(event) => {
                            if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
                              void commitBrightness(brightness);
                            }
                          }}
                          disabled={busy !== null}
                        />
                        <div className="st-slider-scale" aria-hidden="true">
                          <span>Dimmer</span>
                          <span>Brighter</span>
                        </div>
                        <p className="sg-small sg-muted st-note">
                          The minimum is 10% so the screen never becomes unreadable.
                        </p>
                      </div>
                    ) : (
                      <Alert tone="warning" title="Brightness is not adjustable here">
                        {snapshot.brightness.error ?? "This device does not expose a brightness control."} External monitors
                        usually have their own buttons.
                      </Alert>
                    )}
                  </Card>
                </div>
              )}

              {section === "accessibility" && (
                <div className="st-sections">
                  <Card title="Text size" subtitle="Make text and controls larger across the desktop.">
                    {snapshot.dpi.available ? (
                      <div className="sg-stack">
                        <Segmented
                          label="Text size"
                          value={String(textSize)}
                          onChange={(next) => void applyTextSize(next === "120" ? 120 : 96)}
                          options={[
                            { value: "96", label: "Normal" },
                            { value: "120", label: "Larger" },
                          ]}
                        />
                        <div className="st-text-preview" style={{ fontSize: textSize === 120 ? 18 : 15 }}>
                          <strong>Reading is easier with the right size.</strong>
                          <span>This is how text will look across SafeguardOS applications.</span>
                        </div>
                        <p className="sg-small sg-muted st-note">
                          Larger text applies to the desktop and to applications that follow the system setting. Some
                          applications have their own zoom control.
                        </p>
                      </div>
                    ) : (
                      <Alert tone="warning" title="Text size is not adjustable here">
                        {snapshot.dpi.error ?? "The desktop settings service is unavailable."}
                      </Alert>
                    )}
                  </Card>

                  <Card title="Keyboard and focus" subtitle="Built into every SafeguardOS screen.">
                    <ul className="st-facts">
                      <li>
                        <Icon name="check" size={16} /> Use <span className="sg-kbd">Tab</span> and{" "}
                        <span className="sg-kbd">Shift</span> + <span className="sg-kbd">Tab</span> to move between controls.
                      </li>
                      <li>
                        <Icon name="check" size={16} /> A visible focus ring shows where you are.
                      </li>
                      <li>
                        <Icon name="check" size={16} /> Close dialogs with <span className="sg-kbd">Esc</span>.
                      </li>
                    </ul>
                  </Card>
                </div>
              )}

              {section === "about" && (
                <div className="st-sections">
                  <Card title="Your account">
                    <dl className="st-details">
                      <div>
                        <dt>Name</dt>
                        <dd>{snapshot.account.displayName}</dd>
                      </div>
                      <div>
                        <dt>Username</dt>
                        <dd className="sg-mono">{snapshot.account.username}</dd>
                      </div>
                      <div>
                        <dt>Account type</dt>
                        <dd>
                          <Badge tone="info">Managed child account</Badge>
                        </dd>
                      </div>
                    </dl>
                  </Card>

                  <Card title="This computer">
                    <dl className="st-details">
                      <div>
                        <dt>System</dt>
                        <dd>{snapshot.device.osName}</dd>
                      </div>
                      <div>
                        <dt>Version</dt>
                        <dd className="sg-mono">{snapshot.device.osVersion}</dd>
                      </div>
                      <div>
                        <dt>Device name</dt>
                        <dd className="sg-mono">{snapshot.device.hostname}</dd>
                      </div>
                    </dl>
                  </Card>

                  <Card title="Managed by a parent" subtitle="These protections are real and enforced by the operating system.">
                    <ul className="st-facts st-facts--muted">
                      <li>
                        <Icon name="shield" size={16} /> Approved websites only, checked on every visit.
                      </li>
                      <li>
                        <Icon name="lock" size={16} /> Other browsers and direct network connections are restricted.
                      </li>
                      <li>
                        <Icon name="calendar" size={16} /> Computer times and daily limits are set in Parent Mode.
                      </li>
                      <li>
                        <Icon name="grid" size={16} /> Applications are approved by a parent before they can start.
                      </li>
                      <li>
                        <Icon name="download" size={16} /> Applications cannot be installed from this account.
                      </li>
                    </ul>
                    <p className="sg-small sg-muted st-note">
                      Parents can see website names and allow/block decisions, app launches, time used and access requests.
                      SafeguardOS does not record keystrokes, passwords, screenshots, or the contents of pages and messages.
                    </p>
                  </Card>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {toast && (
        <div className={`st-toast st-toast--${toast.tone}`} role="status" aria-live="polite">
          <Icon name={toast.tone === "success" ? "check" : "alert"} size={17} />
          <span>{toast.message}</span>
          <button type="button" className="st-toast__close" aria-label="Dismiss message" onClick={() => setToast(null)}>
            <Icon name="close" size={13} />
          </button>
        </div>
      )}
    </div>
  );
}
