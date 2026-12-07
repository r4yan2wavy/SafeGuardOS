import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  AppInfo,
  ChildStatus,
  ChildSummary,
  MethodName,
  MethodParams,
  MethodResult,
  WebsiteTile,
} from "@shared/types";
import { formatDuration, hostAccent, initialsFor, titleCase } from "@shared/format";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Field,
  Icon,
  Loading,
  LogoMark,
  Modal,
  TextArea,
  TextInput,
  Wordmark,
  type IconName,
} from "@shared/ui";
import {
  filterApps,
  filterWebsites,
  firstName,
  greetingFor,
  remainingLabel,
  restrictionFor,
  validateRequestHost,
} from "./logic";

type Phase =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      child: ChildSummary;
      websites: WebsiteTile[];
      apps: AppInfo[];
      status: ChildStatus;
    };

type RequestOutcome = {
  status: "pending" | "already_pending" | "already_approved";
  hostname: string;
};

const KNOWN_ICONS: IconName[] = [
  "globe",
  "book",
  "edit",
  "grid",
  "chart",
  "calendar",
  "settings",
  "star",
  "eye",
  "home",
  "shield",
  "activity",
];

function appIcon(app: AppInfo): IconName {
  if ((KNOWN_ICONS as string[]).includes(app.icon)) return app.icon as IconName;
  const category = app.category.toLowerCase();
  if (category.includes("internet")) return "globe";
  if (category.includes("learn")) return "book";
  if (category.includes("creat")) return "edit";
  if (category.includes("util")) return "grid";
  return "grid";
}

