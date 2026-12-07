import { useEffect, useState } from "react";
import { Badge, Button, Icon } from "@shared/ui";
import type { BlockedInfo } from "@shared/types";
import { bridge } from "./bridge";

interface BlockedViewProps {
  info: BlockedInfo;
  childName: string | null;
  alreadyRequested: boolean;
  onRequest: () => void;
  onHome: () => void;
}

type RequestStatus = "none" | "pending" | "approved" | "denied" | "unknown";

function headline(reason: string): string {
  switch (reason) {
    case "locked":
      return "The computer is locked right now.";
    case "outside_schedule":
    case "daily_limit":
      return "Computer time is finished for now.";
    case "invalid_hostname":
    case "ip_address":
    case "unsupported_scheme":
    case "unsupported_port":
      return "This kind of address isn't allowed.";
    case "unavailable":
    case "service_error":
      return "SafeguardOS can't check this website right now.";
    default:
      return "This website hasn't been approved yet.";
  }
}

function reasonLabel(reason: string): string {
  switch (reason) {
    case "not_approved":
      return "Not approved";
    case "subdomain_not_allowed":
      return "Subdomain not approved";
    case "locked":
      return "Locked by a parent";
    case "outside_schedule":
    case "daily_limit":
      return "Outside allowed time";
    case "unavailable":
    case "service_error":
      return "Service unavailable";
    case "unsupported_port":
    case "invalid_hostname":
    case "ip_address":
    case "unsupported_scheme":
      return "Unsupported address";
    default:
      return "Blocked";
  }
}

function explanation(reason: string, childName: string | null): string {
  const name = childName ? childName.split(" ")[0] : "you";
  switch (reason) {
    case "locked":
      return "A parent has paused computer use. Ask them to unlock it in Parent Mode when it's time to use the computer again.";
    case "outside_schedule":
    case "daily_limit":
      return "The times your parent set for computer use have ended. Your allowed time will start again during the next scheduled window.";
    case "invalid_hostname":
    case "ip_address":
    case "unsupported_port":
      return "SafeguardOS only opens named websites that a parent has approved, over a secure connection. Direct addresses and unusual ports are blocked by default.";
    case "unsupported_scheme":
      return "Only secure web pages can be opened here. Apps and links that try to launch something else are blocked.";
    case "unavailable":
    case "service_error":
      return "The policy service isn't answering, so every destination stays blocked. Ask a parent to check Parent Mode → Security → System health.";
    default:
      return `Every website needs its own approval. Ask a parent to approve this one for ${name} in Parent Mode. Approving one site never approves the sites it links to.`;
  }
}

export function BlockedView({ info, childName, alreadyRequested, onRequest, onHome }: BlockedViewProps) {
  const [requestStatus, setRequestStatus] = useState<RequestStatus>(alreadyRequested ? "pending" : "none");

  useEffect(() => {
    let cancelled = false;
    setRequestStatus(alreadyRequested ? "pending" : "none");
    if (!info.canRequest) return;
    void bridge.requestStatus(info.hostname).then((result) => {
      if (cancelled || !result.ok) return;
      setRequestStatus(result.data.status);
    });
    return () => {
      cancelled = true;
    };
  }, [info.hostname, info.canRequest, alreadyRequested]);

  const host = info.displayHost || info.hostname || "this website";
  const canAsk = info.canRequest && requestStatus !== "pending" && requestStatus !== "approved";
  const showRequest = info.canRequest;

  return (
    <div className="state-wrap">
      <section className="blocked-card" aria-labelledby="blocked-title">
        <div className="blocked-card__art" aria-hidden="true">
          <span className="blocked-card__ring" />
          <span className="blocked-card__shield">
            <Icon name="shield" size={34} />
          </span>
          <span className="blocked-card__slash" />
        </div>

        <Badge tone="warning">
          <Icon name="lock" size={11} />
          Blocked by SafeguardOS
        </Badge>

        <h1 className="blocked-card__title" id="blocked-title">
          {headline(info.reason)}
        </h1>
        <p className="blocked-card__text">{explanation(info.reason, childName)}</p>

        <div className="blocked-card__host">
          <span className="blocked-card__host-label">Destination</span>
          <span className="blocked-card__host-main">
            <span className="blocked-card__host-name" title={info.hostname}>
              {host}
            </span>
            <Badge tone={info.canRequest ? "info" : "neutral"}>{reasonLabel(info.reason)}</Badge>
          </span>
        </div>

        {requestStatus === "pending" && (
          <div className="blocked-card__status blocked-card__status--pending">
            <Icon name="clock" size={16} />
            <div>
              <strong>Your request is waiting for a parent.</strong>
              <span>A parent can approve it in Parent Mode. It won't open on its own.</span>
            </div>
          </div>
        )}

        {requestStatus === "approved" && (
          <div className="blocked-card__status blocked-card__status--approved">
            <Icon name="check" size={16} />
            <div>
              <strong>A parent has approved this website.</strong>
              <span>Go back to your approved websites and open it again.</span>
            </div>
          </div>
        )}

        {requestStatus === "denied" && (
          <div className="blocked-card__status blocked-card__status--denied">
            <Icon name="info" size={16} />
            <div>
              <strong>A parent reviewed this request.</strong>
              <span>It wasn't approved this time. You can ask again later.</span>
            </div>
          </div>
        )}

        <div className="blocked-card__actions">
          {showRequest && (
            <Button
              variant="primary"
              size="lg"
              icon="send"
              onClick={onRequest}
              disabled={!canAsk}
              title={!canAsk ? "A request is already being reviewed" : "Ask a parent to approve this website"}
            >
              {requestStatus === "pending"
                ? "Request pending"
                : requestStatus === "approved"
                  ? "Already approved"
                  : "Request access"}
            </Button>
          )}
          <Button variant="secondary" size="lg" icon="home" onClick={onHome}>
            Approved websites
          </Button>
        </div>

        <p className="blocked-card__footnote">
          <Icon name="lock" size={12} />
          {info.reason === "unavailable"
            ? "SafeguardOS fails closed: if it can't check, it blocks."
            : "Requests are reviewed locally by a parent. Nothing is sent to the internet."}
        </p>
      </section>
    </div>
  );
}
