export const MIN_VOLUME = 0;
export const MAX_VOLUME = 150;
export const MIN_BRIGHTNESS = 10;
export const MAX_BRIGHTNESS = 100;
export const ALLOWED_DPI = [96, 120] as const;

export function validateVolume(value: unknown): { ok: true; value: number } | { ok: false; message: string } {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return { ok: false, message: "Volume must be a number." };
  }
  const rounded = Math.round(value);
  if (rounded < MIN_VOLUME || rounded > MAX_VOLUME) {
    return { ok: false, message: `Volume must be between ${MIN_VOLUME} and ${MAX_VOLUME}.` };
  }
  return { ok: true, value: rounded };
}

export function validateBrightness(value: unknown): { ok: true; value: number } | { ok: false; message: string } {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return { ok: false, message: "Brightness must be a number." };
  }
  const rounded = Math.round(value);
  if (rounded < MIN_BRIGHTNESS || rounded > MAX_BRIGHTNESS) {
    return { ok: false, message: `Brightness must be between ${MIN_BRIGHTNESS} and ${MAX_BRIGHTNESS}%.` };
  }
  return { ok: true, value: rounded };
}

export function validateDpi(value: unknown): { ok: true; value: number } | { ok: false; message: string } {
  if (typeof value !== "number" || !(ALLOWED_DPI as readonly number[]).includes(value)) {
    return { ok: false, message: "Text size must be normal or larger." };
  }
  return { ok: true, value };
}

/** Parse `pactl get-sink-volume` output into a percentage (0–150). */
export function parseVolumePercent(output: string): number | null {
  const match = output.match(/\/\s*(\d{1,3})%/)
  if (!match || !match[1]) return null;
  const value = Number.parseInt(match[1], 10);
  if (!Number.isFinite(value)) return null;
  return Math.min(MAX_VOLUME, Math.max(MIN_VOLUME, value));
}

/** Parse `pactl get-sink-mute` output. */
export function parseMute(output: string): boolean {
  return /\byes\b/i.test(output);
}

/** Parse `brightnessctl -m` machine output. */
export function parseBrightnessPercent(output: string): number | null {
  const parts = output.trim().split(",");
  const percentPart = parts.find((part) => part.trim().endsWith("%"));
  if (!percentPart) return null;
  const value = Number.parseInt(percentPart.replace("%", "").trim(), 10);
  if (!Number.isFinite(value)) return null;
  return Math.min(MAX_BRIGHTNESS, Math.max(0, value));
}

export function levelToLabel(value: number, max: number): string {
  if (value <= 0) return "Off";
  const percent = Math.round((value / max) * 100);
  if (percent >= 95) return "Maximum";
  if (percent >= 60) return "Comfortable";
  if (percent >= 30) return "Medium";
  return "Quiet";
}
