import React, { useState } from "react";
import { Alert, Button, Field, Modal, TextInput } from "@shared/ui";
import { api, friendlyError } from "../api";

export function ReauthDialog({
  open,
  title,
  description,
  confirmLabel,
  onClose,
  onConfirmed,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  onClose: () => void;
  onConfirmed: (password: string) => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    if (busy) return;
    setPassword("");
    setError(null);
    onClose();
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!password) {
      setError("Enter your parent password.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.reauthenticate(password);
      await onConfirmed(password);
      setPassword("");
      onClose();
    } catch (caught) {
      setError(friendlyError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      title={title}
      description={description}
      onClose={close}
      dismissible={!busy}
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} type="submit" form="pd-reauth-form">
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form id="pd-reauth-form" className="pd-form" onSubmit={(event) => void submit(event)}>
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Parent password" hint="SafeguardOS verifies your Linux parent account password." htmlFor="pd-reauth-password">
          <TextInput
            id="pd-reauth-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoFocus
          />
        </Field>
      </form>
    </Modal>
  );
}
