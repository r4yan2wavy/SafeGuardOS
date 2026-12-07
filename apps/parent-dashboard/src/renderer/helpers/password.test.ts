import { describe, expect, it } from "vitest";
import { passwordIssues, passwordStrength, strengthLabel } from "./password";

describe("passwordIssues", () => {
  it("accepts a strong passphrase", () => {
    expect(passwordIssues("Harbour-Lantern-42", "alex")).toEqual([]);
  });

  it("requires at least 12 characters", () => {
    expect(passwordIssues("Short1", "alex").join(" ")).toMatch(/12 characters/);
  });

  it("requires a number", () => {
    expect(passwordIssues("OnlyLettersHere", "alex").join(" ")).toMatch(/number/);
  });

  it("requires a letter", () => {
    expect(passwordIssues("123456789012", "alex").join(" ")).toMatch(/letter/);
  });

  it("rejects the username inside the password", () => {
    expect(passwordIssues("alex-Safe-Pass-42", "alex").join(" ")).toMatch(/username/);
  });

  it("rejects common passwords", () => {
    expect(passwordIssues("password1234", "alex").join(" ")).toMatch(/common/);
  });

  it("rejects an empty password", () => {
    expect(passwordIssues("", "alex").length).toBeGreaterThan(0);
  });
});

describe("strength meter", () => {
  it("scores an empty password as 0", () => {
    expect(passwordStrength("")).toBe(0);
  });

  it("scores a long mixed password highly", () => {
    expect(passwordStrength("Harbour-Lantern-42")).toBeGreaterThanOrEqual(3);
  });

  it("has labels for every score", () => {
    expect([0, 1, 2, 3, 4].map(strengthLabel)).toEqual(["Empty", "Weak", "Fair", "Good", "Strong"]);
  });
});
