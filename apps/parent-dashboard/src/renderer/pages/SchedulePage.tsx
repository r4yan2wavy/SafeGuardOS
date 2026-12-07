import React, { useEffect, useMemo, useState } from "react";
import type { LockState, Schedule, ScheduleWindow } from "@shared/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Icon,
  PageHeader,
  Select,
  Toggle,
} from "@shared/ui";
import { formatMinutes } from "@shared/format";
import { api, friendlyError } from "../api";
import { useApi } from "../hooks";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ErrorPanel, LoadingPanel, NoChildProfile } from "../components/PageState";
import { useToast } from "../components/Toast";
import {
  WEEKDAYS,
  describeSchedule,
  sortWindows,
  timeToMinutes,
  validateWindows,
} from "../helpers/schedule";

const COMMON_ZONES = [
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
  "Australia/Sydney",
  "Australia/Perth",
  "Asia/Tokyo",
  "Asia/Singapore",
  "Asia/Kolkata",
  "Africa/Johannesburg",
  "Pacific/Auckland",
];

function timezoneOptions(current: string): string[] {
  const supported = (
    Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
  ).supportedValuesOf?.("timeZone");
  const zones = supported && supported.length > 0 ? supported : COMMON_ZONES;
  return zones.includes(current) ? zones : [current, ...zones];
}

