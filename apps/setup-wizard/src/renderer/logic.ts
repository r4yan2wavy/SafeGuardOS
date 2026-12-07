import type { AppInfo, ScheduleWindow } from "@shared/types";
import { parseDestination } from "@shared/navigation";

export const MIN_PARENT_PASSWORD = 12;
export const MIN_CHILD_PASSWORD = 8;
export const RESERVED_USERNAMES = new Set([
  "root",
  "admin",
  "administrator",
  "safeguard",
  "safeguard-setup",
  "parent",
  "child",
  "daemon",
  "bin",
  "sys",
  "nobody",
  "system",
]);

export function validateUsername(raw: string): string | null {
  const value = raw.trim();
  if (!value) return "Choose a username.";
  if (value !== raw) return "Usernames cannot start or end with spaces.";
  if (!/^[a-z]/.test(value)) return "Start with a lowercase letter.";
  if (!/^[a-z][a-z0-9_-]{2,19}$/.test(value)) {
    return "Use 3–20 lowercase letters, numbers, underscores or dashes.";
  }
  if (RESERVED_USERNAMES.has(value)) return "That username is reserved by SafeguardOS.";
  return null;
}

export function validateDisplayName(raw: string): string | null {
  const value = raw.trim();
  if (!value) return "Add a name to show on the login screen.";
  if (value.length > 60) return "Keep the name under 60 characters.";
  return null;
}

export interface PasswordAssessment {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  checks: Array<{ label: string; met: boolean }>;
}

export function assessPassword(password: string): PasswordAssessment {
  const checks = [
    { label: "At least 12 characters", met: password.length >= MIN_PARENT_PASSWORD },
    { label: "Upper and lower case letters", met: /[a-z]/.test(password) && /[A-Z]/.test(password) },
    { label: "At least one number", met: /\d/.test(password) },
    { label: "At least one symbol", met: /[^A-Za-z0-9]/.test(password) },
  ];
  const met = checks.filter((check) => check.met).length;
  const score = Math.min(4, met) as 0 | 1 | 2 | 3 | 4;
  const label = score <= 1 ? "Weak" : score === 2 ? "Fair" : score === 3 ? "Good" : "Strong";
  return { score, label, checks };
}

export function validateParentPassword(password: string): string | null {
  if (password.length < MIN_PARENT_PASSWORD) {
    return `Use at least ${MIN_PARENT_PASSWORD} characters for the parent password.`;
  }
  if (password.length > 200) return "That password is too long.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return "Include at least one letter and one number.";
  }
  return null;
}

export function validateChildPassword(password: string): string | null {
  if (password.length < MIN_CHILD_PASSWORD) {
    return `Use at least ${MIN_CHILD_PASSWORD} characters for the child password.`;
  }
  if (password.length > 200) return "That password is too long.";
  return null;
}

export function validateSiteInput(
  input: string,
  existing: Array<{ hostname: string }>,
): { ok: true; hostname: string } | { ok: false; message: string } {
  const parsed = parseDestination(input);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  if (existing.some((site) => site.hostname === parsed.hostname)) {
    return { ok: false, message: `${parsed.hostname} is already on the approval list.` };
  }
  return { ok: true, hostname: parsed.hostname };
}

export interface ScheduleInput {
  enabled: boolean;
  dailyLimitMinutes: number | null;
  windows: ScheduleWindow[];
}

export function defaultScheduleWindows(): ScheduleWindow[] {
  return [
    { weekday: 1, start: "07:30", end: "20:00" },
    { weekday: 2, start: "07:30", end: "20:00" },
    { weekday: 3, start: "07:30", end: "20:00" },
    { weekday: 4, start: "07:30", end: "20:00" },
    { weekday: 5, start: "07:30", end: "20:00" },
    { weekday: 6, start: "08:00", end: "21:00" },
    { weekday: 7, start: "08:00", end: "21:00" },
  ];
}

export function isValidTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function validateSchedule(input: ScheduleInput): string | null {
  if (!input.enabled) return null;
  if (input.windows.length === 0) return "Choose at least one day when the computer may be used.";
  const seen = new Set<number>();
  for (const window of input.windows) {
    if (!Number.isInteger(window.weekday) || window.weekday < 1 || window.weekday > 7) {
      return "One of the selected days is not valid.";
    }
    if (seen.has(window.weekday)) return "Each day can only have one starter window in the wizard.";
    seen.add(window.weekday);
    if (!isValidTime(window.start) || !isValidTime(window.end)) return "Use times in 24-hour HH:MM format.";
    if (window.end <= window.start) return "Each window must end after it starts.";
  }
  if (input.dailyLimitMinutes !== null) {
    if (!Number.isInteger(input.dailyLimitMinutes)) return "The daily limit must be a whole number of minutes.";
    if (input.dailyLimitMinutes < 15 || input.dailyLimitMinutes > 1440) {
      return "Choose a daily limit between 15 and 1440 minutes.";
    }
  }
  return null;
}

export function defaultApprovedAppIds(apps: AppInfo[]): string[] {
  const patterns = [/browser/i, /editor|notepad|text/i, /image|photo|viewer/i, /calculator/i];
  const selected = apps
    .filter((app) => patterns.some((pattern) => pattern.test(app.id) || pattern.test(app.name)))
    .map((app) => app.id);
  if (selected.length > 0) return Array.from(new Set(selected));
  return apps.slice(0, 4).map((app) => app.id);
}

export function scheduleSummary(windows: ScheduleWindow[], dailyLimitMinutes: number | null): string {
  if (windows.length === 0) return "No schedule configured.";
  const days = windows
    .slice()
    .sort((a, b) => a.weekday - b.weekday)
    .map((window) => {
      const labels = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
      return `${labels[window.weekday]} ${window.start}–${window.end}`;
    })
    .join(", ");
  const limit = dailyLimitMinutes === null ? "no daily limit" : `${dailyLimitMinutes} min/day`;
  return `${days}; ${limit}.`;
}
