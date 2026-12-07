import React, { useEffect, useState } from "react";
import { LogoMark, Loading } from "@shared/ui";
import { api } from "./api";
import type { DashboardUser } from "../ipc-types";
import { AuthScreen } from "./components/AuthScreen";
import { Dashboard } from "./Dashboard";
import type { Theme } from "./components/ThemeToggle";
import { ToastProvider } from "./components/Toast";

function useTheme(): { theme: Theme; toggle: () => void } {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return localStorage.getItem("safeguard.dashboard.theme") === "dark" ? "dark" : "light";
    } catch {
      return "light";
    }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("safeguard.dashboard.theme", theme);
    } catch {
      // A read-only profile must not break the dashboard.
    }
  }, [theme]);

  return { theme, toggle: () => setTheme((value) => (value === "dark" ? "light" : "dark")) };
}

function Splash() {
  return (
    <div className="pd-splash">
      <LogoMark size={56} />
      <div className="pd-splash__title">SafeguardOS</div>
      <div className="pd-splash__sub">Parent Mode</div>
      <Loading label="Starting the dashboard…" />
    </div>
  );
}

export function App() {
  const { theme, toggle } = useTheme();
  const [user, setUser] = useState<DashboardUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .authStatus()
      .then((status) => {
        if (active && status.authenticated && status.user) setUser(status.user);
      })
      .catch(() => {
        // Auth screen will surface service failures on the first attempt.
      })
      .finally(() => {
        if (active) setChecking(false);
      });

    const unsubscribe = api.onAuthExpired(() => {
      setUser(null);
      setNotice("Parent Mode locked after 15 minutes of inactivity. Sign in again to continue.");
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    let last = 0;
    const activity = () => {
      const now = Date.now();
      if (now - last < 45_000) return;
      last = now;
      void api.ping().catch(() => undefined);
    };
    const events: Array<keyof WindowEventMap> = ["mousemove", "keydown", "pointerdown"];
    for (const event of events) window.addEventListener(event, activity, { passive: true });
    return () => {
      for (const event of events) window.removeEventListener(event, activity);
    };
  }, [user]);

  return (
    <ToastProvider>
      {checking ? (
        <Splash />
      ) : user ? (
        <Dashboard
          user={user}
          theme={theme}
          onToggleTheme={toggle}
          onSignedOut={() => {
            setUser(null);
            setNotice(null);
          }}
        />
      ) : (
        <AuthScreen
          notice={notice}
          onAuthenticated={(authenticated) => {
            setNotice(null);
            setUser(authenticated);
          }}
        />
      )}
    </ToastProvider>
  );
}