function ScheduleLockCard({ childId, refreshKey }: { childId: number; refreshKey: number }) {
  const { showToast } = useToast();
  const lock = useApi(() => api.request("admin.lock.get", { childId }), [childId, refreshKey]);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function setLocked(locked: boolean) {
    setBusy(true);
    try {
      await api.request("admin.lock.set", {
        childId,
        locked,
        reason: locked ? "Locked from the schedule page" : null,
      });
      showToast(locked ? "Child Mode locked." : "Child Mode unlocked.", "success");
      lock.reload();
    } catch (error) {
      showToast(friendlyError(error), "error");
    } finally {
      setBusy(false);
    }
  }

  const state: LockState | null = lock.data;

  return (
    <Card
      title="Temporary lock"
      subtitle="Pause Child Mode immediately, independently of the schedule."
      actions={
        state ? (
          <Badge tone={state.locked ? "warning" : "success"}>{state.locked ? "Locked" : "Unlocked"}</Badge>
        ) : undefined
      }
    >
      {lock.error ? (
        <ErrorPanel error={lock.error} onRetry={lock.reload} />
      ) : (
        <div className="sg-row sg-row-between pd-wrap">
          <p className="sg-small sg-muted" style={{ maxWidth: "52ch" }}>
            Locking ends the child's session and blocks sign-in until you unlock it. The parent session is not affected.
          </p>
          {state?.locked ? (
            <Button variant="secondary" icon="unlock" loading={busy} onClick={() => void setLocked(false)}>
              Unlock
            </Button>
          ) : (
            <Button variant="primary" icon="lock" onClick={() => setConfirming(true)} disabled={!state}>
              Lock now
            </Button>
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirming}
        title="Lock Child Mode now?"
        description="The child's desktop session ends immediately. You can unlock it from here or the overview page."
        confirmLabel="Lock computer"
        busy={busy}
        onClose={() => setConfirming(false)}
        onConfirm={async () => {
          setConfirming(false);
          await setLocked(true);
        }}
      />
    </Card>
  );
}

export function SchedulePage({
  childId,
  refreshKey,
  onDataChanged,
}: {
  childId: number | null;
  refreshKey: number;
  onDataChanged: () => void;
}) {
  const { showToast } = useToast();
  const schedule = useApi(
    () => (childId === null ? Promise.resolve<Schedule | null>(null) : api.request("admin.schedules.get", { childId })),
    [childId, refreshKey],
  );

  const [enabled, setEnabled] = useState(false);
  const [timezone, setTimezone] = useState("UTC");
  const [limitEnabled, setLimitEnabled] = useState(false);
  const [limitMinutes, setLimitMinutes] = useState("120");
  const [windows, setWindows] = useState<ScheduleWindow[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [extending, setExtending] = useState<number | null>(null);
  const [extendedUntil, setExtendedUntil] = useState<string | null>(null);

  useEffect(() => {
    if (!schedule.data || dirty) return;
    setEnabled(schedule.data.enabled);
    setTimezone(schedule.data.timezone);
    setLimitEnabled(schedule.data.dailyLimitMinutes !== null);
    setLimitMinutes(String(schedule.data.dailyLimitMinutes ?? 120));
    setWindows(sortWindows(schedule.data.windows));
  }, [schedule.data, dirty]);

  useEffect(() => {
    setDirty(false);
  }, [childId]);

  const zones = useMemo(() => timezoneOptions(timezone), [timezone]);
  const windowErrors = useMemo(() => {
    const errors = validateWindows(windows);
    if (enabled && windows.length === 0) {
      errors.push("Add at least one allowed window, or turn the schedule off.");
    }
    return errors;
  }, [windows, enabled]);
  const limitNumber = Number(limitMinutes);
  const limitError =
    limitEnabled && (!Number.isFinite(limitNumber) || limitNumber < 15 || limitNumber > 1440)
      ? "Set a daily limit between 15 and 1440 minutes."
      : null;

  function mutate(update: () => void) {
    update();
    setDirty(true);
  }

  function updateWindow(index: number, patch: Partial<ScheduleWindow>) {
    mutate(() => {
      setWindows((current) => current.map((window, position) => (position === index ? { ...window, ...patch } : window)));
    });
  }

  function addWindow(weekday: number) {
    mutate(() => {
      setWindows((current) => sortWindows([...current, { weekday, start: "07:30", end: "20:00" }]));
    });
  }

  function removeWindow(index: number) {
    mutate(() => setWindows((current) => current.filter((_, position) => position !== index)));
  }

  async function save() {
    if (childId === null) return;
    setSaving(true);
    setFormError(null);
    try {
      const saved = await api.request("admin.schedules.set", {
        childId,
        enabled,
        timezone,
        dailyLimitMinutes: limitEnabled ? Number(limitMinutes) : null,
        windows: sortWindows(windows),
      });
      setDirty(false);
      showToast("Schedule and limits saved. The operating system is applying them now.", "success");
      schedule.reload();
      onDataChanged();
      if (saved.enabled) {
        // Data is refreshed by the reload above; no invented confirmation state.
      }
    } catch (error) {
      setFormError(friendlyError(error));
    } finally {
      setSaving(false);
    }
  }

  async function extend(minutes: number) {
    if (childId === null) return;
    setExtending(minutes);
    try {
      const result = await api.request("admin.schedules.extend", { childId, minutes });
      setExtendedUntil(result.extendedUntil);
      showToast(`${minutes} minutes added for today.`, "success");
      onDataChanged();
    } catch (error) {
      showToast(friendlyError(error), "error");
    } finally {
      setExtending(null);
    }
  }

  if (childId === null) {
    return (
      <div className="sg-stack" style={{ gap: 20 }}>
        <PageHeader title="Time and schedules" description="Allowed usage windows and daily limits." />
        <Card>
          <NoChildProfile />
        </Card>
      </div>
    );
  }

  return (
    <div className="sg-stack" style={{ gap: 20 }}>
      <PageHeader
        eyebrow="Operating-system enforced"
        title="Time and schedules"
        description="Schedules use wall-clock time in the chosen time zone. The login gate and the session timer enforce them even if the browser is closed."
        actions={
          <>
            <Button
              variant="secondary"
              disabled={!dirty || saving}
              onClick={() => {
                if (!schedule.data) return;
                setEnabled(schedule.data.enabled);
                setTimezone(schedule.data.timezone);
                setLimitEnabled(schedule.data.dailyLimitMinutes !== null);
                setLimitMinutes(String(schedule.data.dailyLimitMinutes ?? 120));
                setWindows(sortWindows(schedule.data.windows));
                setFormError(null);
                setDirty(false);
              }}
            >
              Reset
            </Button>
            <Button
              variant="primary"
              icon="check"
              loading={saving}
              disabled={!dirty || windowErrors.length > 0 || limitError !== null}
              onClick={() => void save()}
            >
              Save schedule
            </Button>
          </>
        }
      />

      {schedule.error && <ErrorPanel error={schedule.error} onRetry={schedule.reload} />}
      {schedule.loading && !schedule.data && <LoadingPanel label="Loading schedule…" />}

      {schedule.data && (
        <>
          {formError && <Alert tone="danger" title="Couldn't save the schedule">{formError}</Alert>}

          <div className="pd-grid pd-grid--schedule">
            <div className="sg-stack" style={{ gap: 16 }}>
              <Card
                title="Schedule"
                subtitle={dirty ? "Unsaved changes" : describeSchedule(schedule.data)}
                actions={
                  <Badge tone={enabled ? "success" : "neutral"}>{enabled ? "Enforced" : "Off"}</Badge>
                }
              >
                <div className="pd-form">
                  <Toggle
                    checked={enabled}
                    onChange={(next) => mutate(() => setEnabled(next))}
                    label="Use a schedule"
                    description="When off, allowed-time windows and the daily limit are not enforced. Temporary locking still applies."
                  />
                  <Field
                    label="Time zone"
                    htmlFor="pd-timezone"
                    hint="Windows are evaluated against this IANA time zone, including daylight-saving transitions."
                  >
                    <Select
                      id="pd-timezone"
                      value={timezone}
                      onChange={(event) => mutate(() => setTimezone(event.target.value))}
                    >
                      {zones.map((zone) => (
                        <option key={zone} value={zone}>
                          {zone.replace(/_/g, " ")}
                        </option>
                      ))}
                    </Select>
                  </Field>

                  <div className="pd-limit">
                    <Toggle
                      checked={limitEnabled}
                      onChange={(next) =>
                        mutate(() => {
                          setLimitEnabled(next);
                          if (next && !limitMinutes) setLimitMinutes("120");
                        })
                      }
                      label="Daily usage limit"
                      description="Counts active child sessions across the whole day, not just browser use."
                    />
                    {limitEnabled && (
                      <div className="pd-limit__input">
                        <input
                          className={`sg-input ${limitError ? "sg-input--invalid" : ""}`}
                          type="number"
                          min={15}
                          max={1440}
                          step={15}
                          value={limitMinutes}
                          aria-label="Daily limit in minutes"
                          onChange={(event) => mutate(() => setLimitMinutes(event.target.value))}
                        />
                        <span className="sg-small sg-muted">minutes per day (15–1440)</span>
                      </div>
                    )}
                    {limitError && <p className="sg-field__error">{limitError}</p>}
                  </div>
                </div>
              </Card>

              <Card
                title="Allowed windows"
                subtitle="Add one or more windows per weekday. A window ending earlier than it starts crosses midnight."
                actions={<Badge tone={windows.length === 0 ? "warning" : "info"}>{windows.length} windows</Badge>}
              >
                {windowErrors.length > 0 && (
                  <Alert tone="danger" title="Fix these windows before saving">
                    <ul className="pd-error-list">
                      {windowErrors.map((message) => (
                        <li key={message}>{message}</li>
                      ))}
                    </ul>
                  </Alert>
                )}

                <div className="pd-schedule">
                  {WEEKDAYS.map((day) => {
                    const dayWindows = windows
                      .map((window, index) => ({ window, index }))
                      .filter((entry) => entry.window.weekday === day.value);
                    return (
                      <div className="pd-day" key={day.value}>
                        <div className="pd-day__label">
                          <span className="pd-day__name">{day.label}</span>
                          <span className="sg-small sg-muted">{dayWindows.length === 0 ? "No access" : `${dayWindows.length} window${dayWindows.length === 1 ? "" : "s"}`}</span>
                        </div>
                        <div className="pd-day__windows">
                          {dayWindows.length === 0 && (
                            <span className="pd-day__empty">Locked all day</span>
                          )}
                          {dayWindows.map(({ window, index }) => {
                            const invalid =
                              timeToMinutes(window.start) === null ||
                              timeToMinutes(window.end) === null ||
                              window.start === window.end;
                            const overnight =
                              timeToMinutes(window.start) !== null &&
                              timeToMinutes(window.end) !== null &&
                              window.end < window.start;
                            return (
                              <div className={`pd-window ${invalid ? "is-invalid" : ""}`} key={`${day.value}-${index}`}>
                                <input
                                  className="sg-input pd-time"
                                  type="time"
                                  value={window.start}
                                  aria-label={`${day.label} window start`}
                                  onChange={(event) => updateWindow(index, { start: event.target.value })}
                                />
                                <span className="pd-window__to">to</span>
                                <input
                                  className="sg-input pd-time"
                                  type="time"
                                  value={window.end}
                                  aria-label={`${day.label} window end`}
                                  onChange={(event) => updateWindow(index, { end: event.target.value })}
                                />
                                {overnight && <Badge tone="info">Next day</Badge>}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  icon="trash"
                                  aria-label={`Remove ${day.label} window`}
                                  onClick={() => removeWindow(index)}
                                />
                              </div>
                            );
                          })}
                          <Button size="sm" variant="ghost" icon="plus" onClick={() => addWindow(day.value)}>
                            Add window
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="pd-window-example">
                  <Icon name="clock" size={16} />
                  <span>
                    Example: <strong>22:00 to 07:00</strong> means use is allowed overnight until 07:00 the next
                    morning. Windows cannot overlap.
                  </span>
                </div>
              </Card>
            </div>

            <div className="sg-stack" style={{ gap: 16 }}>
              <Card
                title="Temporary extension"
                subtitle="Add time for today without changing the saved schedule."
              >
                <div className="pd-extension">
                  {[15, 30, 60].map((minutes) => (
                    <Button
                      key={minutes}
                      variant="secondary"
                      loading={extending === minutes}
                      disabled={extending !== null}
                      onClick={() => void extend(minutes)}
                    >
                      +{minutes} min
                    </Button>
                  ))}
                </div>
                {extendedUntil && (
                  <Alert tone="success" title="Time added">
                    Use is extended until {new Date(extendedUntil).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.
                  </Alert>
                )}
                <p className="sg-small sg-muted">
                  Extensions expire automatically. They are recorded in the security log so you can see when extra time
                  was granted.
                </p>
              </Card>

              <ScheduleLockCard childId={childId} refreshKey={refreshKey} />

              <Card title="Current policy" subtitle="What the service will enforce after saving">
                <div className="pd-facts">
                  <div>
                    <span className="sg-muted sg-small">Schedule</span>
                    <strong>{enabled ? "Enabled" : "Off"}</strong>
                  </div>
                  <div>
                    <span className="sg-muted sg-small">Daily limit</span>
                    <strong>{limitEnabled ? formatMinutes(Number(limitMinutes) || 0) : "No limit"}</strong>
                  </div>
                  <div>
                    <span className="sg-muted sg-small">Windows</span>
                    <strong>{windows.length}</strong>
                  </div>
                </div>
                <p className="sg-small sg-muted" style={{ marginTop: 10 }}>
                  Scheduled by {describeSchedule({ ...schedule.data, enabled, timezone, dailyLimitMinutes: limitEnabled ? Number(limitMinutes) : null, windows })}
                  .
                </p>
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
