import type { BackupBundle } from "@shared/types";
import type { ParseBackupResult } from "../../ipc-types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Structural validation before the JSON is sent to the service. The service
 * performs the authoritative checksum and schema validation; the dashboard
 * only needs enough confidence to show an honest summary and confirmation.
 */
export function parseBackupBundle(text: string): ParseBackupResult {
  if (text.length > 2 * 1024 * 1024) return { ok: false, error: "That backup file is too large." };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file is not valid JSON." };
  }
  if (!isRecord(value)) return { ok: false, error: "That file does not contain a SafeguardOS backup." };
  if (value.format !== "safeguard-policy-backup") {
    return { ok: false, error: "That file is not a SafeguardOS policy backup." };
  }
  if (value.version !== 1) {
    return { ok: false, error: `Backup version ${String(value.version)} is not supported by this build.` };
  }
  if (typeof value.checksum !== "string" || !/^[a-f0-9]{64}$/i.test(value.checksum)) {
    return { ok: false, error: "The backup is missing a valid integrity checksum." };
  }
  if (!isRecord(value.data)) return { ok: false, error: "The backup has no policy data." };

  const data = value.data;
  const sites = data.sites;
  const schedules = data.schedules;
  const appApprovals = data.appApprovals;
  const locks = data.locks;
  if (!Array.isArray(sites)) return { ok: false, error: "The backup's sites section is missing." };
  if (!Array.isArray(schedules)) return { ok: false, error: "The backup's schedules section is missing." };
  if (!Array.isArray(appApprovals)) return { ok: false, error: "The backup's appApprovals section is missing." };
  if (!Array.isArray(locks)) return { ok: false, error: "The backup's locks section is missing." };
  if (!isRecord(data.settings)) return { ok: false, error: "The backup's settings section is missing." };
  if (!sites.every((site) => isRecord(site) && typeof site.hostname === "string" && typeof site.id === "string")) {
    return { ok: false, error: "The backup contains an invalid website rule." };
  }
  if (!schedules.every((schedule) => isRecord(schedule) && typeof schedule.childId === "number")) {
    return { ok: false, error: "The backup contains an invalid schedule." };
  }

  return { ok: true, bundle: value as unknown as BackupBundle };
}

export interface BackupSummary {
  sites: number;
  schedules: number;
  appApprovals: number;
  locks: number;
  exportedAt: string;
}

export function summariseBackup(bundle: BackupBundle): BackupSummary {
  return {
    sites: bundle.data.sites.length,
    schedules: bundle.data.schedules.length,
    appApprovals: bundle.data.appApprovals.length,
    locks: bundle.data.locks.length,
    exportedAt: bundle.exportedAt,
  };
}