async function request<M extends MethodName>(method: M, params?: MethodParams<M>): Promise<MethodResult<M>> {
  return window.safeguard.request(method, params);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

export function App() {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [now, setNow] = useState(() => new Date());
  const [query, setQuery] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestHost, setRequestHost] = useState("");
  const [requestNote, setRequestNote] = useState("");
  const [requestError, setRequestError] = useState<string | null>(null);
  const [requestOutcome, setRequestOutcome] = useState<RequestOutcome | null>(null);
  const [requestBusy, setRequestBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [launching, setLaunching] = useState<string | null>(null);

  const load = useCallback(async () => {
    setPhase({ kind: "loading" });
    try {
      await request("child.bootstrap", {});
      const [home, status] = await Promise.all([request("child.home", {}), request("child.status", {})]);
      setPhase({
        kind: "ready",
        child: home.child,
        websites: home.websites,
        apps: home.apps.filter((app) => app.approved),
        status,
      });
    } catch (error) {
      setPhase({ kind: "error", message: errorMessage(error) });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const refresh = async () => {
      try {
        const status = await request("child.status", {});
        setPhase((current) => (current.kind === "ready" ? { ...current, status } : current));
      } catch {
        // Status refresh failures are surfaced the next time an action is tried.
      }
    };
    const timer = window.setInterval(() => void refresh(), 30_000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  const restriction = phase.kind === "ready" ? restrictionFor(phase.status) : null;
  const restricted = restriction?.restricted ?? false;

  const filteredWebsites = useMemo(
    () => (phase.kind === "ready" ? filterWebsites(phase.websites, query) : []),
    [phase, query],
  );
  const filteredApps = useMemo(
    () => (phase.kind === "ready" ? filterApps(phase.apps, query) : []),
    [phase, query],
  );
  const clock = useMemo(
    () =>
      new Intl.DateTimeFormat(undefined, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).format(now),
    [now],
  );
  const dateLine = useMemo(
    () => new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(now),
    [now],
  );

  const openRequest = (hostname = "") => {
    setRequestHost(hostname);
    setRequestNote("");
    setRequestError(null);
    setRequestOutcome(null);
    setRequestOpen(true);
  };

  const submitRequest = async () => {
    setRequestError(null);
    setRequestOutcome(null);
    const validation = validateRequestHost(requestHost);
    if (!validation.ok) {
      setRequestError(validation.message);
      return;
    }
    setRequestBusy(true);
    try {
      const result = await window.launcher.requestAccess(validation.hostname, requestNote.trim() || null);
      setRequestOutcome({ status: result.status, hostname: validation.hostname });
    } catch (error) {
      setRequestError(errorMessage(error));
    } finally {
      setRequestBusy(false);
    }
  };

  const openWebsite = async (site: WebsiteTile) => {
    setActionMessage(null);
    try {
      await window.launcher.openWebsite(site.hostname);
    } catch (error) {
      setActionMessage(errorMessage(error));
    }
  };

  const launchApp = async (app: AppInfo) => {
    setActionMessage(null);
    setLaunching(app.id);
    try {
      await window.launcher.launchApp(app.id);
    } catch (error) {
      setActionMessage(errorMessage(error));
    } finally {
      setLaunching(null);
    }
  };

  const windowControl = (action: "minimise" | "maximise" | "close") => {
    void window.launcher.windowControl(action);
  };

  return (
    <div className="lb-root">
      <header className="lb-titlebar">
        <div className="lb-brand">
          <LogoMark size={22} />
          <Wordmark size={14} tone="light" />
          <span className="lb-brand__divider" aria-hidden="true" />
          <span className="lb-brand__label">Home</span>
        </div>
        <div className="lb-titlebar__drag" />
        <div className="lb-window-actions">
          <button type="button" className="lb-window-btn" aria-label="Minimise" onClick={() => windowControl("minimise")}>
            <Icon name="minimise" size={15} />
          </button>
          <button type="button" className="lb-window-btn" aria-label="Maximise" onClick={() => windowControl("maximise")}>
            <Icon name="maximise" size={14} />
          </button>
          <button
            type="button"
            className="lb-window-btn lb-window-btn--close"
            aria-label="Close home"
            onClick={() => windowControl("close")}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      </header>

      {phase.kind === "loading" && (
        <div className="lb-centred">
          <div className="lb-loading-card">
            <LogoMark size={48} />
            <Loading label="Opening your home…" />
            <p className="sg-small sg-muted">Checking your approved websites and apps.</p>
          </div>
        </div>
      )}

      {phase.kind === "error" && (
        <div className="lb-centred">
          <section className="lb-state-card" role="alert">
            <span className="lb-state-card__icon">
              <Icon name="shield" size={26} />
            </span>
            <h1>SafeguardOS can&apos;t open your home right now</h1>
            <p>
              The protection service is unavailable, so approved websites and apps stay locked. This is deliberate: if
              SafeguardOS cannot check your rules, it does not let anything through.
            </p>
            <Alert tone="warning" title="Nothing has been changed">
              A parent can check the SafeguardOS system health from Parent Mode.
            </Alert>
            <div className="lb-state-card__actions">
              <Button variant="primary" icon="refresh" onClick={() => void load()}>
                Try again
              </Button>
              <Button variant="ghost" icon="help" onClick={() => setHelpOpen(true)}>
                Help
              </Button>
            </div>
            <p className="sg-small sg-muted lb-state-card__detail">{phase.message}</p>
          </section>
        </div>
      )}

      {phase.kind === "ready" && (
        <main className="lb-main">
          <section className="lb-hero">
            <div className="lb-hero__text">
              <div className="lb-hero__eyebrow">
                <span className="lb-hero__dot" aria-hidden="true" />
                Protected by SafeguardOS
              </div>
              <h1>
                {greetingFor(now)}, {firstName(phase.child.displayName)}.
              </h1>
              <p className="lb-hero__sub">
                {restricted
                  ? "Your home is paused for now."
                  : "Pick an approved website or app to get started."}
              </p>
              <div className="lb-hero__meta">
                <Badge tone={restricted ? "warning" : "success"}>
                  <Icon name={restricted ? "lock" : "check"} size={13} />
                  {restricted ? "Paused" : "Every visit checked"}
                </Badge>
                <span className="lb-hero__date">{dateLine}</span>
              </div>
            </div>
            <div className="lb-hero__side">
              <span className="lb-hero__clock">{clock}</span>
              {remainingLabel(phase.status) ? (
                <span className="lb-hero__remaining">{remainingLabel(phase.status)}</span>
              ) : (
                <span className="lb-hero__remaining">No daily limit today</span>
              )}
              <span className="lb-hero__usage">
                Used today: {formatDuration(phase.status.usageTodaySeconds)}
              </span>
            </div>
            <span className="lb-hero__ring" aria-hidden="true" />
          </section>

          {restriction && (
            <Alert
              tone={restriction.restricted ? "danger" : "warning"}
              title={restriction.title}
              action={
                <Button size="sm" variant="ghost" icon="help" onClick={() => setHelpOpen(true)}>
                  Help
                </Button>
              }
            >
              {restriction.detail}
            </Alert>
          )}

          {actionMessage && (
            <Alert tone="danger" title="That didn't open">
              {actionMessage}
            </Alert>
          )}

          <div className="lb-toolbar">
            <div className="lb-search">
              <Icon name="search" size={17} />
              <input
                className="lb-search__input"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search your websites and apps"
                aria-label="Search approved websites and apps"
              />
              {query && (
                <button type="button" className="lb-search__clear" aria-label="Clear search" onClick={() => setQuery("")}>
                  <Icon name="close" size={14} />
                </button>
              )}
            </div>
            <Button variant="secondary" icon="send" onClick={() => openRequest()} disabled={restricted}>
              Request a website
            </Button>
            <Button variant="ghost" icon="help" onClick={() => setHelpOpen(true)}>
              Help
            </Button>
          </div>

          <section className="lb-section" aria-labelledby="websites-heading">
            <div className="lb-section__head">
              <div>
                <h2 id="websites-heading">Websites</h2>
                <p>Only the websites a parent has approved can open.</p>
              </div>
              <Badge tone="info">{phase.websites.length} approved</Badge>
            </div>

            {phase.websites.length === 0 ? (
              <div className="lb-empty-card">
                <EmptyState
                  icon="globe"
                  title="No websites approved yet"
                  description="Ask a parent to approve a website from Parent Mode. You can send a request from here."
                  action={
                    <Button variant="primary" size="sm" icon="send" onClick={() => openRequest()} disabled={restricted}>
                      Request a website
                    </Button>
                  }
                />
              </div>
            ) : filteredWebsites.length === 0 ? (
              <div className="lb-empty-card">
                <EmptyState icon="search" title="No matching websites" description="Try a different search." />
              </div>
            ) : (
              <div className="lb-grid">
                {filteredWebsites.map((site) => {
                  const accent = hostAccent(site.hostname);
                  return (
                    <button
                      key={site.ruleId}
                      type="button"
                      className="lb-tile lb-site"
                      onClick={() => void openWebsite(site)}
                      disabled={restricted}
                      title={restricted ? "Paused until computer time is available" : `Open ${site.label}`}
                    >
                      <span
                        className="lb-tile__badge"
                        style={{ background: `linear-gradient(135deg, ${accent.from}, ${accent.to})` }}
                        aria-hidden="true"
                      >
                        {initialsFor(site.hostname)}
                      </span>
                      <span className="lb-tile__body">
                        <span className="lb-tile__title">{site.label}</span>
                        <span className="lb-tile__sub">{site.displayHost}</span>
                      </span>
                      <span className="lb-tile__aside">
                        {site.category && <span className="lb-tile__category">{titleCase(site.category)}</span>}
                        <Icon name="external" size={16} />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section className="lb-section" aria-labelledby="apps-heading">
            <div className="lb-section__head">
              <div>
                <h2 id="apps-heading">Applications</h2>
                <p>A parent chooses which applications appear here and are allowed to start.</p>
              </div>
              <Badge tone="info">{phase.apps.length} approved</Badge>
            </div>

            {phase.apps.length === 0 ? (
              <div className="lb-empty-card">
                <EmptyState
                  icon="grid"
                  title="No applications approved yet"
                  description="A parent can approve applications from the Applications page in Parent Mode."
                />
              </div>
            ) : filteredApps.length === 0 ? (
              <div className="lb-empty-card">
                <EmptyState icon="search" title="No matching applications" description="Try a different search." />
              </div>
            ) : (
              <div className="lb-grid lb-grid--apps">
                {filteredApps.map((app) => (
                  <button
                    key={app.id}
                    type="button"
                    className="lb-tile lb-app"
                    onClick={() => void launchApp(app)}
                    disabled={restricted || launching !== null}
                    title={restricted ? "Paused until computer time is available" : `Open ${app.name}`}
                  >
                    <span className="lb-app__icon" aria-hidden="true">
                      {launching === app.id ? <span className="sg-spinner" /> : <Icon name={appIcon(app)} size={22} />}
                    </span>
                    <span className="lb-tile__body">
                      <span className="lb-tile__title">{app.name}</span>
                      <span className="lb-tile__sub">{app.description}</span>
                    </span>
                    <span className="lb-tile__aside">
                      <span className="lb-tile__category">{titleCase(app.category)}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <footer className="lb-footer">
            <p>
              <Icon name="shield" size={15} /> SafeguardOS records website names, allow/block decisions, app launches and
              time used. It never records page contents, passwords, keystrokes, or private messages.
            </p>
            <div className="lb-footer__actions">
              <Button size="sm" variant="ghost" icon="send" onClick={() => openRequest()} disabled={restricted}>
                Request access
              </Button>
              <Button size="sm" variant="ghost" icon="help" onClick={() => setHelpOpen(true)}>
                How this works
              </Button>
            </div>
          </footer>
        </main>
      )}

      <Modal
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        title="How SafeguardOS works"
        description="A safer place to explore, with a parent keeping the boundaries."
        wide
        footer={<Button onClick={() => setHelpOpen(false)}>Close</Button>}
      >
        <div className="lb-help">
          <section>
            <h3>
              <Icon name="shield" size={17} /> Every website is checked
            </h3>
            <p>
              Only websites a parent has approved can open. If an approved page links to somewhere new, that new place is
              checked separately — approval never spreads automatically. Direct IP addresses and unsupported links are
              blocked.
            </p>
          </section>
          <section>
            <h3>
              <Icon name="users" size={17} /> What a parent can see
            </h3>
            <p>
              Parents can see which website names were allowed or blocked, which approved apps were opened, how long the
              computer was used, and requests you send. Activity is stored on this computer, not uploaded to a cloud
              service.
            </p>
          </section>
          <section>
            <h3>
              <Icon name="eye" size={17} /> What stays private
            </h3>
            <p>
              SafeguardOS does not capture passwords, keystrokes, screenshots, page contents, private messages, camera or
              microphone input. Website logs store the hostname only — not the pages you read or anything you type.
            </p>
          </section>
          <section>
            <h3>
              <Icon name="send" size={17} /> Need a new website or app?
            </h3>
            <p>
              Use <strong>Request a website</strong>. A parent will see the request in Parent Mode and can approve it. If
              the computer is paused or outside allowed hours, apps and websites stay locked until the next allowed time.
            </p>
          </section>
          <Alert tone="info" title="No bypass needed">
            This protection is enforced by the operating system, not just by this screen. Other browsers and direct network
            connections are restricted for this account.
          </Alert>
        </div>
      </Modal>

      <Modal
        open={requestOpen}
        onClose={() => {
          if (!requestBusy) setRequestOpen(false);
        }}
        dismissible={!requestBusy}
        title="Ask a parent for access"
        description="Requests do not grant access automatically. A parent decides in Parent Mode."
        footer={
          requestOutcome ? (
            <Button variant="primary" onClick={() => setRequestOpen(false)}>
              Done
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => setRequestOpen(false)} disabled={requestBusy}>
                Cancel
              </Button>
              <Button variant="primary" icon="send" loading={requestBusy} onClick={() => void submitRequest()}>
                Send request
              </Button>
            </>
          )
        }
      >
        {requestOutcome ? (
          <div className="sg-stack" style={{ paddingBottom: 12 }}>
            {requestOutcome.status === "pending" && (
              <Alert tone="success" title="Request sent">
                {requestOutcome.hostname} is waiting for a parent to review. You can keep using your approved websites and
                apps meanwhile.
              </Alert>
            )}
            {requestOutcome.status === "already_pending" && (
              <Alert tone="info" title="Already waiting">
                There is already a pending request for {requestOutcome.hostname}. A parent has not reviewed it yet.
              </Alert>
            )}
            {requestOutcome.status === "already_approved" && (
              <Alert tone="success" title="Already approved">
                {requestOutcome.hostname} is already approved. If it is not in your websites list, ask a parent to check it.
              </Alert>
            )}
          </div>
        ) : (
          <div className="sg-stack" style={{ paddingBottom: 12 }}>
            <Field label="Website address" htmlFor="request-host" hint="A hostname such as nationalgeographic.com.">
              <TextInput
                id="request-host"
                value={requestHost}
                onChange={(event) => setRequestHost(event.target.value)}
                placeholder="example.com"
                autoComplete="off"
                spellCheck={false}
                invalid={Boolean(requestError)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !requestBusy) {
                    event.preventDefault();
                    void submitRequest();
                  }
                }}
              />
            </Field>
            <Field
              label="Why would you like it? (optional)"
              htmlFor="request-note"
              hint={`${requestNote.length}/200 characters — only a parent can read this.`}
            >
              <TextArea
                id="request-note"
                value={requestNote}
                maxLength={200}
                onChange={(event) => setRequestNote(event.target.value)}
                placeholder="For example: this site has my science homework."
              />
            </Field>
            {requestError && (
              <Alert tone="danger" title="That request could not be sent">
                {requestError}
              </Alert>
            )}
            <Alert tone="info">
              The request includes the website name, the time and your optional note. It never includes pages you visited.
            </Alert>
          </div>
        )}
      </Modal>
    </div>
  );
}
