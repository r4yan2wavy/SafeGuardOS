import type {
  ApplyResult,
  DpiState,
  SettingsSnapshot,
  VolumeChange,
  WindowAction,
} from "../types";

export {};

declare global {
  interface Error {
    code?: string;
  }

  interface Window {
    settings: {
      snapshot(): Promise<SettingsSnapshot>;
      setVolume(value: number): Promise<VolumeChange>;
      setBrightness(value: number): Promise<{ value: number }>;
      setDpi(value: number): Promise<DpiState>;
      setWallpaper(id: string): Promise<ApplyResult>;
      wallpaperPreview(id: string): Promise<{ dataUrl: string }>;
      windowControl(action: WindowAction): Promise<{ ok: true }>;
    };
  }
}
