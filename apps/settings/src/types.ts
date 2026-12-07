export interface WallpaperOption {
  id: string;
  label: string;
  path: string;
  available: boolean;
}

export interface VolumeState {
  available: boolean;
  value: number | null;
  muted: boolean;
  error: string | null;
}

export interface BrightnessState {
  available: boolean;
  value: number | null;
  error: string | null;
}

export interface DpiState {
  available: boolean;
  value: number;
  error: string | null;
}

export interface SettingsSnapshot {
  account: {
    username: string;
    displayName: string;
    uid: number;
  };
  device: {
    hostname: string;
    osName: string;
    osVersion: string;
  };
  volume: VolumeState;
  brightness: BrightnessState;
  dpi: DpiState;
  wallpapers: WallpaperOption[];
}

export interface VolumeChange {
  value: number;
  muted: boolean;
}

export interface ApplyResult {
  applied: number;
}

export type WindowAction = "minimise" | "maximise" | "close";
