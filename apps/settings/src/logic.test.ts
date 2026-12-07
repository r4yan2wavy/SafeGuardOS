import { describe, expect, it } from "vitest";
import {
  parseBrightnessPercent,
  parseMute,
  parseVolumePercent,
  validateBrightness,
  validateDpi,
  validateVolume,
} from "./logic";

describe("settings validation", () => {
  it("accepts and clamps volume within range only", () => {
    expect(validateVolume(45)).toEqual({ ok: true, value: 45 });
    expect(validateVolume(150).ok).toBe(true);
    expect(validateVolume(-1).ok).toBe(false);
    expect(validateVolume(151).ok).toBe(false);
    expect(validateVolume(Number.NaN).ok).toBe(false);
    expect(validateVolume("40").ok).toBe(false);
  });

  it("prevents a black screen brightness value", () => {
    expect(validateBrightness(10).ok).toBe(true);
    expect(validateBrightness(9).ok).toBe(false);
    expect(validateBrightness(101).ok).toBe(false);
  });

  it("only allows the two supported text sizes", () => {
    expect(validateDpi(96).ok).toBe(true);
    expect(validateDpi(120).ok).toBe(true);
    expect(validateDpi(110).ok).toBe(false);
  });

  it("parses pactl volume and mute output", () => {
    const output =
      "Volume: front-left: 45875 /  70% / -8.24 dB,   front-right: 45875 /  70% / -8.24 dB\n        balance 0.00";
    expect(parseVolumePercent(output)).toBe(70);
    expect(parseVolumePercent("no volume here")).toBeNull();
    expect(parseMute("Mute: yes")).toBe(true);
    expect(parseMute("Mute: no")).toBe(false);
  });

  it("parses brightnessctl machine output", () => {
    expect(parseBrightnessPercent("intel_backlight,backlight,120,48%,250")).toBe(48);
    expect(parseBrightnessPercent("bad output")).toBeNull();
  });
});
