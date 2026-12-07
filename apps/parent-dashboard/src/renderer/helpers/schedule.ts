import type { Schedule, ScheduleWindow } from "@shared/types";

export const WEEKDAYS: Array<{ value: number; label: string; short: string }> = [
  { value: 1, label: "Monday", short: "Mon" },
  { value: 2, label: "Tuesday", short: "Tue" },
  { value: 3, label: "Wednesday", short: "Wed" },
  { value: 4, label: "Thursday", short: "Thu" },
  { value: 5, label: "Friday", short: "Fri" },
  { value: 6, label: "Saturday", short: "Sat" },
  { value: 7, label: "Sunday", short: "Sun" },
];

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function timeToMinutes(value: string): number | null {
  const match = TIME_PATTERN.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function minutesToTime(total: number): string {
  const safe = ((Math.round(total) % 1440) + 1440) % 1440;
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

export interface WindowSpan {
  weekday: number;
  start: number;
  end: number;
  overnight: boolean;
}

export function windowSpan(window: ScheduleWindow): WindowSpan | null {
  const start = timeToMinutes(window.start);
  const end = timeToMinutes(window.end);
  if (start === null || end === null || start === end) return null;
  return { weekday: window.weekday, start, end, overnight: end < start };
}

/** Split a window into half-open intervals within one weekday. */
function intervalsFor(window: ScheduleWindow): Array<[number, number]> {
  const span = windowSpan(window);
  if (!span) return [];
  return span.overnight
    ? [
        [span.start, 1440],
        [0, span.end],
      ]
    : [[span.start, span.end]];
}

export function validateWindows(windows: ScheduleWindow[]): string[] {
  const errors = new Set<string>();
  const byDay = new Map<number, Array<{ window: ScheduleWindow; spans: Array<[number, number]> }>>();

  for (const window of windows) {
    const day = WEEKDAYS.find((candidate) => candidate.value === window.weekday);
    if (!day) {
      errors.add("A schedule window has an invalid weekday.");
      continue;
    }
    const start = timeToMinutes(window.start);
    const end = timeToMinutes(window.end);
    if (start === null || end === null) {
      errors.add(`Use a valid 24-hour time for ${day.label}.`);
      continue;
    }
    if (start === end) {
      errors.add(`A ${day.label} window must end at a different time than it starts.`);
      continue;
    }
    const list = byDay.get(window.weekday) ?? [];
    list.push({ window, spans: intervalsFor(window) });
    byDay.set(window.weekday, list);
  }

  for (const [weekday, entries] of byDay) {
    const day = WEEKDAYS.find((candidate) => candidate.value === weekday);
    for (let first = 0; first < entries.length; first += 1) {
      for (let second = first + 1; second < entries.length; second += 1) {
        const a = entries[first]!;
        const b = entries[second]!;
        const overlaps = a.spans.some(([aStart, aEnd]) =>
          b.spans.some(([bStart, bEnd]) => aStart < bEnd && bStart < aEnd),
        );
        if (overlaps) {
          errors.add(`${day?.label ?? "That day"} has overlapping allowed-time windows.`);
        }
      }
    }
  }

  return [...errors];
}

function summariseGroup(days: number[], start: string, end: string): string {
  const dayLabel =
    days.length === 7
      ? "Every day"
      : days.length === 5 && days.every((day) => day >= 1 && day <= 5)
        ? "Monday–Friday"
        : days.length === 2 && days.includes(6) && days.includes(7)
          ? "Weekends"
          : days.map((day) => WEEKDAYS.find((candidate) => candidate.value === day)?.short ?? "?").join(", ");
  const suffix = end <= start ? " (overnight)" : "";
  return `${dayLabel} ${start}–${end}${suffix}`;
}

export function describeWindows(windows: ScheduleWindow[]): string {
  if (windows.length === 0) return "No allowed-time windows";
  const groups = new Map<string, number[]>();
  for (const window of windows) {
    const key = `${window.start}-${window.end}`;
    const days = groups.get(key) ?? [];
    days.push(window.weekday);
    groups.set(key, days);
  }
  return [...groups.entries()]
    .map(([key, days]) => {
      const [start, end] = key.split("-") as [string, string];
      return summariseGroup([...days].sort((a, b) => a - b), start, end);
    })
    .join(" · ");
}

export function describeSchedule(schedule: Schedule | null): string {
  if (!schedule) return "No schedule configured";
  if (!schedule.enabled) return "No active schedule — all-day access";
  const limit = schedule.dailyLimitMinutes === null ? "no daily limit" : `${schedule.dailyLimitMinutes} min/day`;
  return `${describeWindows(schedule.windows)} · ${limit}`;
}

export function sortWindows(windows: ScheduleWindow[]): ScheduleWindow[] {
  return [...windows].sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
}

export function defaultWindows(): ScheduleWindow[] {
  return [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: "07:30", end: "20:00" }));
}
