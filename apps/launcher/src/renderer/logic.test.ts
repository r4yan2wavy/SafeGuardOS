import { describe, expect, it } from "vitest";
import type { AppInfo, ChildStatus, WebsiteTile } from "@shared/types";
import {
  filterApps,
  filterWebsites,
  firstName,
  greetingFor,
  remainingLabel,
  restrictionFor,
  validateRequestHost,
} from "./logic";

const baseStatus: ChildStatus = {
  child: { id: 1, username: "ava", displayName: "Ava Reed", uid: 1001 },
  locked: false,
  withinSchedule: true,
  scheduleEnabled: true,
  usageTodaySeconds: 1200,
  remainingMinutes: 90,
  timezone: "Europe/London",
};

describe("launcher helpers", () => {
  it("greets by part of day", () => {
    expect(greetingFor(new Date(2026, 0, 1, 8, 0))).toBe("Good morning");
    expect(greetingFor(new Date(2026, 0, 1, 14, 0))).toBe("Good afternoon");
    expect(greetingFor(new Date(2026, 0, 1, 20, 0))).toBe("Good evening");
  });

  it("uses the first name only", () => {
    expect(firstName("Ava Reed")).toBe("Ava");
    expect(firstName("  ")).toBe("  ");
  });

  it("restricts when locked, outside schedule, or out of time", () => {
    expect(restrictionFor({ ...baseStatus, locked: true })?.restricted).toBe(true);
    expect(restrictionFor({ ...baseStatus, withinSchedule: false })?.title).toContain("Outside");
    expect(restrictionFor({ ...baseStatus, remainingMinutes: 0 })?.restricted).toBe(true);
  });

  it("warns but does not restrict near the limit", () => {
    const warning = restrictionFor({ ...baseStatus, remainingMinutes: 10 });
    expect(warning?.restricted).toBe(false);
    expect(warning?.tone).toBe("warning");
  });

  it("formats remaining time", () => {
    expect(remainingLabel({ ...baseStatus, remainingMinutes: 90 })).toBe("1 h 30 min left today");
    expect(remainingLabel({ ...baseStatus, remainingMinutes: 45 })).toBe("45 min left today");
    expect(remainingLabel({ ...baseStatus, remainingMinutes: null })).toBeNull();
  });

  it("filters websites and apps case-insensitively", () => {
    const sites: WebsiteTile[] = [
      { ruleId: "1", hostname: "wikipedia.org", displayHost: "wikipedia.org", label: "Wikipedia", category: "Learning" },
      { ruleId: "2", hostname: "khanacademy.org", displayHost: "khanacademy.org", label: "Khan Academy", category: "Learning" },
    ];
    expect(filterWebsites(sites, "wiki")).toHaveLength(1);
    expect(filterWebsites(sites, "learning")).toHaveLength(2);
    expect(filterWebsites(sites, "")).toHaveLength(2);

    const apps: AppInfo[] = [
      { id: "editor", name: "Text Editor", description: "Write", category: "Creativity", icon: "edit", approved: true },
      { id: "calc", name: "Calculator", description: "Numbers", category: "Utilities", icon: "grid", approved: true },
    ];
    expect(filterApps(apps, "calc")).toHaveLength(1);
    expect(filterApps(apps, "numbers")).toHaveLength(1);
  });

  it("validates requested website addresses", () => {
    expect(validateRequestHost("wikipedia.org")).toEqual({ ok: true, hostname: "wikipedia.org" });
    expect(validateRequestHost("https://en.wikipedia.org/wiki/Main_Page")).toEqual({
      ok: true,
      hostname: "en.wikipedia.org",
    });
    expect(validateRequestHost("not an address").ok).toBe(false);
    expect(validateRequestHost("192.168.1.1").ok).toBe(false);
    expect(validateRequestHost("ftp://example.com").ok).toBe(false);
  });
});
