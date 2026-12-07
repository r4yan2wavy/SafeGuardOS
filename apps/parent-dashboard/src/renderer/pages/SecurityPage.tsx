import React, { useMemo, useState } from "react";
import type { BackupBundle, Health, LockState } from "@shared/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Modal,
  PageHeader,
  TextInput,
} from "@shared/ui";
import { formatDateTime, relativeTime, titleCase } from "@shared/format";
import { api, friendlyError } from "../api";
import type { DashboardUser } from "../../ipc-types";
import { useApi } from "../hooks";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ReauthDialog } from "../components/ReauthDialog";
import { ErrorPanel, LoadingPanel } from "../components/PageState";
import { useToast } from "../components/Toast";
import { parseBackupBundle, summariseBackup, type BackupSummary } from "../helpers/backup";
import { passwordIssues, passwordStrength, strengthLabel } from "../helpers/password";
import type { Tone } from "../helpers/labels";

function statusTone(value: string): Tone {
  if (value === "ok") return "success";
  if (value === "degraded" || value === "unknown") return "warning";
  if (value === "error" || value === "down") return "danger";
  return "neutral";
}

function healthChecks(health: Health) {
  return [
    { label: "Policy service", value: health.policyService, detail: "Makes every allow/deny decision locally." },
    { label: "Policy database", value: health.database, detail: "SQLite policy store; failures deny access." },
    { label: "Network firewall", value: health.firewall, detail: "Per-child egress lock applied by nftables." },
    { label: "Network broker", value: health.broker, detail: "Allowlisting proxy for child traffic." },
  ];
}

function RestoreDialog({
  open,
  fileName,
  summary,
  busy,
  onClose,
  onConfirm,
  error,
}: {
  open: boolean;
  fileName: string;
  summary: BackupSummary | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  error: string | null;
}) {
  return (
    <Modal
      open={open}
      title="Restore this policy backup?"
      description={`File: ${fileName}`}
      onClose={onClose}
      dismissible={!busy}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={onConfirm}>
            Continue to password
          </Button>
        </>
      }
    >
      <div className="pd-form">
        {error && <Alert tone="danger">{error}</Alert>}
        <Alert tone="warning" title="This replaces current policy">
          Website rules, schedules, application approvals and locks in the backup replace the current local policy.
          Parent accounts and passwords are never changed by a restore.
        </Alert>
        {summary && (
          <div className="pd-restore-summary">
            <div><span className="sg-muted">Exported</span><strong>{formatDateTime(summary.exportedAt)}</strong></div>
            <div><span className="sg-muted">Website rules</span><strong>{summary.sites}</strong></div>
            <div><span className="sg-muted">Schedules</span><strong>{summary.schedules}</strong></div>
            <div><span className="sg-muted">App approvals</span><strong>{summary.appApprovals}</strong></div>
            <div><span className="sg-muted">Lock entries</span><strong>{summary.locks}</strong></div>
          </div>
        )}
        <p className="sg-small sg-muted">
          You will be asked for your parent password again before the service applies the backup.
        </p>
      </div>
    </Modal>
  );
}

