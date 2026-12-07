import React, { useState } from "react";
import { Alert, Button, Field, Icon, LogoMark, TextInput, Wordmark } from "@shared/ui";
import { asApiError, api, friendlyError, type ApiError } from "../api";
import type { DashboardUser } from "../../ipc-types";

export function AuthScreen({
  notice,
  onAuthenticated,
}: {
  notice: string | null;
  onAuthenticated: (user: DashboardUser) => void;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!username.trim() || !password) {
      setError(asApiError(new Error("Enter your parent username and password.")));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const user = await api.login(username.trim(), password);
      setPassword("");
      onAuthenticated(user);
    } catch (caught) {
      setError(asApiError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pd-auth">
      <aside className="pd-auth__brand" aria-label="About SafeguardOS">
        <div className="pd-auth__glow" aria-hidden="true" />
        <div className="pd-auth__brand-top">
          <LogoMark size={46} />
          <Wordmark size={24} tone="light" />
        </div>

        <div className="pd-auth__brand-copy">
          <p className="pd-auth__kicker">Parent Mode</p>
          <h1 className="pd-auth__headline">A safer place to explore.</h1>
          <p className="pd-auth__lede">
            You decide which websites open, which applications run and when the computer can be used. The operating
            system enforces every decision.
          </p>
          <ul className="pd-auth__features">
            <li>
              <span className="pd-auth__feature-icon"><Icon name="globe" size={17} /></span>
              <span>
                <strong>Strict website approval</strong>
                <span>Approved sites never approve the links inside them.</span>
              </span>
            </li>
            <li>
              <span className="pd-auth__feature-icon"><Icon name="clock" size={17} /></span>
              <span>
                <strong>Real schedules and limits</strong>
                <span>Enforced by the OS, not just by a browser window.</span>
              </span>
            </li>
            <li>
              <span className="pd-auth__feature-icon"><Icon name="lock" size={17} /></span>
              <span>
                <strong>Local and private</strong>
                <span>Policies and records stay on this computer. No cloud account.</span>
              </span>
            </li>
          </ul>
        </div>

        <p className="pd-auth__brand-foot">SafeguardOS 0.1 · Runs on your computer, for your family.</p>
      </aside>

      <main className="pd-auth__panel">
        <div className="pd-auth__card">
          <div className="pd-auth__eyebrow">
            <Icon name="shield" size={15} />
            Parent sign-in
          </div>
          <h2 className="pd-auth__title">Welcome back</h2>
          <p className="pd-auth__subtitle">
            Sign in with the parent account you created during set-up. Child profiles cannot open this dashboard.
          </p>

          {notice && (
            <div className="pd-auth__notice">
              <Alert tone="info">{notice}</Alert>
            </div>
          )}
          {error && (
            <div className="pd-auth__notice" role="alert">
              <Alert tone="danger" title={error.code === "rate_limited" ? "Too many attempts" : undefined}>
                {friendlyError(error)}
              </Alert>
            </div>
          )}

          <form className="pd-auth__form" onSubmit={(event) => void submit(event)}>
            <Field label="Parent username" htmlFor="pd-username">
              <TextInput
                id="pd-username"
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="e.g. alex"
                autoFocus
                disabled={busy}
              />
            </Field>
            <Field label="Password" htmlFor="pd-password">
              <div className="pd-password-field">
                <TextInput
                  id="pd-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={busy}
                />
                <button
                  type="button"
                  className="pd-inline-button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((value) => !value)}
                  tabIndex={0}
                >
                  <Icon name="eye" size={17} />
                </button>
              </div>
            </Field>
            <Button type="submit" variant="primary" size="lg" block loading={busy}>
              {busy ? "Checking account…" : "Open Parent Mode"}
            </Button>
          </form>

          <p className="pd-auth__note">
            SafeguardOS checks your password against the Linux parent account. Wrong passwords are rate-limited and
            recorded locally.
          </p>
        </div>
      </main>
    </div>
  );
}
