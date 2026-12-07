import type { AppInfo, WebsiteTile } from "@shared/types";
import { parseDestination } from "@shared/navigation";
import type { ChildStatus } from "@shared/types";

export interface Restriction {
  restricted: boolean;
  title: string;
  detail: string;
  tone: "warning" | "danger";
}

export function firstName(displayName: string): string {
  const first = displayName.trim().split(/\s+/)[0];
  return first || displayName;
}

export function greetingFor(date: Date): string {
  const hour = date.getHours();
  if (hour < 5) return "A quiet night";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function restrictionFor(status: ChildStatus | null): Restriction | null {
  if (!status) return null;
  if (status.locked) {
    return {
      restricted: true,
      title: "The computer is locked",
      detail: "A parent has paused computer use. You can still read this screen and open Help.",
      tone: "danger",
    };
  }
  if (status.scheduleEnabled && !status.withinSchedule) {
    return {
      restricted: true,
      title: "Outside allowed hours",
      detail: "Computer time is finished for now. Your approved websites and apps will be available in the next allowed window.",
      tone: "danger",
    };
  }
  if (status.remainingMinutes !== null && status.remainingMinutes <= 0) {
    return {
      restricted: true,
      title: "Today's time is finished",
      detail: "You have used all of today's computer time. A parent can add more time if needed.",
      tone: "danger",
    };
  }
  if (status.remainingMinutes !== null && status.remainingMinutes <= 15) {
    return {
      restricted: false,
      title: `${status.remainingMinutes} minutes left today`,
      detail: "Save your work soon — approved websites and apps will lock when the time is used up.",
      tone: "warning",
    };
  }
  return null;
}

export function remainingLabel(status: ChildStatus | null): string | null {
  if (!status || status.remainingMinutes === null) return null;
  const minutes = Math.max(0, status.remainingMinutes);
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0 ? `${hours} h left today` : `${hours} h ${rest} min left today`;
  }
  return `${minutes} min left today`;
}

function matches(haystack: Array<string | null | undefined>, query: string): boolean {
  if (!query) return true;
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return haystack.some((value) => (value ?? "").toLowerCase().includes(needle));
}

export function filterWebsites(sites: WebsiteTile[], query: string): WebsiteTile[] {
  return sites.filter((site) => matches([site.label, site.displayHost, site.hostname, site.category], query));
}

export function filterApps(apps: AppInfo[], query: string): AppInfo[] {
  return apps.filter((app) => matches([app.name, app.description, app.category], query));
}

export function validateRequestHost(input: string): { ok: true; hostname: string } | { ok: false; message: string } {
  const parsed = parseDestination(input);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  return { ok: true, hostname: parsed.hostname };
}
