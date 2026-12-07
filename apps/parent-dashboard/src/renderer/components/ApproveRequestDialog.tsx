import React, { useEffect, useState } from "react";
import type { AccessRequest } from "@shared/types";
import { Alert, Button, Field, Modal, TextInput, Toggle } from "@shared/ui";
import { api, friendlyError } from "../api";
import { useToast } from "./Toast";
import { HostCell } from "./HostCell";

export function ApproveRequestDialog({
  request,
  open,
  onClose,
  onDecided,
}: {
  request: AccessRequest | null;
  open: boolean;
  onClose: () => void;
  onDecided: () => void;
}) {
  const { showToast } = useToast();
  const [subdomains, setSubdomains] = useState(false);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSubdomains(false);
      setLabel("");
      setError(null);
    }
  }, [open, request?.id]);

  if (!request) return null;

  async function approve() {
    if (!request) return;
    setBusy(true);
    setError(null);
    try {
      await api.request("admin.requests.decide", {
        id: request.id,
        approve: true,
        includeSubdomains: subdomains,
        label: label.trim() || null,
      });
      showToast(`${request.displayHost} approved for ${request.childUsername}.`, "success");
      onDecided();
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
      title="Approve this website?"
      description="Approval only covers this hostname. Links from the site to other websites are still checked separately."
      onClose={onClose}
      dismissible={!busy}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void approve()}>
            Approve website
          </Button>
        </>
      }
    >
      <div className="pd-form">
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="pd-request-summary">
          <HostCell hostname={request.hostname} displayHost={request.displayHost} />
          <div className="sg-small sg-muted">
            Requested by {request.childUsername} · {new Date(request.requestedAt).toLocaleString()}
          </div>
          {request.note && <blockquote className="pd-note">“{request.note}”</blockquote>}
        </div>
        <Field htmlFor="pd-approval-label" label="Label (optional)" hint="Shown on the child's homepage tile.">
          <TextInput
            id="pd-approval-label"
            value={label}
            maxLength={60}
            placeholder={request.displayHost}
            onChange={(event) => setLabel(event.target.value)}
          />
        </Field>
        <Toggle
          checked={subdomains}
          onChange={setSubdomains}
          label="Also allow every subdomain"
          description={`This approves ${request.hostname} and any hostname ending in .${request.hostname}. Leave off to approve only the exact hostname.`}
        />
      </div>
    </Modal>
  );
}
