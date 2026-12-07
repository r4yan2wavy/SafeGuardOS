import { useCallback, useEffect, useMemo, useState } from "react";
import type { AppInfo, ScheduleWindow, SetupConfigureInput, SetupStatus } from "@shared/types";
import {
  assessPassword,
  defaultApprovedAppIds,
  defaultScheduleWindows,
  scheduleSummary,
  validateChildPassword,
  validateDisplayName,
  validateParentPassword,
  validateSchedule,
  validateSiteInput,
  validateUsername,
} from "./logic";
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Icon,
  Loading,
  LogoMark,
  PageHeader,
  TextInput,
  Toggle,
  Wordmark,
  type IconName,
} from "@shared/ui";

type Step =
  | "welcome"
  | "parent"
  | "child"
  | "region"
  | "websites"
  | "apps"
  | "schedule"
  | "review"
  | "done"
  | "recovery"
  | "configured";

type AccountValues = { username: string; displayName: string; password: string; confirm: string };
type DayWindow = { enabled: boolean; start: string; end: string };

const STEPS: Array<{ id: Step; label: string; description: string; icon: IconName }> = [
  { id: "welcome", label: "Welcome", description: "What SafeguardOS is", icon: "shield" },
  { id: "parent", label: "Parent account", description: "The administrator", icon: "user" },
  { id: "child", label: "Child account", description: "A restricted profile", icon: "users" },
  { id: "region", label: "Region", description: "Time zone and language", icon: "globe" },
  { id: "websites", label: "Websites", description: "Initial approvals", icon: "globe" },
  { id: "apps", label: "Applications", description: "What can open", icon: "grid" },
  { id: "schedule", label: "Schedule", description: "Time limits", icon: "calendar" },
  { id: "review", label: "Finish", description: "Review and apply", icon: "check" },
];

const FALLBACK_TIMEZONES = [
  "UTC",
  "Europe/London",
  "Europe/Dublin",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Madrid",
  "Europe/Rome",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Toronto",
  "America/Sao_Paulo",
  "Asia/Tokyo",
  "Asia/Singapore",
  "Asia/Kolkata",
  "Australia/Sydney",
  "Australia/Perth",
  "Africa/Johannesburg",
  "Pacific/Auckland",
];

const TIMEZONES: string[] = (() => {
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
    const list = supported?.("timeZone");
    return list && list.length > 0 ? list.slice().sort() : FALLBACK_TIMEZONES;
  } catch {
    return FALLBACK_TIMEZONES;
  }
})();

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

function emptyAccount(): AccountValues {
  return { username: "", displayName: "", password: "", confirm: "" };
}

function initialWindows(): Record<number, DayWindow> {
  const map: Record<number, DayWindow> = {};
  for (const entry of defaultScheduleWindows()) {
    map[entry.weekday] = { enabled: true, start: entry.start, end: entry.end };
  }
  return map;
}

function localTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "SafeguardOS could not complete that step.";
}