export function SecurityPage({
  user,
  childId,
  refreshKey,
  onDataChanged,
}: {
  user: DashboardUser;
  childId: number | null;
  refreshKey: number;
  onDataChanged: () => void;
}) {
  const { showToast } = useToast();
  const health = useApi(() => api.request("admin.health"), [refreshKey]);
  const events = useApi(() => api.request("admin.events.security", { limit: 40 }), [refreshKey]);
  const lock = useApi(
    () => (childId === null ? Promise.resolve<LockState | null>(null) : api.request("admin.lock.get", { childId })),
    [childId, refreshKey],
  );

  const [lockBusy, setLockBusy] = useState(false);
  const [confirmLock, setConfirmLock] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordDone, setPasswordDone] = useState(false);

  const [reauthMode, setReauthMode] = useState<"recovery" | "restore" | null>(null);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<{
    bundle: BackupBundle;
    fileName: string;
    summary: BackupSummary;
  } | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  const issues = useMemo(
    () => (newPassword.length > 0 ? passwordIssues(newPassword, user.username) : []),
    [newPassword, user.username],
  );
  const mismatch = confirmPassword.length > 0 && confirmPassword !== newPassword;
  const strength = passwordStrength(newPassword);
  const canChangePassword =
    currentPassword.length > 0 && newPassword.length > 0 && issues.length === 0 && !mismatch && !passwordBusy;

  async function setLocked(locked: boolean) {
    if (childId === null) return;
    setLockBusy(true);
    try {
      await api.request("admin.lock.set", {
        childId,
        locked,
        reason: locked ? "Locked from Security and recovery" : null,
      });
      showToast(locked ? "Child Mode locked." : "Child Mode unlocked.", "success");
      lock.reload();
      onDataChanged();
    } catch (error) {
      showToast(friendlyError(error), "error");
    } finally {
      setLockBusy(false);
    }
  }

  async function changePassword(event: React.FormEvent) {
    event.preventDefault();
    if (!canChangePassword) return;
    setPasswordBusy(true);
    setPasswordError(null);
    setPasswordDone(false);
    try {
      await api.reauthenticate(currentPassword);
      await api.request("auth.changePassword", {
        currentPassword,
        newPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordDone(true);
      showToast("Parent password changed for the Linux parent account.", "success");
    } catch (error) {
      setPasswordError(friendlyError(error));
    } finally {
      setPasswordBusy(false);
    }
  }

  async function exportBackup() {
    setBackupBusy(true);
    try {
      const bundle = await api.request("admin.backup.export");
      const saved = await api.exportJson(
        `safeguard-policy-backup-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(bundle, null, 2),
      );
      if (saved.saved) showToast(`Backup saved to ${saved.path ?? "the selected file"}.`, "success");
      else showToast("Backup export cancelled.", "info");
    } catch (error) {
      showToast(friendlyError(error), "error");
    } finally {
      setBackupBusy(false);
    }
  }

  async function chooseBackup() {
    setBackupBusy(true);
    setRestoreError(null);
    try {
      const file = await api.readJson();
      if (file.canceled) return;
      const parsed = parseBackupBundle(file.content ?? "");
      if (!parsed.ok) {
        setRestoreError(parsed.error);
        showToast(parsed.error, "error");
        return;
      }
      setPendingRestore({
        bundle: parsed.bundle,
        fileName: file.fileName ?? "backup.json",
        summary: summariseBackup(parsed.bundle),
      });
      setRestoreConfirmOpen(true);
    } catch (error) {
      showToast(friendlyError(error), "error");
    } finally {
      setBackupBusy(false);
    }
  }

  async function copyRecoveryCode() {
    if (!recoveryCode) return;
    try {
      await navigator.clipboard.writeText(recoveryCode);
      showToast("Recovery code copied.", "success");
    } catch {
      showToast("Could not copy automatically. Select the code and copy it manually.", "error");
    }
  }

  const checks = health.data ? healthChecks(health.data) : [];

  return (
    <div className="sg-stack" style={{ gap: 20 }}>
      <PageHeader
        eyebrow="Parent controls"
        title="Security and recovery"
        description="These actions are authorised by the privileged policy service and recorded locally. Passwords are verified against the Linux parent account."
        actions={
          <Button
            variant="secondary"
            icon="refresh"
            onClick={() => {
              health.reload();
              events.reload();
              lock.reload();
            }}
          >
            Refresh
          </Button>
        }
      />

      <div className="pd-grid pd-grid--security">
        <div className="sg-stack" style={{ gap: 16 }}>
          <Card
            title="Computer lock"
            subtitle="Locking is enforced at login and by ending the child's session."
            actions={
              childId !== null && lock.data ? (
                <Badge tone={lock.data.locked ? "warning" : "success"}>
                  {lock.data.locked ? "Locked" : "Unlocked"}
                </Badge>
              ) : undefined
            }
          >
            {childId === null ? (
              <EmptyState icon="users" title="No child profile" description="There is no child account to lock." />
            ) : lock.error ? (
              <ErrorPanel error={lock.error} onRetry={lock.reload} />
            ) : lock.loading && !lock.data ? (
              <LoadingPanel label="Reading lock state…" />
            ) : lock.data?.locked ? (
              <div className="sg-row sg-row-between pd-wrap">
                <p className="sg-small sg-muted">Child Mode is paused. The parent session is not affected.</p>
                <Button variant="secondary" icon="unlock" loading={lockBusy} onClick={() => void setLocked(false)}>
                  Unlock Child Mode
                </Button>
              </div>
            ) : (
              <div className="sg-row sg-row-between pd-wrap">
                <p className="sg-small sg-muted">End the child's session now and block sign-in until you unlock it.</p>
                <Button variant="primary" icon="lock" onClick={() => setConfirmLock(true)}>
                  Lock Child Mode
                </Button>
              </div>
            )}
          </Card>

          <Card title="Change parent password" subtitle={`Linux parent account · @${user.username}`}>
            <form className="pd-form" onSubmit={(event) => void changePassword(event)}>
              {passwordError && <Alert tone="danger">{passwordError}</Alert>}
              {passwordDone && <Alert tone="success">Password changed. Use the new password at the next sign-in.</Alert>}
              <Field label="Current password" htmlFor="pd-current-password">
                <TextInput
                  id="pd-current-password"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(event) => {
                    setCurrentPassword(event.target.value);
                    setPasswordDone(false);
                  }}
                />
              </Field>
              <Field
                label="New password"
                htmlFor="pd-new-password"
                hint="At least 12 characters, with a letter and a number. Avoid names and common passwords."
              >
                <TextInput
                  id="pd-new-password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => {
                    setNewPassword(event.target.value);
                    setPasswordDone(false);
                  }}
                />
              </Field>
              {newPassword.length > 0 && (
                <div className="pd-strength">
                  <div className="pd-strength__bars" aria-hidden="true">
                    {[1, 2, 3, 4].map((level) => (
                      <span key={level} className={strength >= level ? `is-${strength}` : ""} />
                    ))}
                  </div>
                  <span className="sg-small sg-muted">Strength: {strengthLabel(strength)}</span>
                  {issues.length > 0 && (
                    <ul className="pd-error-list">
                      {issues.map((issue) => (
                        <li key={issue}>{issue}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              <Field label="Confirm new password" htmlFor="pd-confirm-password" error={mismatch ? "The passwords do not match." : undefined}>
                <TextInput
                  id="pd-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    setPasswordDone(false);
                  }}
                  invalid={mismatch}
                />
              </Field>
              <div className="sg-row sg-row-between pd-wrap">
                <p className="sg-small sg-muted" style={{ maxWidth: "52ch" }}>
                  The policy service re-verifies your current password before calling the system password tool. Your
                  password is never stored in the policy database.
                </p>
                <Button type="submit" variant="primary" loading={passwordBusy} disabled={!canChangePassword}>
                  Change password
                </Button>
              </div>
            </form>
          </Card>

          <Card title="Recovery code" subtitle="A one-time offline code for the documented recovery path.">
            <p className="sg-small sg-muted">
              Generate a recovery code and keep it somewhere safe outside this computer. The code is shown once; only a
              hash is stored. It cannot be used from the child account without physical recovery-mode access.
            </p>
            <div className="sg-row sg-row-between pd-wrap" style={{ marginTop: 14 }}>
              <Button
                variant="secondary"
                icon="shield"
                onClick={() => setReauthMode("recovery")}
                disabled={recoveryCode !== null}
              >
                Generate recovery code
              </Button>
              <span className="sg-small sg-muted">Requires a fresh password confirmation.</span>
            </div>
          </Card>
        </div>

        <div className="sg-stack" style={{ gap: 16 }}>
          <Card title="Policy backup" subtitle="Local JSON, checksum-validated by the policy service.">
            <div className="pd-form">
              <Alert tone="info" title="What is included">
                Website rules, schedules, application approvals and locks. Parent passwords, recovery codes and activity
                history are never exported.
              </Alert>
              <div className="pd-backup-actions">
                <Button variant="primary" icon="download" loading={backupBusy} onClick={() => void exportBackup()}>
                  Export backup
                </Button>
                <Button variant="secondary" icon="upload" loading={backupBusy} onClick={() => void chooseBackup()}>
                  Restore backup
                </Button>
              </div>
              {restoreError && <Alert tone="danger">{restoreError}</Alert>}
              <p className="sg-small sg-muted">
                Restoring requires a fresh parent password confirmation and replaces only validated policy. It cannot
                weaken account permissions or authentication.
              </p>
            </div>
          </Card>

          <Card
            title="System health"
            subtitle={health.data ? `Checked ${relativeTime(health.data.checkedAt)}` : "Reading health…"}
            actions={
              <Button size="sm" variant="ghost" onClick={health.reload}>
                Check now
              </Button>
            }
          >
            {health.error ? (
              <ErrorPanel error={health.error} onRetry={health.reload} />
            ) : health.loading && !health.data ? (
              <LoadingPanel label="Checking protection layers…" />
            ) : (
              <>
                <div className="pd-health-list">
                  {checks.map((check) => (
                    <div key={check.label} className="pd-health-row">
                      <div>
                        <strong>{check.label}</strong>
                        <span className="sg-small sg-muted">{check.detail}</span>
                      </div>
                      <Badge tone={statusTone(check.value)}>{check.value}</Badge>
                    </div>
                  ))}
                </div>
                {health.data?.detail && <p className="sg-small sg-muted">{health.data.detail}</p>}
                {health.data && (health.data.policyService !== "ok" || health.data.database !== "ok") && (
                  <Alert tone="danger" title="Protection degraded">
                    Website decisions fail closed while the policy service or database is unhealthy. Check the service
                    log before making policy changes.
                  </Alert>
                )}
              </>
            )}
          </Card>
        </div>
      </div>

      <Card
        title="Security events"
        subtitle="Local audit trail for sensitive actions"
        actions={
          <Button size="sm" variant="ghost" onClick={events.reload}>
            Refresh
          </Button>
        }
        flush
      >
        {events.error ? (
          <div className="pd-pad"><ErrorPanel error={events.error} onRetry={events.reload} /></div>
        ) : events.loading && !events.data ? (
          <LoadingPanel label="Reading security events…" />
        ) : (events.data ?? []).length === 0 ? (
          <EmptyState icon="shield" title="No security events yet" description="Failed sign-ins, lock changes, backups and policy changes will be recorded here." />
        ) : (
          <div className="sg-table-wrap">
            <table className="sg-table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Detail</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {(events.data ?? []).map((event) => (
                  <tr key={event.id}>
                    <td className="sg-table__primary">{titleCase(event.kind.replace(/_/g, " "))}</td>
                    <td className="sg-small">{event.detail}</td>
                    <td className="sg-small sg-muted" title={formatDateTime(event.createdAt)}>
                      {relativeTime(event.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ReauthDialog
        open={reauthMode === "recovery"}
        title="Confirm your parent password"
        description="A recovery code grants offline access to Parent Mode recovery. It must be stored away from the child."
        confirmLabel="Generate code"
        onClose={() => setReauthMode(null)}
        onConfirmed={async (password) => {
          const result = await api.request("admin.recovery.issue", { password });
          setRecoveryCode(result.code);
        }}
      />

      <ReauthDialog
        open={reauthMode === "restore"}
        title="Confirm before restoring"
        description="Restoring replaces website rules, schedules, application approvals and locks with the validated backup."
        confirmLabel="Restore policy"
        onClose={() => setReauthMode(null)}
        onConfirmed={async () => {
          if (!pendingRestore) throw new Error("No backup selected.");
          const result = await api.request("admin.backup.restore", { bundle: pendingRestore.bundle });
          showToast(
            `Policy restored: ${result.sites} website rules and ${result.schedules} schedules.`,
            "success",
          );
          setPendingRestore(null);
          setRestoreError(null);
          onDataChanged();
          health.reload();
          events.reload();
        }}
      />

      <RestoreDialog
        open={restoreConfirmOpen}
        fileName={pendingRestore?.fileName ?? ""}
        summary={pendingRestore?.summary ?? null}
        busy={false}
        error={restoreError}
        onClose={() => setRestoreConfirmOpen(false)}
        onConfirm={() => {
          setRestoreConfirmOpen(false);
          setReauthMode("restore");
        }}
      />

      <Modal
        open={recoveryCode !== null}
        title="Your recovery code"
        description="This is shown only once. Store it offline, away from this computer and away from the child's account."
        onClose={() => setRecoveryCode(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRecoveryCode(null)}>
              Close
            </Button>
            <Button variant="primary" icon="download" onClick={() => void copyRecoveryCode()}>
              Copy code
            </Button>
          </>
        }
      >
        <div className="pd-recovery-code" aria-live="polite">{recoveryCode}</div>
        <Alert tone="warning" title="Keep it private">
          The recovery code can reset parent access only through the documented physical recovery workflow. It must not
          be stored on this computer.
        </Alert>
      </Modal>

      <ConfirmDialog
        open={confirmLock}
        title="Lock Child Mode now?"
        description="The child's session ends immediately and the child cannot sign back in until you unlock it."
        confirmLabel="Lock computer"
        busy={lockBusy}
        onClose={() => setConfirmLock(false)}
        onConfirm={async () => {
          setConfirmLock(false);
          await setLocked(true);
        }}
      />
    </div>
  );
}
