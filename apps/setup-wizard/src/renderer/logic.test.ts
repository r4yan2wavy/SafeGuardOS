import { describe, expect, it } from "vitest";
import type { AppInfo } from "@shared/types";
import {
  assessPassword,
  defaultApprovedAppIds,
  defaultScheduleWindows,
  validateChildPassword,
  validateParentPassword,
  validateSchedule,
  validateSiteInput,
  validateUsername,
} from "./logic";

describe("setup validation", () => {
  it("validates usernames", () => {
    expect(validateUsername("ava")).toBeNull();
    expect(validateUsername("ava_reed-2")).toBeNull();
    expect(validateUsername("Ava")).not.toBeNull();
    expect(validateUsername("a")).not.toBeNull();
    expect(validateUsername("root")).not.toBeNull();
    expect(validateUsername("ava reed")).not.toBeNull();
    expect(validateUsername("1ava")).not.toBeNull();
  });

  it("assesses and enforces parent passwords", () => {
    expect(validateParentPassword("short1")).not.toBeNull();
    expect(validateParentPassword("LongEnough123")).toBeNull();
    expect(assessPassword("LongEnough123!").score).toBe(4);
    expect(assessPassword("password").score).toBeLessThan(2);
    expect(validateChildPassword("small123")).toBeNull();
    expect(validateChildPassword("tiny")).not.toBeNull();
  });

  it("rejects duplicate and unsafe websites", () => {
    expect(validateSiteInput("wikipedia.org", [])).toEqual({ ok: true, hostname: "wikipedia.org" });
    expect(validateSiteInput("https://en.wikipedia.org/wiki", [])).toEqual({
      ok: true,
      hostname: "en.wikipedia.org",
    });
    expect(validateSiteInput("wikipedia.org", [{ hostname: "wikipedia.org" }]).ok).toBe(false);
    expect(validateSiteInput("10.0.0.1", []).ok).toBe(false);
    expect(validateSiteInput("javascript:alert(1)", []).ok).toBe(false);
  });

  it("accepts only sensible schedules", () => {
    expect(validateSchedule({ enabled: false, dailyLimitMinutes: null, windows: [] })).toBeNull();
    expect(validateSchedule({ enabled: true, dailyLimitMinutes: null, windows: [] })).not.toBeNull();
    expect(
      validateSchedule({
        enabled: true,
        dailyLimitMinutes: 120,
        windows: [{ weekday: 1, start: "08:00", end: "20:00" }],
      }),
    ).toBeNull();
    expect(
      validateSchedule({
        enabled: true,
        dailyLimitMinutes: 120,
        windows: [{ weekday: 1, start: "20:00", end: "08:00" }],
      }),
    ).not.toBeNull();
    expect(
      validateSchedule({
        enabled: true,
        dailyLimitMinutes: 5,
        windows: [{ weekday: 1, start: "08:00", end: "20:00" }],
      }),
    ).not.toBeNull();
  });

  it("provides weekday defaults", () => {
    const windows = defaultScheduleWindows();
    expect(windows).toHaveLength(7);
    expect(windows[0]).toEqual({ weekday: 1, start: "07:30", end: "20:00" });
    expect(windows[6]?.weekday).toBe(7);
  });

  it("selects sensible default applications", () => {
    const apps: AppInfo[] = [
      { id: "browser", name: "Safeguard Browser", description: "", category: "Internet", icon: "globe", approved: false },
      { id: "mousepad", name: "Text Editor", description: "", category: "Creativity", icon: "edit", approved: false },
      { id: "ristretto", name: "Image Viewer", description: "", category: "Creativity", icon: "eye", approved: false },
      { id: "galculator", name: "Calculator", description: "", category: "Utilities", icon: "grid", approved: false },
      { id: "game", name: "Blocks", description: "", category: "Games", icon: "grid", approved: false },
    ];
    expect(defaultApprovedAppIds(apps)).toEqual(["browser", "mousepad", "ristretto", "galculator"]);
  });
});
