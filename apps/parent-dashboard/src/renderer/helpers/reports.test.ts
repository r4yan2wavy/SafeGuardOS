import { describe, expect, it } from "vitest";
import type { Report } from "@shared/types";
import { buildReportSeries, hasReportData, topApps, topHosts } from "./reports";

const report: Report = {
  days: 7,
  daily: [
    { date: "2026-01-01", usageSeconds: 1200, allowed: 8, blocked: 2 },
    { date: "2026-01-02", usageSeconds: 0, allowed: 0, blocked: 5 },
  ],
  topHosts: [
    { hostname: "wikipedia.org", displayHost: "wikipedia.org", allowed: 8, blocked: 0 },
    { hostname: "example.org", displayHost: "example.org", allowed: 0, blocked: 9 },
  ],
  apps: [
    { appId: "browser", name: "Safeguard Browser", launches: 4 },
    { appId: "editor", name: "Text Editor", launches: 1 },
  ],
  totals: { usageSeconds: 1200, allowed: 8, blocked: 7, launches: 5 },
};

describe("buildReportSeries", () => {
  it("builds chronological series", () => {
    const series = buildReportSeries(report);
    expect(series.usage.map((point) => point.label)).toEqual(["01/01", "01/02"]);
    expect(series.blocked[1]?.value).toBe(5);
  });

  it("returns empty series for no report", () => {
    expect(buildReportSeries(null)).toEqual({ usage: [], allowed: [], blocked: [] });
  });

  it("keeps zero days so gaps are visible", () => {
    const series = buildReportSeries(report);
    expect(series.usage).toHaveLength(2);
    expect(series.usage[1]?.value).toBe(0);
  });
});

describe("report helpers", () => {
  it("detects an empty report", () => {
    const empty: Report = {
      days: 7,
      daily: [],
      topHosts: [],
      apps: [],
      totals: { usageSeconds: 0, allowed: 0, blocked: 0, launches: 0 },
    };
    expect(hasReportData(empty)).toBe(false);
    expect(hasReportData(report)).toBe(true);
    expect(hasReportData(null)).toBe(false);
  });

  it("ranks hosts by total activity", () => {
    expect(topHosts(report, 1)[0]?.hostname).toBe("example.org");
  });

  it("ranks apps by launches", () => {
    expect(topApps(report, 1)[0]?.appId).toBe("browser");
  });
});
