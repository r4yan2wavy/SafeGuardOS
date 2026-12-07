import { describe, expect, it } from "vitest";
import type { Schedule, ScheduleWindow } from "@shared/types";
import {
  defaultWindows,
  describeSchedule,
  describeWindows,
  minutesToTime,
  sortWindows,
  timeToMinutes,
  validateWindows,
} from "./schedule";

const window = (weekday: number, start: string, end: string): ScheduleWindow => ({ weekday, start, end });

describe("time helpers", () => {
  it("parses valid 24-hour times", () => {
    expect(timeToMinutes("00:00")).toBe(0);
    expect(timeToMinutes("07:30")).toBe(450);
    expect(timeToMinutes("23:59")).toBe(1439);
  });

  it("rejects malformed times", () => {
    expect(timeToMinutes("24:00")).toBeNull();
    expect(timeToMinutes("7:30")).toBeNull();
    expect(timeToMinutes("12:60")).toBeNull();
    expect(timeToMinutes("noon")).toBeNull();
  });

  it("round-trips minutes to time", () => {
    expect(minutesToTime(450)).toBe("07:30");
    expect(minutesToTime(0)).toBe("00:00");
    expect(minutesToTime(1440)).toBe("00:00");
  });
});

describe("validateWindows", () => {
  it("accepts a normal weekday window", () => {
    expect(validateWindows([window(1, "07:30", "20:00")])).toEqual([]);
  });

  it("accepts an overnight window", () => {
    expect(validateWindows([window(5, "22:00", "02:00")])).toEqual([]);
  });

  it("rejects equal start and end", () => {
    expect(validateWindows([window(1, "08:00", "08:00")])).not.toEqual([]);
  });

  it("rejects malformed clock values", () => {
    expect(validateWindows([window(2, "25:00", "08:00")]).join(" ")).toMatch(/valid 24-hour/i);
  });

  it("rejects overlapping windows on the same day", () => {
    const errors = validateWindows([window(3, "09:00", "12:00"), window(3, "11:00", "13:00")]);
    expect(errors.join(" ")).toMatch(/overlapping/i);
  });

  it("allows adjacent windows", () => {
    expect(validateWindows([window(3, "09:00", "12:00"), window(3, "12:00", "13:00")])).toEqual([]);
  });

  it("detects early-morning overlap for overnight windows", () => {
    const errors = validateWindows([window(4, "22:00", "06:00"), window(4, "05:00", "07:00")]);
    expect(errors.join(" ")).toMatch(/overlapping/i);
  });

  it("does not reject the same hours on different days", () => {
    expect(validateWindows(defaultWindows())).toEqual([]);
  });
});

describe("descriptions", () => {
  it("summarises a weekday schedule", () => {
    expect(describeWindows(defaultWindows())).toBe("Monday–Friday 07:30–20:00");
  });

  it("marks overnight windows", () => {
    expect(describeWindows([window(6, "22:00", "02:00")])).toContain("overnight");
  });

  it("describes disabled schedules honestly", () => {
    const schedule: Schedule = {
      childId: 1,
      enabled: false,
      timezone: "Europe/London",
      dailyLimitMinutes: null,
      windows: defaultWindows(),
    };
    expect(describeSchedule(schedule)).toMatch(/No active schedule/);
  });

  it("includes the daily limit", () => {
    const schedule: Schedule = {
      childId: 1,
      enabled: true,
      timezone: "Europe/London",
      dailyLimitMinutes: 120,
      windows: defaultWindows(),
    };
    expect(describeSchedule(schedule)).toContain("120 min/day");
  });

  it("sorts windows by day and time", () => {
    const sorted = sortWindows([window(7, "10:00", "11:00"), window(1, "09:00", "10:00")]);
    expect(sorted.map((entry) => entry.weekday)).toEqual([1, 7]);
  });
});
