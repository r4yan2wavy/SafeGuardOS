import type { Report } from "@shared/types";

export interface ChartPoint {
  label: string;
  value: number;
}

export interface ReportSeries {
  usage: ChartPoint[];
  allowed: ChartPoint[];
  blocked: ChartPoint[];
}

function dayLabel(isoDate: string): string {
  const [, month, day] = isoDate.split("-");
  return month && day ? `${month}/${day}` : isoDate;
}

export function buildReportSeries(report: Report | null): ReportSeries {
  if (!report) return { usage: [], allowed: [], blocked: [] };
  return {
    usage: report.daily.map((day) => ({ label: dayLabel(day.date), value: day.usageSeconds })),
    allowed: report.daily.map((day) => ({ label: dayLabel(day.date), value: day.allowed })),
    blocked: report.daily.map((day) => ({ label: dayLabel(day.date), value: day.blocked })),
  };
}

export function hasReportData(report: Report | null): boolean {
  if (!report) return false;
  return (
    report.totals.usageSeconds > 0 ||
    report.totals.allowed > 0 ||
    report.totals.blocked > 0 ||
    report.totals.launches > 0 ||
    report.daily.some((day) => day.usageSeconds > 0 || day.allowed > 0 || day.blocked > 0)
  );
}

export function topHosts(report: Report | null, limit = 5): Report["topHosts"] {
  if (!report) return [];
  return [...report.topHosts].sort((a, b) => b.allowed + b.blocked - (a.allowed + a.blocked)).slice(0, limit);
}

export function topApps(report: Report | null, limit = 6): Report["apps"] {
  if (!report) return [];
  return [...report.apps].sort((a, b) => b.launches - a.launches).slice(0, limit);
}
