import { describe, expect, it } from "vitest";
import { ADMIN_ALLOWED_METHODS, isAllowedAdminMethod } from "./allowed-methods";

describe("dashboard IPC method allowlist", () => {
  it("allows parent management methods", () => {
    expect(isAllowedAdminMethod("admin.overview")).toBe(true);
    expect(isAllowedAdminMethod("admin.sites.add")).toBe(true);
    expect(isAllowedAdminMethod("admin.backup.restore")).toBe(true);
    expect(isAllowedAdminMethod("auth.changePassword")).toBe(true);
  });

  it("refuses authentication methods that would expose a token", () => {
    expect(isAllowedAdminMethod("auth.login")).toBe(false);
    expect(isAllowedAdminMethod("auth.status")).toBe(false);
  });

  it("refuses child, setup and internal methods", () => {
    expect(isAllowedAdminMethod("child.decideWeb")).toBe(false);
    expect(isAllowedAdminMethod("setup.parent.create")).toBe(false);
    expect(isAllowedAdminMethod("internal.netDecide")).toBe(false);
    expect(isAllowedAdminMethod("health.ping")).toBe(false);
  });

  it("refuses non-string method names", () => {
    expect(isAllowedAdminMethod(null)).toBe(false);
    expect(isAllowedAdminMethod({ method: "admin.overview" })).toBe(false);
    expect(isAllowedAdminMethod("admin.overview; rm -rf /")).toBe(false);
  });

  it("keeps the allowlist free of duplicates and empty entries", () => {
    expect(ADMIN_ALLOWED_METHODS.size).toBeGreaterThan(20);
    expect([...ADMIN_ALLOWED_METHODS].every((method) => method.startsWith("admin.") || method === "auth.changePassword")).toBe(true);
  });
});
