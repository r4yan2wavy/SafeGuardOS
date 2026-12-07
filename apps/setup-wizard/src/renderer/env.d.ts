import type { AppInfo, ChildSummary, SetupConfigureInput, SetupStatus } from "@shared/types";

export {};

declare global {
  interface Error {
    code?: string;
  }

  interface Window {
    setup: {
      status(): Promise<SetupStatus>;
      catalog(): Promise<{ apps: AppInfo[] }>;
      createParent(username: string, displayName: string, password: string): Promise<{ ok: true }>;
      createChild(username: string, displayName: string, password: string): Promise<{ child: ChildSummary }>;
      configure(input: SetupConfigureInput): Promise<{ ok: true }>;
      finish(): Promise<{ complete: true; recoveryCode: string }>;
      recovery(code: string, newPassword: string): Promise<{ ok: true }>;
      copyText(text: string): Promise<{ copied: true }>;
      logout(): Promise<{ ok: true }>;
      windowControl(action: "minimise" | "maximise" | "close"): Promise<{ ok: true }>;
    };
  }
}