function PasswordMeter({ password, parent }: { password: string; parent: boolean }) {
  const assessment = assessPassword(password);
  return (
    <div className="sw-meter" aria-live="polite">
      <div className="sw-meter__bars" aria-hidden="true">
        {[1, 2, 3, 4].map((level) => (
          <span
            key={level}
            className={`sw-meter__bar ${assessment.score >= level ? `sw-meter__bar--${assessment.score}` : ""}`}
          />
        ))}
      </div>
      <span className="sw-meter__label">
        {password ? assessment.label : parent ? "Use a strong password" : "Choose a password"}
      </span>
      {parent && password && (
        <ul className="sw-meter__checks">
          {assessment.checks.map((check) => (
            <li key={check.label} className={check.met ? "is-met" : ""}>
              <Icon name={check.met ? "check" : "x"} size={12} />
              {check.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AccountFields({
  mode,
  values,
  errors,
  showPasswords,
  onShowPasswords,
  onChange,
  disabled,
}: {
  mode: "parent" | "child";
  values: AccountValues;
  errors: { username?: string | null; displayName?: string | null; password?: string | null; confirm?: string | null };
  showPasswords: boolean;
  onShowPasswords: (next: boolean) => void;
  onChange: (field: keyof AccountValues, value: string) => void;
  disabled: boolean;
}) {
  const idPrefix = mode;
  return (
    <div className="sw-fields">
      <div className="sw-field-row">
        <Field
          label="Username"
          htmlFor={`${idPrefix}-username`}
          hint="Lowercase letters, numbers, underscores or dashes. This is the Linux account name."
          error={errors.username}
        >
          <TextInput
            id={`${idPrefix}-username`}
            value={values.username}
            onChange={(event) => onChange("username", event.target.value)}
            autoComplete="username"
            spellCheck={false}
            invalid={Boolean(errors.username)}
            disabled={disabled}
            placeholder={mode === "parent" ? "parent" : "ava"}
          />
        </Field>
        <Field label="Display name" htmlFor={`${idPrefix}-display`} hint="Shown on the login screen." error={errors.displayName}>
          <TextInput
            id={`${idPrefix}-display`}
            value={values.displayName}
            onChange={(event) => onChange("displayName", event.target.value)}
            autoComplete="name"
            invalid={Boolean(errors.displayName)}
            disabled={disabled}
            placeholder={mode === "parent" ? "Alex Reed" : "Ava Reed"}
          />
        </Field>
      </div>

      <div className="sw-field-row">
        <Field
          label="Password"
          htmlFor={`${idPrefix}-password`}
          hint={mode === "parent" ? "At least 12 characters. Do not reuse another account's password." : "At least 8 characters."}
          error={errors.password}
        >
          <TextInput
            id={`${idPrefix}-password`}
            type={showPasswords ? "text" : "password"}
            value={values.password}
            onChange={(event) => onChange("password", event.target.value)}
            autoComplete="new-password"
            invalid={Boolean(errors.password)}
            disabled={disabled}
          />
        </Field>
        <Field label="Confirm password" htmlFor={`${idPrefix}-confirm`} error={errors.confirm}>
          <TextInput
            id={`${idPrefix}-confirm`}
            type={showPasswords ? "text" : "password"}
            value={values.confirm}
            onChange={(event) => onChange("confirm", event.target.value)}
            autoComplete="new-password"
            invalid={Boolean(errors.confirm)}
            disabled={disabled}
          />
        </Field>
      </div>

      <div className="sw-row-between">
        <Toggle
          checked={showPasswords}
          onChange={onShowPasswords}
          label="Show passwords"
          description="Visible only on this screen. Passwords are never stored in plain text."
        />
      </div>

      <PasswordMeter password={values.password} parent={mode === "parent"} />
    </div>
  );
}

export function App() {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [apps, setApps] = useState<AppInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("welcome");
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showPasswords, setShowPasswords] = useState(false);

  const [parent, setParent] = useState<AccountValues>(emptyAccount);
  const [child, setChild] = useState<AccountValues>(emptyAccount);
  const [timezone, setTimezone] = useState(localTimezone);
  const [sites, setSites] = useState<Array<{ hostname: string; includeSubdomains: boolean }>>([]);
  const [siteInput, setSiteInput] = useState("");
  const [siteSubdomains, setSiteSubdomains] = useState(false);
  const [siteError, setSiteError] = useState<string | null>(null);
  const [approvedApps, setApprovedApps] = useState<Set<string>>(new Set());
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [limitEnabled, setLimitEnabled] = useState(true);
  const [dailyLimit, setDailyLimit] = useState(120);
  const [dayWindows, setDayWindows] = useState<Record<number, DayWindow>>(initialWindows);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  const [recoveryInput, setRecoveryInput] = useState("");
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryConfirm, setRecoveryConfirm] = useState("");
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryDone, setRecoveryDone] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [nextStatus, catalog] = await Promise.all([window.setup.status(), window.setup.catalog()]);
      setStatus(nextStatus);
      setApps(catalog.apps);
      setApprovedApps(new Set(defaultApprovedAppIds(catalog.apps)));
      setTimezone(nextStatus.timezone || localTimezone());
      if (!nextStatus.setupAllowed) {
        setStep(nextStatus.recoveryAllowed ? "recovery" : "configured");
      } else if (nextStatus.complete) {
        setStep(nextStatus.recoveryAllowed ? "recovery" : "configured");
      } else {
        setStep("welcome");
      }
    } catch (caught) {
      setLoadError(messageOf(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setAttempted(false);
    setError(null);
  }, [step]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 3000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const parentExists = status?.parentExists ?? false;
  const childExists = status?.childExists ?? false;
  const parentUsernameCreated = status?.parentUsername ?? null;
  const childUsernameCreated = status?.childUsername ?? null;

  const parentErrors = useMemo(() => {
    if (parentExists) return {};
    return {
      username: validateUsername(parent.username),
      displayName: validateDisplayName(parent.displayName),
      password: validateParentPassword(parent.password),
      confirm:
        parent.confirm && parent.confirm !== parent.password
          ? "The passwords do not match."
          : parent.password && !parent.confirm
            ? "Confirm the parent password."
            : null,
    };
  }, [parent, parentExists]);

  const childErrors = useMemo(() => {
    if (childExists) return {};
    const username = validateUsername(child.username);
    const compareTo = (parentUsernameCreated ?? parent.username).trim();
    const duplicate =
      username === null && compareTo && child.username.trim().toLowerCase() === compareTo.toLowerCase()
        ? "Choose a different username from the parent account."
        : null;
    return {
      username: username ?? duplicate,
      displayName: validateDisplayName(child.displayName),
      password: validateChildPassword(child.password),
      confirm:
        child.confirm && child.confirm !== child.password
          ? "The passwords do not match."
          : child.password && !child.confirm
            ? "Confirm the child password."
            : null,
    };
  }, [child, childExists, parent, parentUsernameCreated]);

  const parentValid = parentExists || Object.values(parentErrors).every((value) => !value);
  const childValid = childExists || Object.values(childErrors).every((value) => !value);

  const enabledWindows: ScheduleWindow[] = useMemo(
    () =>
      Object.entries(dayWindows)
        .filter(([, value]) => value.enabled)
        .map(([day, value]) => ({ weekday: Number(day), start: value.start, end: value.end }))
        .sort((a, b) => a.weekday - b.weekday),
    [dayWindows],
  );

  const scheduleError = useMemo(
    () =>
      validateSchedule({
        enabled: scheduleEnabled,
        dailyLimitMinutes: scheduleEnabled && limitEnabled ? dailyLimit : null,
        windows: enabledWindows,
      }),
    [scheduleEnabled, limitEnabled, dailyLimit, enabledWindows],
  );

  const timezoneOptions = useMemo(() => {
    const values = new Set(TIMEZONES);
    if (timezone) values.add(timezone);
    return Array.from(values).sort();
  }, [timezone]);

  const nextAfterWelcome: Step = !parentExists ? "parent" : !childExists ? "child" : "region";
  const stepIndex = STEPS.findIndex((entry) => entry.id === step);
  const inSetupFlow = stepIndex >= 0;

  const goTo = (next: Step) => {
    setError(null);
    setAttempted(false);
    setStep(next);
  };

  const primaryDisabled =
    busy !== null ||
    (step === "parent" && !parentValid) ||
    (step === "child" && !childValid) ||
    (step === "region" && !timezone) ||
    (step === "schedule" && Boolean(scheduleError));

  const createParentAccount = async () => {
    setAttempted(true);
    if (!parentValid) return;
    if (parentExists) {
      goTo("child");
      return;
    }
    setBusy("parent");
    setError(null);
    try {
      await window.setup.createParent(parent.username.trim(), parent.displayName.trim(), parent.password);
      setStatus((current) =>
        current ? { ...current, parentExists: true, parentUsername: parent.username.trim() } : current,
      );
      setParent((current) => ({ ...current, password: "", confirm: "" }));
      goTo("child");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  };

  const createChildAccount = async () => {
    setAttempted(true);
    if (!childValid) return;
    if (childExists) {
      goTo("region");
      return;
    }
    setBusy("child");
    setError(null);
    try {
      await window.setup.createChild(child.username.trim(), child.displayName.trim(), child.password);
      setStatus((current) =>
        current ? { ...current, childExists: true, childUsername: child.username.trim() } : current,
      );
      setChild((current) => ({ ...current, password: "", confirm: "" }));
      goTo("region");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  };

  const addSite = () => {
    setSiteError(null);
    const validation = validateSiteInput(siteInput, sites);
    if (!validation.ok) {
      setSiteError(validation.message);
      return;
    }
    setSites((current) => [...current, { hostname: validation.hostname, includeSubdomains: siteSubdomains }]);
    setSiteInput("");
    setSiteSubdomains(false);
  };

  const finishSetup = async () => {
    setAttempted(true);
    if (scheduleError) return;
    setBusy("finish");
    setError(null);
    const schedule = scheduleEnabled
      ? {
          enabled: true,
          dailyLimitMinutes: limitEnabled ? dailyLimit : null,
          windows: enabledWindows,
        }
      : null;
    const payload: SetupConfigureInput = {
      timezone,
      sites: sites.map((site) => ({
        hostname: site.hostname,
        includeSubdomains: site.includeSubdomains,
        label: null,
      })),
      approvedAppIds: Array.from(approvedApps),
      schedule,
    };
    try {
      await window.setup.configure(payload);
      const result = await window.setup.finish();
      setRecoveryCode(result.recoveryCode);
      setStatus((current) =>
        current ? { ...current, complete: true, setupAllowed: false, recoveryAllowed: false } : current,
      );
      setParent(emptyAccount());
      setChild(emptyAccount());
      setStep("done");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  };

  const primaryAction = async () => {
    if (busy) return;
    setError(null);
    switch (step) {
      case "welcome":
        goTo(nextAfterWelcome);
        break;
      case "parent":
        await createParentAccount();
        break;
      case "child":
        await createChildAccount();
        break;
      case "region":
        if (!timezone) {
          setAttempted(true);
          return;
        }
        goTo("websites");
        break;
      case "websites":
        goTo("apps");
        break;
      case "apps":
        goTo("schedule");
        break;
      case "schedule":
        setAttempted(true);
        if (!scheduleError) goTo("review");
        break;
      case "review":
        await finishSetup();
        break;
      default:
        break;
    }
  };

  const goBack = () => {
    const order: Step[] = ["welcome", "parent", "child", "region", "websites", "apps", "schedule", "review"];
    const index = order.indexOf(step);
    if (index > 0 && order[index - 1]) goTo(order[index - 1]!);
  };

  const primaryLabel = (() => {
    switch (step) {
      case "welcome":
        return "Get started";
      case "parent":
        return parentExists ? "Continue" : "Create parent account";
      case "child":
        return childExists ? "Continue" : "Create child account";
      case "region":
        return "Continue";
      case "websites":
        return "Continue";
      case "apps":
        return "Continue";
      case "schedule":
        return "Continue";
      case "review":
        return "Set up SafeguardOS";
      default:
        return "Continue";
    }
  })();

  const logout = async () => {
    setLoggingOut(true);
    setLogoutError(null);
    try {
      await window.setup.logout();
    } catch (caught) {
      setLogoutError(messageOf(caught));
    } finally {
      setLoggingOut(false);
    }
  };

  const copyRecovery = async () => {
    if (!recoveryCode) return;
    setCopyError(null);
    try {
      await window.setup.copyText(recoveryCode);
      setCopied(true);
    } catch (caught) {
      setCopyError(messageOf(caught));
    }
  };

  const submitRecovery = async () => {
    setRecoveryError(null);
    if (!recoveryInput.trim()) {
      setRecoveryError("Enter the recovery code.");
      return;
    }
    if (recoveryPassword.length < 12) {
      setRecoveryError("Choose a new parent password with at least 12 characters.");
      return;
    }
    if (recoveryPassword !== recoveryConfirm) {
      setRecoveryError("The new passwords do not match.");
      return;
    }
    setBusy("recovery");
    try {
      await window.setup.recovery(recoveryInput.trim(), recoveryPassword);
      setRecoveryDone(true);
      setRecoveryPassword("");
      setRecoveryConfirm("");
      setRecoveryInput("");
    } catch (caught) {
      setRecoveryError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  };

  const windowControl = (action: "minimise" | "maximise" | "close") => {
    void window.setup.windowControl(action);
  };

  const toggleApp = (id: string) => {
    setApprovedApps((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const setDay = (day: number, patch: Partial<DayWindow>) => {
    setDayWindows((current) => {
      const existing = current[day];
      if (!existing) return current;
      return { ...current, [day]: { ...existing, ...patch } };
    });
  };

  const fillPreset = () => {
    setDayWindows(initialWindows());
    setScheduleEnabled(true);
    setLimitEnabled(true);
    setDailyLimit(120);
  };

  const renderSidebar = () => (
    <aside className="sw-sidebar">
      <div className="sw-sidebar__brand">
        <LogoMark size={30} />
        <span>
          <Wordmark size={16} tone="light" />
          <span className="sw-sidebar__tagline">A safer place to explore.</span>
        </span>
      </div>
      <ol className="sw-steps" aria-label="Setup steps">
        {STEPS.map((entry, index) => {
          const completed = inSetupFlow && index < stepIndex;
          const active = entry.id === step;
          return (
            <li
              key={entry.id}
              className={`sw-step ${active ? "sw-step--active" : ""} ${completed ? "sw-step--complete" : ""}`}
              aria-current={active ? "step" : undefined}
            >
              <span className="sw-step__number" aria-hidden="true">
                {completed ? <Icon name="check" size={13} /> : index + 1}
              </span>
              <span className="sw-step__text">
                <span className="sw-step__label">{entry.label}</span>
                <span className="sw-step__desc">{entry.description}</span>
              </span>
            </li>
          );
        })}
      </ol>
      <div className="sw-sidebar__footer">
        <p>Setup runs locally on this computer. No account, subscription, or internet connection is required.</p>
      </div>
    </aside>
  );

  return (
    <div className="sw-root">
      <header className="sw-titlebar">
        <div className="sw-titlebar__brand">
          <LogoMark size={20} />
          <Wordmark size={13} tone="light" />
          <span className="sw-titlebar__divider" aria-hidden="true" />
          <span className="sw-titlebar__label">Setup</span>
        </div>
        <div className="sw-titlebar__drag" />
        <div className="sw-window-actions">
          <button type="button" className="sw-window-btn" aria-label="Minimise" onClick={() => windowControl("minimise")}>
            <Icon name="minimise" size={15} />
          </button>
          <button type="button" className="sw-window-btn" aria-label="Maximise" onClick={() => windowControl("maximise")}>
            <Icon name="maximise" size={14} />
          </button>
          <button
            type="button"
            className="sw-window-btn sw-window-btn--close"
            aria-label="Close setup"
            onClick={() => windowControl("close")}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      </header>

      {loading ? (
        <div className="sw-centred">
          <div className="sw-loading-card">
            <LogoMark size={52} />
            <Loading label="Preparing SafeguardOS setup…" />
            <p className="sg-small sg-muted">Checking the local setup service.</p>
          </div>
        </div>
      ) : loadError || !status ? (
        <div className="sw-centred">
          <div className="sw-state-card" role="alert">
            <span className="sw-state-card__icon">
              <Icon name="shield" size={26} />
            </span>
            <h1>Setup can&apos;t start right now</h1>
            <p>
              SafeguardOS could not reach its local setup service. Setup never falls back to a weaker mode — nothing has
              been created or changed.
            </p>
            <Alert tone="danger">{loadError ?? "The setup service is unavailable."}</Alert>
            <div className="sw-state-card__actions">
              <Button variant="primary" icon="refresh" onClick={() => void load()}>
                Try again
              </Button>
              <Button variant="ghost" icon="logout" onClick={() => void logout()}>
                Sign out
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="sw-shell">
          {inSetupFlow && renderSidebar()}

          <div className={`sw-main ${inSetupFlow ? "" : "sw-main--solo"}`}>
            <div className="sw-content">
              {step === "welcome" && (
                <div className="sw-welcome">
                  <div className="sw-welcome__hero">
                    <span className="sw-welcome__eyebrow">
                      <span className="sw-dot" aria-hidden="true" />
                      First-time setup
                    </span>
                    <h1>
                      Welcome to <span>SafeguardOS</span>
                    </h1>
                    <p className="sw-welcome__lead">
                      A parent-managed computer that looks and feels like a normal computer — with one important
                      difference: every website and application is deliberately approved.
                    </p>
                    <div className="sw-welcome__badges">
                      <Badge tone="info">Local only</Badge>
                      <Badge tone="success">Real Linux security</Badge>
                      <Badge tone="neutral">No subscription</Badge>
                    </div>
                    <span className="sw-welcome__ring" aria-hidden="true" />
                  </div>

                  <div className="sw-welcome__grid">
                    <Card title="Two accounts, real separation">
                      <p className="sw-copy">
                        The parent account is the administrator. The child account is a restricted Linux account that
                        cannot change safety rules, install software, or switch itself into parent mode.
                      </p>
                    </Card>
                    <Card title="Strict website approval">
                      <p className="sw-copy">
                        Approved websites are decided one destination at a time. A link from an approved site to an
                        unapproved one is blocked — and the child can ask you for access.
                      </p>
                    </Card>
                    <Card title="Protection beyond the browser">
                      <p className="sw-copy">
                        Network access for the child account is routed through a managed proxy and locked by the
                        operating-system firewall. Other browsers and direct IP connections are blocked by default.
                      </p>
                    </Card>
                    <Card title="What you'll set up">
                      <p className="sw-copy">
                        A parent password, a child account, your time zone, initial approved websites and applications,
                        and an optional computer schedule. It takes about ten minutes.
                      </p>
                    </Card>
                  </div>
                </div>
              )}

              {step === "parent" && (
                <>
                  <PageHeader
                    eyebrow="Step 2 of 8"
                    title="Create the parent account"
                    description="This account administers SafeguardOS. It can open Parent Mode, manage rules, install approved system updates, and recover access."
                  />
                  {parentExists ? (
                    <div className="sw-stack">
                      <Alert tone="success" title="Parent account already created">
                        <strong>{parentUsernameCreated}</strong> already exists. Continue to the child account; the parent
                        password can be changed later from Parent Mode.
                      </Alert>
                      <Card title="Why this account matters">
                        <p className="sw-copy">
                          The parent account has real administrator rights on this Linux system. The child account never
                          receives those rights, even if a setting in an application is changed.
                        </p>
                      </Card>
                    </div>
                  ) : (
                    <div className="sw-stack">
                      <Alert tone="info" title="Use a password you do not reuse elsewhere">
                        The password is stored as a strong Linux hash (yescrypt) and is never written to the SafeguardOS
                        database. You will need it to enter Parent Mode and to approve changes.
                      </Alert>
                      <Card>
                        <AccountFields
                          mode="parent"
                          values={parent}
                          errors={
                            attempted
                              ? parentErrors
                              : {
                                  username: parent.username ? parentErrors.username : null,
                                  displayName: parent.displayName ? parentErrors.displayName : null,
                                  password: parent.password ? parentErrors.password : null,
                                  confirm: parent.confirm ? parentErrors.confirm : null,
                                }
                          }
                          showPasswords={showPasswords}
                          onShowPasswords={setShowPasswords}
                          onChange={(field, value) => setParent((current) => ({ ...current, [field]: value }))}
                          disabled={busy !== null}
                        />
                      </Card>
                    </div>
                  )}
                  {error && <Alert tone="danger" title="The parent account was not created">{error}</Alert>}
                </>
              )}

              {step === "child" && (
                <>
                  <PageHeader
                    eyebrow="Step 3 of 8"
                    title="Create the child account"
                    description="This is the account your child uses every day. It is a standard Linux account with no administrator rights."
                  />
                  {childExists ? (
                    <div className="sw-stack">
                      <Alert tone="success" title="Child account already created">
                        <strong>{childUsernameCreated}</strong> already exists. Continue to choose your region and initial
                        permissions.
                      </Alert>
                      <Card title="What the child account can never do">
                        <ul className="sw-list">
                          <li>Change parental-control policies or website approvals</li>
                          <li>Stop the policy service or alter firewall rules</li>
                          <li>Install software or add another administrator</li>
                          <li>Use an unapproved terminal or network tooling to bypass checks</li>
                        </ul>
                      </Card>
                    </div>
                  ) : (
                    <div className="sw-stack">
                      <Alert tone="info" title="This is a separate Linux account">
                        Account separation is enforced by Linux permissions, not by hiding buttons. The child cannot turn
                        their profile into a parent profile from inside the desktop.
                      </Alert>
                      <Card>
                        <AccountFields
                          mode="child"
                          values={child}
                          errors={
                            attempted
                              ? childErrors
                              : {
                                  username: child.username ? childErrors.username : null,
                                  displayName: child.displayName ? childErrors.displayName : null,
                                  password: child.password ? childErrors.password : null,
                                  confirm: child.confirm ? childErrors.confirm : null,
                                }
                          }
                          showPasswords={showPasswords}
                          onShowPasswords={setShowPasswords}
                          onChange={(field, value) => setChild((current) => ({ ...current, [field]: value }))}
                          disabled={busy !== null}
                        />
                      </Card>
                    </div>
                  )}
                  {error && <Alert tone="danger" title="The child account was not created">{error}</Alert>}
                </>
              )}

              {step === "region" && (
                <>
                  <PageHeader
                    eyebrow="Step 4 of 8"
                    title="Region and time"
                    description="Schedules are evaluated in the time zone you choose here. You can change it later in Parent Mode."
                  />
                  <div className="sw-stack">
                    <Card title="Time zone">
                        <Field
                        label="Computer time zone"
                        htmlFor="timezone"
                        hint="Detected from this computer. Choose your family's local time zone."
                      >
                        <select
                          id="timezone"
                          className="sg-select"
                          value={timezone}
                          onChange={(event) => setTimezone(event.target.value)}
                        >
                          {timezoneOptions.map((zone) => (
                            <option key={zone} value={zone}>
                              {zone.replace(/_/g, " ")}
                            </option>
                          ))}
                        </select>
                      </Field>
                    </Card>
                    <Card title="Language">
                      <div className="sw-readonly-row">
                        <span className="sw-readonly-row__value">English</span>
                        <Badge tone="neutral">SafeguardOS 0.1</Badge>
                      </div>
                      <p className="sw-copy sw-copy--muted">
                        The SafeguardOS interface ships in English for this release. Additional languages and keyboard
                        layouts are planned; they are not presented as active settings here.
                      </p>
                    </Card>
                    <Card title="Network">
                      <p className="sw-copy">
                        Setup works without an internet connection. If this computer needs Wi-Fi, you can connect from the
                        login screen after setup. Internet access is only used for approved websites and system updates —
                        there is no SafeguardOS cloud account.
                      </p>
                    </Card>
                  </div>
                </>
              )}

              {step === "websites" && (
                <>
                  <PageHeader
                    eyebrow="Step 5 of 8"
                    title="Which websites are approved?"
                    description="Default deny: nothing is reachable until you approve it. Approving a hostname never approves every site it links to."
                  />
                  <div className="sw-stack">
                    <Alert tone="info" title="Every destination is checked separately">
                      If your child follows a link from an approved website to an unapproved one, SafeguardOS blocks it and
                      offers an access request. Direct IP addresses are always denied.
                    </Alert>
                    <Card title="Add an approved website">
                      <div className="sw-site-add">
                        <Field label="Website address" htmlFor="site-input" error={siteError}>
                          <TextInput
                            id="site-input"
                            value={siteInput}
                            onChange={(event) => {
                              setSiteInput(event.target.value);
                              setSiteError(null);
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                addSite();
                              }
                            }}
                            placeholder="wikipedia.org"
                            invalid={Boolean(siteError)}
                            spellCheck={false}
                            autoComplete="off"
                          />
                        </Field>
                        <Button variant="primary" icon="plus" onClick={addSite}>
                          Add website
                        </Button>
                      </div>
                      <div className="sw-site-subdomains">
                        <Toggle
                          checked={siteSubdomains}
                          onChange={setSiteSubdomains}
                          label="Also allow subdomains"
                          description="Example: enabling this for example.com also allows news.example.com. Leave off unless you mean it."
                        />
                      </div>
                      <p className="sw-copy sw-copy--muted">
                        Enter a hostname such as <span className="sg-code">wikipedia.org</span>. Paths and query strings are
                        ignored; only the hostname is stored.
                      </p>
                    </Card>

                    <Card title={`Approved list (${sites.length})`} subtitle="You can add, edit or disable websites later in Parent Mode.">
                      {sites.length === 0 ? (
                        <Alert tone="warning" title="No websites approved yet">
                          The child account will have no web access until you approve at least one website. You can still
                          finish setup and add websites later.
                        </Alert>
                      ) : (
                        <ul className="sw-site-list">
                          {sites.map((site) => (
                            <li key={site.hostname} className="sw-site-row">
                              <div className="sw-site-row__host">
                                <span className="sw-site-row__icon" aria-hidden="true">
                                  {site.hostname.slice(0, 2).toUpperCase()}
                                </span>
                                <div>
                                  <span className="sw-site-row__name">{site.hostname}</span>
                                  <span className="sw-site-row__meta">
                                    {site.includeSubdomains ? "Host and subdomains" : "Exact hostname only"}
                                  </span>
                                </div>
                              </div>
                              <div className="sw-site-row__actions">
                                <Toggle
                                  checked={site.includeSubdomains}
                                  onChange={(next) =>
                                    setSites((current) =>
                                      current.map((entry) =>
                                        entry.hostname === site.hostname ? { ...entry, includeSubdomains: next } : entry,
                                      ),
                                    )
                                  }
                                  label={<span className="sg-small">Subdomains</span>}
                                />
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  icon="trash"
                                  aria-label={`Remove ${site.hostname}`}
                                  onClick={() => setSites((current) => current.filter((entry) => entry.hostname !== site.hostname))}
                                />
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Card>
                  </div>
                </>
              )}

              {step === "apps" && (
                <>
                  <PageHeader
                    eyebrow="Step 6 of 8"
                    title="Which applications can open?"
                    description="Applications are approved per child account. Unapproved applications cannot be started by the child, and installation is not available from this account."
                  />
                  <div className="sw-stack">
                    <Alert tone="info" title="The list comes from the installed system catalog">
                      Only applications present on this SafeguardOS image are shown. The Safeguard Browser is the managed
                      Chromium-based browser and applies the same website rules.
                    </Alert>
                    <Card title={`Available applications (${apps.length})`}>
                      {apps.length === 0 ? (
                        <Alert tone="warning" title="No application catalog found">
                          The policy service did not report installed applications. You can approve them later in Parent
                          Mode once the catalog is available.
                        </Alert>
                      ) : (
                        <div className="sw-app-grid">
                          {apps.map((app) => {
                            const selected = approvedApps.has(app.id);
                            return (
                              <button
                                key={app.id}
                                type="button"
                                className={`sw-app-card ${selected ? "sw-app-card--selected" : ""}`}
                                aria-pressed={selected}
                                onClick={() => toggleApp(app.id)}
                              >
                                <span className="sw-app-card__icon" aria-hidden="true">
                                  <Icon name={appIcon(app)} size={21} />
                                </span>
                                <span className="sw-app-card__body">
                                  <span className="sw-app-card__name">{app.name}</span>
                                  <span className="sw-app-card__desc">{app.description}</span>
                                  <span className="sw-app-card__category">{app.category}</span>
                                </span>
                                <span className={`sw-app-card__check ${selected ? "is-on" : ""}`} aria-hidden="true">
                                  {selected && <Icon name="check" size={13} />}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </Card>
                    <p className="sw-copy sw-copy--muted">
                      {approvedApps.size} of {apps.length} applications selected. An empty selection means the child can use
                      the desktop but cannot start any custom application.
                    </p>
                  </div>
                </>
              )}

              {step === "schedule" && (
                <>
                  <PageHeader
                    eyebrow="Step 7 of 8"
                    title="When may the computer be used?"
                    description="Schedules are enforced by the operating system at login and while the child is signed in."
                  />
                  <div className="sw-stack">
                    <Card>
                      <div className="sw-row-between">
                        <Toggle
                          checked={scheduleEnabled}
                          onChange={setScheduleEnabled}
                          label="Turn on a usage schedule"
                          description="Outside the allowed windows the child cannot sign in, and an active session is ended."
                        />
                        <Badge tone={scheduleEnabled ? "success" : "neutral"}>
                          {scheduleEnabled ? "Schedule on" : "No schedule"}
                        </Badge>
                      </div>
                    </Card>

                    {scheduleEnabled && (
                      <>
                        <Card
                          title="Allowed windows"
                          subtitle="Times are in the selected time zone. Each window must end on the same day."
                          actions={
                            <Button size="sm" variant="secondary" icon="calendar" onClick={fillPreset}>
                              Reset to suggested hours
                            </Button>
                          }
                        >
                          <div className="sw-days">
                            {[1, 2, 3, 4, 5, 6, 7].map((day) => {
                              const value = dayWindows[day];
                              if (!value) return null;
                              const label = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][day];
                              return (
                                <div key={day} className={`sw-day ${value.enabled ? "" : "sw-day--off"}`}>
                                  <Toggle
                                    checked={value.enabled}
                                    onChange={(enabled) => setDay(day, { enabled })}
                                    label={label}
                                  />
                                  <div className="sw-day__times">
                                    <input
                                      type="time"
                                      className="sg-input"
                                      value={value.start}
                                      aria-label={`${label} start time`}
                                      disabled={!value.enabled}
                                      onChange={(event) => setDay(day, { start: event.target.value })}
                                    />
                                    <span className="sw-day__dash" aria-hidden="true">
                                      to
                                    </span>
                                    <input
                                      type="time"
                                      className="sg-input"
                                      value={value.end}
                                      aria-label={`${label} end time`}
                                      disabled={!value.enabled}
                                      onChange={(event) => setDay(day, { end: event.target.value })}
                                    />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                          <p className="sw-copy sw-copy--muted">
                            Overnight windows can be configured later in Parent Mode. Times are evaluated using the selected
                            time zone, including daylight-saving changes.
                          </p>
                        </Card>

                        <Card title="Daily time limit">
                          <Toggle
                            checked={limitEnabled}
                            onChange={setLimitEnabled}
                            label="Limit total use each day"
                            description="Minutes are counted from the child's active desktop session."
                          />
                          {limitEnabled && (
                            <div className="sw-limit">
                              <Field label="Minutes per day" htmlFor="daily-limit" hint="Between 15 and 1440 minutes.">
                                <TextInput
                                  id="daily-limit"
                                  type="number"
                                  min={15}
                                  max={1440}
                                  step={15}
                                  value={dailyLimit}
                                  onChange={(event) => setDailyLimit(Number(event.target.value))}
                                />
                              </Field>
                              <span className="sw-limit__summary">
                                About {Math.floor(dailyLimit / 60)} h {dailyLimit % 60} min per day
                              </span>
                            </div>
                          )}
                        </Card>

                        {scheduleError && (
                          <Alert tone="danger" title="Check the schedule">
                            {scheduleError}
                          </Alert>
                        )}
                      </>
                    )}

                    {!scheduleEnabled && (
                      <Alert tone="info" title="No schedule will be applied">
                        The child account will be available at any time, subject to the daily limit only if you enable one.
                        A parent can add a schedule later.
                      </Alert>
                    )}
                  </div>
                </>
              )}

              {step === "review" && (
                <>
                  <PageHeader
                    eyebrow="Final step"
                    title="Review and protect this computer"
                    description="When you finish, SafeguardOS creates the accounts and applies these rules through its privileged local service."
                  />
                  <div className="sw-stack">
                    <Card title="Accounts">
                      <dl className="sw-summary">
                        <div>
                          <dt>Parent account</dt>
                          <dd>
                            {parentExists ? parentUsernameCreated : parent.username || "—"}{" "}
                            <Badge tone="info">Administrator</Badge>
                          </dd>
                        </div>
                        <div>
                          <dt>Child account</dt>
                          <dd>
                            {childExists ? childUsernameCreated : child.username || "—"}{" "}
                            <Badge tone="neutral">Restricted</Badge>
                          </dd>
                        </div>
                        <div>
                          <dt>Time zone</dt>
                          <dd>{timezone}</dd>
                        </div>
                      </dl>
                    </Card>

                    <Card title={`Approved websites (${sites.length})`}>
                      {sites.length === 0 ? (
                        <p className="sw-copy sw-copy--muted">None. Web access stays denied until a parent approves a site.</p>
                      ) : (
                        <div className="sw-chip-row">
                          {sites.map((site) => (
                            <span key={site.hostname} className="sw-chip">
                              {site.hostname}
                              {site.includeSubdomains && <span className="sw-chip__sub">+ subdomains</span>}
                            </span>
                          ))}
                        </div>
                      )}
                    </Card>

                    <Card title={`Approved applications (${approvedApps.size})`}>
                      {approvedApps.size === 0 ? (
                        <p className="sw-copy sw-copy--muted">None selected. The desktop will open, but no custom app can start.</p>
                      ) : (
                        <div className="sw-chip-row">
                          {apps
                            .filter((app) => approvedApps.has(app.id))
                            .map((app) => (
                              <span key={app.id} className="sw-chip">
                                {app.name}
                              </span>
                            ))}
                        </div>
                      )}
                    </Card>

                    <Card title="Schedule">
                      {scheduleEnabled && enabledWindows.length > 0 ? (
                        <p className="sw-copy">
                          {scheduleSummary(enabledWindows, limitEnabled ? dailyLimit : null)}
                        </p>
                      ) : (
                        <p className="sw-copy sw-copy--muted">
                          No schedule. The child can use the computer at any time until a parent adds a schedule.
                        </p>
                      )}
                    </Card>

                    <Alert tone="warning" title="This is a real, enforced configuration">
                      Finishing setup creates two Linux accounts, applies firewall and policy restrictions, and issues a
                      one-time parent recovery code. The code is shown only once.
                    </Alert>
                    {error && (
                      <Alert tone="danger" title="Setup could not finish">
                        {error}
                      </Alert>
                    )}
                  </div>
                </>
              )}

              {step === "done" && (
                <div className="sw-done">
                  <span className="sw-done__check" aria-hidden="true">
                    <Icon name="check" size={30} />
                  </span>
                  <h1>SafeguardOS is ready</h1>
                  <p className="sw-done__lead">
                    The parent and child accounts have been created, and your initial rules are active. Sign out to reach
                    the SafeguardOS login screen.
                  </p>

                  <div className="sw-recovery">
                    <div className="sw-recovery__head">
                      <div>
                        <h2>Save your recovery code</h2>
                        <p>
                          This code can restore parent access if the parent password is lost. It is shown once and is
                          stored only as a hash.
                        </p>
                      </div>
                      <Badge tone="warning">Shown once</Badge>
                    </div>
                    <div className="sw-recovery__code">
                      <code>{recoveryCode ?? "—"}</code>
                      <Button
                        variant="secondary"
                        icon={copied ? "check" : "download"}
                        onClick={() => void copyRecovery()}
                      >
                        {copied ? "Copied" : "Copy"}
                      </Button>
                    </div>
                    {copyError && <Alert tone="danger">{copyError}</Alert>}
                    <Alert tone="warning" title="Store it offline">
                      Write this code down or save it outside this computer. Do not keep it in the child account. A parent
                      can generate a new code later from Parent Mode → Security.
                    </Alert>
                  </div>

                  <div className="sw-done__summary">
                    <div>
                      <span>Parent</span>
                      <strong>{parentUsernameCreated ?? parent.username}</strong>
                    </div>
                    <div>
                      <span>Child</span>
                      <strong>{childUsernameCreated ?? child.username}</strong>
                    </div>
                    <div>
                      <span>Websites</span>
                      <strong>{sites.length} approved</strong>
                    </div>
                  </div>

                  {logoutError && <Alert tone="danger">{logoutError}</Alert>}
                  <div className="sw-done__actions">
                    <Button variant="primary" size="lg" icon="logout" loading={loggingOut} onClick={() => void logout()}>
                      Sign out to the login screen
                    </Button>
                  </div>
                  <p className="sg-small sg-muted">
                    If automatic sign-out is unavailable, use the desktop&apos;s Log Out option. The setup account cannot be
                    used as a daily account.
                  </p>
                </div>
              )}

              {step === "configured" && (
                <div className="sw-done">
                  <span className="sw-state-card__icon" aria-hidden="true">
                    <Icon name="shield" size={28} />
                  </span>
                  <h1>This computer is already set up</h1>
                  <p className="sw-done__lead">
                    SafeguardOS has completed first-time setup. Parental controls are managed from Parent Mode using the
                    parent account.
                  </p>
                  <Alert tone="info" title="Setup will not run again">
                    To change rules, sign in as the parent and open Parent Mode. If the parent password is lost, use the
                    printed recovery code and the recovery option below — if recovery was enabled.
                  </Alert>
                  {status?.recoveryAllowed && (
                    <Button variant="secondary" icon="lock" onClick={() => goTo("recovery")}>
                      Use a recovery code
                    </Button>
                  )}
                  {logoutError && <Alert tone="danger">{logoutError}</Alert>}
                  <div className="sw-done__actions">
                    <Button variant="primary" icon="logout" loading={loggingOut} onClick={() => void logout()}>
                      Sign out to the login screen
                    </Button>
                  </div>
                </div>
              )}

              {step === "recovery" && (
                <div className="sw-recovery-page">
                  <PageHeader
                    eyebrow="Parent recovery"
                    title="Restore parent access"
                    description="Enter the one-time recovery code issued at setup, then choose a new parent password."
                  />
                  {recoveryDone ? (
                    <div className="sw-stack">
                      <Alert tone="success" title="Parent password changed">
                        The new password is active immediately. Sign out and sign in with the parent account to continue.
                      </Alert>
                      <div className="sw-done__actions">
                        <Button variant="primary" icon="logout" loading={loggingOut} onClick={() => void logout()}>
                          Sign out to the login screen
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Card>
                      <div className="sw-stack">
                        <Field label="Recovery code" htmlFor="recovery-code" hint="The code shown once when setup finished.">
                          <TextInput
                            id="recovery-code"
                            value={recoveryInput}
                            onChange={(event) => setRecoveryInput(event.target.value)}
                            spellCheck={false}
                            autoComplete="off"
                            placeholder="XXXX-XXXX-XXXX-XXXX"
                          />
                        </Field>
                        <div className="sw-field-row">
                          <Field label="New parent password" htmlFor="recovery-password" hint="At least 12 characters.">
                            <TextInput
                              id="recovery-password"
                              type="password"
                              value={recoveryPassword}
                              onChange={(event) => setRecoveryPassword(event.target.value)}
                              autoComplete="new-password"
                            />
                          </Field>
                          <Field label="Confirm new password" htmlFor="recovery-confirm">
                            <TextInput
                              id="recovery-confirm"
                              type="password"
                              value={recoveryConfirm}
                              onChange={(event) => setRecoveryConfirm(event.target.value)}
                              autoComplete="new-password"
                            />
                          </Field>
                        </div>
                        <PasswordMeter password={recoveryPassword} parent />
                        {recoveryError && <Alert tone="danger">{recoveryError}</Alert>}
                        <div className="sw-row-between">
                          <p className="sg-small sg-muted">
                            Recovery is rate-limited and recorded as a security event. It never changes the child account or
                            weakens website rules.
                          </p>
                          <Button variant="primary" icon="unlock" loading={busy === "recovery"} onClick={() => void submitRecovery()}>
                            Set new password
                          </Button>
                        </div>
                      </div>
                    </Card>
                  )}
                </div>
              )}
            </div>

            {inSetupFlow && (
              <footer className="sw-footer">
                <div className="sw-footer__left">
                  {step !== "welcome" && (
                    <Button variant="ghost" icon="arrow-left" onClick={goBack} disabled={busy !== null}>
                      Back
                    </Button>
                  )}
                  <span className="sw-footer__hint">
                    {step === "review"
                      ? "Accounts and rules are applied by the local policy service."
                      : "You can revisit this setup only while it is unfinished."}
                  </span>
                </div>
                <Button
                  variant="primary"
                  size="lg"
                  icon={step === "review" ? "shield" : undefined}
                  loading={busy === "finish" || busy === "parent" || busy === "child"}
                  disabled={primaryDisabled}
                  onClick={() => void primaryAction()}
                >
                  {primaryLabel}
                </Button>
              </footer>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
