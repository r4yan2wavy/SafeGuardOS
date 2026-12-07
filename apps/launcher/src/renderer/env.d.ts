export {};

declare global {
  /** Node socket errors carry a code; shared main-process code relies on it. */
  interface Error {
    code?: string;
  }

  interface Window {
    launcher: {
      launchApp(appId: string): Promise<{ pid: number }>;
      openWebsite(hostname: string): Promise<{ opened: true }>;
      requestAccess(
        hostname: string,
        note?: string | null,
      ): Promise<{ requestId: number; status: "pending" | "already_pending" | "already_approved" }>;
      windowControl(action: "minimise" | "maximise" | "close"): Promise<{ ok: true }>;
    };
  }
}
