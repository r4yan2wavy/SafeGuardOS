import React, { useState } from "react";
import type { AccessRequest } from "@shared/types";
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Segmented } from "@shared/ui";
import { formatDateTime, relativeTime } from "@shared/format";
import { api, friendlyError } from "../api";
import { useApi } from "../hooks";
import { ApproveRequestDialog } from "../components/ApproveRequestDialog";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { HostCell } from "../components/HostCell";
import { ErrorPanel, LoadingPanel } from "../components/PageState";
import { useToast } from "../components/Toast";
import { requestStatusTone } from "../helpers/labels";

type Filter = "pending" | "approved" | "denied" | "all";

export function RequestsPage({ refreshKey, onDataChanged }: { refreshKey: number; onDataChanged: () => void }) {
  const { showToast } = useToast();
  const [filter, setFilter] = useState<Filter>("pending");
  const [approveTarget, setApproveTarget] = useState<AccessRequest | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AccessRequest | null>(null);
  const [rejecting, setRejecting] = useState(false);

  const requests = useApi(
    () => api.request("admin.requests.list", { status: filter }),
    [filter, refreshKey],
  );

  async function reject() {
    if (!rejectTarget) return;
    setRejecting(true);
    try {
      await api.request("admin.requests.decide", { id: rejectTarget.id, approve: false });
      showToast(`Request for ${rejectTarget.displayHost} rejected.`, "info");
      setRejectTarget(null);
      requests.reload();
      onDataChanged();
    } catch (error) {
      showToast(friendlyError(error), "error");
    } finally {
      setRejecting(false);
    }
  }

  const list = requests.data ?? [];
  const pendingCount = filter === "pending" ? list.length : null;

  return (
    <div className="sg-stack" style={{ gap: 20 }}>
      <PageHeader
        eyebrow="Child initiated"
        title="Access requests"
        description="When a child reaches a website that isn't approved, they can ask once. Nothing is granted until you approve an explicit rule."
        actions={
          <Button variant="secondary" icon="refresh" onClick={requests.reload}>
            Refresh
          </Button>
        }
      />

      <Alert tone="info" title="Requests are not approvals">
        Approving creates a normal website rule for that child, recorded with your parent account as the approver.
        Rejecting leaves the destination blocked.
      </Alert>

      <Card flush>
        <div className="pd-toolbar">
          <Segmented
            label="Filter access requests"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "pending", label: "Pending" },
              { value: "approved", label: "Approved" },
              { value: "denied", label: "Denied" },
              { value: "all", label: "All" },
            ]}
          />
          {pendingCount !== null && (
            <Badge tone={pendingCount > 0 ? "warning" : "neutral"}>
              {pendingCount === 0 ? "Nothing waiting" : `${pendingCount} waiting`}
            </Badge>
          )}
        </div>

        {requests.error && (
          <div className="pd-pad">
            <ErrorPanel error={requests.error} onRetry={requests.reload} />
          </div>
        )}
        {requests.loading && !requests.data && <LoadingPanel label="Reading access requests…" />}

        {requests.data && list.length === 0 && (
          <EmptyState
            icon={filter === "pending" ? "check" : "send"}
            title={filter === "pending" ? "No pending requests" : "No requests here"}
            description={
              filter === "pending"
                ? "When your child asks to visit a blocked website, it appears here for review."
                : "Requests you approve or reject will remain in this list with their decision."
            }
          />
        )}

        {list.length > 0 && (
          <div className="pd-requestlist">
            {list.map((request) => (
              <article className="pd-request" key={request.id}>
                <div className="pd-request__main">
                  <HostCell
                    hostname={request.hostname}
                    displayHost={request.displayHost}
                    secondary={`@${request.childUsername}`}
                  />
                  {request.note && <blockquote className="pd-note">“{request.note}”</blockquote>}
                  <div className="pd-request__meta">
                    <span>Requested {formatDateTime(request.requestedAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{relativeTime(request.requestedAt)}</span>
                    {request.decidedAt && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {request.status === "approved" ? "Approved" : "Rejected"} {relativeTime(request.decidedAt)}
                          {request.decidedBy ? ` by ${request.decidedBy}` : ""}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div className="pd-request__side">
                  <Badge tone={requestStatusTone(request.status)}>{request.status}</Badge>
                  {request.status === "pending" && (
                    <div className="pd-request__actions">
                      <Button size="sm" variant="primary" onClick={() => setApproveTarget(request)}>
                        Approve
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setRejectTarget(request)}>
                        Reject
                      </Button>
                    </div>
                  )}
                  {request.resultingRuleId && <span className="sg-small sg-muted">Rule created</span>}
                </div>
              </article>
            ))}
          </div>
        )}
      </Card>

      <ApproveRequestDialog
        request={approveTarget}
        open={approveTarget !== null}
        onClose={() => setApproveTarget(null)}
        onDecided={() => {
          requests.reload();
          onDataChanged();
        }}
      />

      <ConfirmDialog
        open={rejectTarget !== null}
        title="Reject this request?"
        description="The website stays blocked and your child will see that the request was not approved. You can change your mind later by approving the site directly."
        confirmLabel="Reject request"
        tone="danger"
        busy={rejecting}
        onClose={() => setRejectTarget(null)}
        onConfirm={reject}
      >
        {rejectTarget && <HostCell hostname={rejectTarget.hostname} displayHost={rejectTarget.displayHost} />}
      </ConfirmDialog>
    </div>
  );
}
