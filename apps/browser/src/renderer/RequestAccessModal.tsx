import { useEffect, useState } from "react";
import { Button, Field, Icon, Modal, TextArea } from "@shared/ui";
import { bridge } from "./bridge";

interface RequestAccessModalProps {
  open: boolean;
  hostname: string;
  displayHost: string;
  onClose: () => void;
  onSubmitted: (hostname: string) => void;
}

type Phase = "form" | "sending" | "sent" | "error";

const MAX_NOTE = 200;

function requestErrorMessage(code: string, message: string): string {
  switch (code) {
    case "rate_limited":
      return "You've sent a few requests already. Please wait a little before trying again.";
    case "already_pending":
      return "You already asked a parent about this website. It's still waiting for a review.";
    case "already_approved":
      return "A parent has already approved this website. Go back and open it again.";
    case "unavailable":
      return "SafeguardOS can't reach the policy service right now. Please try again in a moment.";
    case "invalid_note":
      return "That note is too long. Keep it under 200 characters.";
    default:
      return message || "The request couldn't be sent. Please try again.";
  }
}

export function RequestAccessModal({ open, hostname, displayHost, onClose, onSubmitted }: RequestAccessModalProps) {
  const [phase, setPhase] = useState<Phase>("form");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [resultText, setResultText] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPhase("form");
    setNote("");
    setMessage(null);
    setResultText(null);
  }, [open, hostname]);

  async function submit() {
    if (phase === "sending") return;
    setPhase("sending");
    setMessage(null);
    const result = await bridge.requestAccess(hostname, note.trim() ? note.trim() : null);
    if (!result.ok) {
      setMessage(requestErrorMessage(result.error.code, result.error.message));
      setPhase("error");
      return;
    }
    onSubmitted(hostname);
    setPhase("sent");
    setResultText(
      result.data.status === "already_approved"
        ? "A parent has already approved this website. Close this window and open it again."
        : result.data.status === "already_pending"
          ? "Your earlier request is still waiting for a parent to review it."
          : "A parent can now review it in Parent Mode. It won't open until they approve it.",
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={phase === "sent" ? "Request sent" : "Ask a parent to approve this website"}
      description={
        phase === "sent"
          ? undefined
          : "SafeguardOS keeps unapproved websites blocked. Your request is stored on this computer and reviewed locally."
      }
      footer={
        phase === "sent" ? (
          <Button variant="primary" onClick={onClose}>
            Close
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={phase === "sending"}>
              Cancel
            </Button>
            <Button
              variant="primary"
              icon="send"
              onClick={() => void submit()}
              loading={phase === "sending"}
              disabled={note.length > MAX_NOTE}
            >
              Send request
            </Button>
          </>
        )
      }
    >
      {phase === "sent" ? (
        <div className="request-success">
          <span className="request-success__icon" aria-hidden="true">
            <Icon name="check" size={26} />
          </span>
          <div className="request-success__host">{displayHost}</div>
          <p>{resultText}</p>
          <p className="sg-small sg-muted">Nothing was opened. The website stays blocked until a parent decides.</p>
        </div>
      ) : (
        <div className="sg-stack">
          <div className="request-host">
            <span className="request-host__icon" aria-hidden="true">
              <Icon name="globe" size={18} />
            </span>
            <div>
              <div className="request-host__name">{displayHost}</div>
              {hostname !== displayHost && <div className="sg-small sg-muted sg-mono">{hostname}</div>}
            </div>
          </div>

          <Field
            label="Why would you like this website? (optional)"
            hint={`${note.length}/${MAX_NOTE} characters · A parent will see this note.`}
            error={note.length > MAX_NOTE ? "Please shorten your note." : undefined}
            htmlFor="request-note"
          >
            <TextArea
              id="request-note"
              value={note}
              maxLength={MAX_NOTE + 20}
              onChange={(event) => setNote(event.target.value)}
              placeholder="For example: it has a science article I need for homework."
              invalid={note.length > MAX_NOTE}
              rows={3}
            />
          </Field>

          {message && (
            <div className="request-error" role="alert">
              <Icon name="alert" size={16} />
              <span>{message}</span>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
