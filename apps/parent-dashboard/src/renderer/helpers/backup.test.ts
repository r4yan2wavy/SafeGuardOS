import { describe, expect, it } from "vitest";
import type { BackupBundle, WebsiteRule } from "@shared/types";
import { parseBackupBundle, summariseBackup } from "./backup";

const rule: WebsiteRule = {
  id: "rule-1",
  childId: 1,
  hostname: "wikipedia.org",
  displayHost: "wikipedia.org",
  includeSubdomains: false,
  enabled: true,
  label: null,
  category: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  createdBy: "parent",
};

function bundle(overrides: Partial<BackupBundle> = {}): BackupBundle {
  return {
    format: "safeguard-policy-backup",
    version: 1,
    exportedAt: "2026-01-02T10:00:00Z",
    checksum: "a".repeat(64),
    data: {
      sites: [rule],
      schedules: [
        {
          childId: 1,
          enabled: true,
          timezone: "Europe/London",
          dailyLimitMinutes: 90,
          windows: [{ weekday: 1, start: "07:00", end: "20:00" }],
        },
      ],
      appApprovals: [{ childId: 1, appId: "browser", approved: true }],
      locks: [{ childId: 1, locked: false, reason: null }],
      settings: { timezone: "Europe/London" },
    },
    ...overrides,
  };
}

describe("parseBackupBundle", () => {
  it("accepts a structurally valid bundle", () => {
    const result = parseBackupBundle(JSON.stringify(bundle()));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.bundle.data.sites).toHaveLength(1);
  });

  it("rejects malformed JSON", () => {
    expect(parseBackupBundle("{nope").ok).toBe(false);
  });

  it("rejects another product's JSON", () => {
    const result = parseBackupBundle(JSON.stringify({ ...bundle(), format: "other" }));
    expect(result.ok).toBe(false);
  });

  it("rejects unsupported versions", () => {
    const result = parseBackupBundle(JSON.stringify(bundle({ version: 99 })));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/version/i);
  });

  it("rejects a missing checksum", () => {
    const result = parseBackupBundle(JSON.stringify({ ...bundle(), checksum: "xyz" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/checksum/i);
  });

  it("rejects missing sections", () => {
    const data = bundle().data as unknown as Record<string, unknown>;
    const broken = { ...bundle(), data: { ...data, sites: undefined } };
    const result = parseBackupBundle(JSON.stringify(broken));
    expect(result.ok).toBe(false);
  });

  it("rejects invalid website rules", () => {
    const data = bundle().data;
    const broken = { ...bundle(), data: { ...data, sites: [{ id: 1 }] } };
    const result = parseBackupBundle(JSON.stringify(broken));
    expect(result.ok).toBe(false);
  });

  it("rejects oversized files before parsing", () => {
    expect(parseBackupBundle("x".repeat(2 * 1024 * 1024 + 1)).ok).toBe(false);
  });
});

describe("summariseBackup", () => {
  it("counts restorable items", () => {
    expect(summariseBackup(bundle())).toMatchObject({
      sites: 1,
      schedules: 1,
      appApprovals: 1,
      locks: 1,
      exportedAt: "2026-01-02T10:00:00Z",
    });
  });
});
