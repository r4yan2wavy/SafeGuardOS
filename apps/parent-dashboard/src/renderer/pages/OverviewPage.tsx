import React, { useState } from "react";
import type { AccessRequest, ActivityEvent, Health, LockState } from "@shared/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  Progress,
  Stat,
} from "@shared/ui";
import { formatDateTime, formatDuration, formatMinutes, relativeTime } from "@shared/format";
import { api, friendlyError } from "../api";
import { useApi } from "../hooks";
import type { PageId } from "../navigation";
import { useToast } from "../components/Toast";
import { HostCell } from "../components/HostCell";
import { ApproveRequestDialog } from "../components/ApproveRequestDialog";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ErrorPanel, LoadingPanel } from "../components/PageState";
import { describeSchedule } from "../helpers/schedule";
import { reasonLabel, reasonTone } from "../helpers/labels";

function healthIssues(health: Health): string[] {
  const issues: string[] = [];
  if (health.policyService !== "ok") issues.push("Policy service");
  if (health.database !== "ok") issues.push("Policy database");
  if (health.firewall !== "ok") issues.push("Network firewall");
  if (health.broker !== "ok") issues.push("Network broker");
  return issues;
}

function LockActions({
  lock,
  busy,
  onSetLocked,
}: {
  lock: LockState;
  busy: boolean;
  onSetLocked: (locked: boolean) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      {lock.locked ? (
        <Button variant="secondary" icon="unlock" loading={busy} onClick={() => onSetLocked(false)}>
          Unlock Child Mode
        </Button>
      ) : (
        <Button variant="primary" icon="lock" onClick={() => setConfirming(true)}>
          Lock Child Mode
        </Button>
      )}
      <ConfirmDialog
        open={confirming}
        title="Lock Child Mode now?"
        description="The child's desktop session ends immediately and the child cannot sign back in until you unlock it."
        confirmLabel="Lock computer"
        busy={busy}
        onClose={() => setConfirming(false)}
        onConfirm={async () => {
          setConfirming(false);
          onSetLocked(true);
        }}
      />
    </>
  );
}

function EventRow({ event }: { event: ActivityEvent }) {
  return (
    <div className="pd-listrow">
      <HostCell hostname={event.hostname ?? "unknown"} displayHost={event.displayHost ?? event.hostname ?? "Unknown host"} />
      <div className="pd-listrow__meta">
        <Badge tone={event.result === "allowed" ? "success" : reasonTone(event.reason)}>
          {event.result === "allowed" ? "Allowed" : reasonLabel(event.reason)}
        </Badge>
        <span>{relativeTime(event.createdAt)}</span>
      </div>
    </div>
  );
}

export function OverviewPage({
  onNavigate,
  refreshKey,
  onDataChanged,
}: {
  onNavigate: (page: PageId) => void;
  refreshKey: number;
  onDataChanged: () => void;
}) {
  const overview = useApi(() => api.request("admin.overview"), [refreshKey]);
  const pending = useApi(() => api.request("admin.requests.list", { status: "pending" }), [refreshKey]);
  const { showToast } = useToast();
  const [lockBusy, setLockBusy] = useState(false);
  const [requestToApprove, setRequestToApprove] = useState<AccessRequest | null>(null);
  const [requestToReject, setRequestToReject] = useState<AccessRequest | null>(null);
  const [rejectBusy, setRejectBusy] = useState(false);

  const data = overview.data;

  async function setLocked(locked: boolean) {
    if (!data?.child) return;
    setLockBusy(true);
    try {
      await api.request("admin.lock.set", {
        childId: data.child.id,
        locked,
        reason: locked ? "Locked by a parent" : null,
      });
      showToast(locked ? "Child Mode locked." : "Child Mode unlocked.", "success");
      overview.reload();
      onDataChanged();
    } catch (error) {
      showToast(friendlyError(error), "error");
    } finally {
      setLockBusy(false);
    }
  }

  async function rejectRequest() {
    if (!requestToReject) return;
    setRejectBusy(true);
    try {
      await api.request("admin.requests.decide", { id: requestToReject.id, approve: false });
      showToast(`Request for ${requestToReject.displayHost} rejected.`, "info");
      setRequestToReject(null);
      overview.reload();
      pending.reload();
    } catch (error) {
      showToast(friendlyError(error), "error");
    } finally {
      setRejectBusy(false);
    }
  }

  if (overview.loading && !data) return <LoadingPanel label="Reading today's policy and activity…" />;
  if (overview.error) return <ErrorPanel error={overview.error} onRetry={overview.reload} />;
  if (!data) return <LoadingPanel />;

  const issues = healthIssues(data.health);
  const limitSeconds = data.today.limitMinutes === null ? null : data.today.limitMinutes * 60;
  const usageValue = data.today.usageSeconds;
  const pendingRequests = pending.data ?? [];

  return (
    <div className="sg-stack" style={{ gap: 22 }}>
      <PageHeader
        eyebrow="Today"
        title="Computer overview"
        description="Here is what SafeguardOS is enforcing right now. All information is read from the local policy service."
        actions={
          <Button variant="secondary" icon="refresh" onClick={() => {
            overview.reload();
            pending.reload();
          }}>
            Refresh
          </Button>
        }
      />

      {issues.length > 0 && (
        <Alert tone="warning" title="Some protection layers need attention">
          {issues.join(", ")} {issues.length === 1 ? "is" : "are"} not reporting normally. Website access stays blocked
          when the policy service is unavailable. Review details in Security and recovery.
        </Alert>
      )}

      {!data.child ? (
        <Card>
          <EmptyState
            icon="users"
            title="No child profile found"
            description="Set-up has not created a restricted child account yet. Parent Mode can still review security settings."
          />
        </Card>
      ) : (
        <>
          <div className="pd-grid pd-grid--stats">
            <Stat label="Approved websites" value={data.counts.websites} icon="globe" note="Every other destination is denied" />
            <Stat label="Approved applications" value={data.counts.apps} icon="grid" note="Launch is mediated by the policy service" />
            <Stat label="Pending requests" value={data.counts.pendingRequests} icon="send" note="Nothing approved automatically" />
            <Stat
              label="Computer status"
              value={data.lock.locked ? "Locked" : "Unlocked"}
              icon={data.lock.locked ? "lock" : "unlock"}
              note={data.lock.reason || (data.lock.locked ? "Child Mode is paused" : "Child Mode is available")}
            />
          </div>

          <div className="pd-grid pd-grid--main">
            <div className="sg-stack" style={{ gap: 18 }}>
              <Card
                title={data.child.displayName}
                subtitle={`Child profile · @${data.child.username}`}
                actions={<Badge tone={data.lock.locked ? "warning" : "success"}>{data.lock.locked ? "Locked" : "Active"}</Badge>}
              >
                <div className="pd-childsummary">
                  <span className="pd-avatar pd-avatar--lg" aria-hidden="true">
                    {data.child.displayName.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="sg-grow">
                    <div className="pd-childsummary__label">Computer use today</div>
                    <div className="pd-childsummary__usage">
                      {formatDuration(usageValue)}
                      <span className="sg-muted"> {limitSeconds === null ? "· no daily limit" : `of ${formatMinutes(data.today.limitMinutes)}`}</span>
                    </div>
                    {limitSeconds !== null && (
                      <div className="pd-childsummary__progress">
                        <Progress
                          value={usageValue}
                          max={limitSeconds}
                          label="Today's computer use against the daily limit"
                        />
                        <span className="sg-small sg-muted">
                          {data.today.remainingMinutes === null
                            ? "Limit reached"
                            : `${data.today.remainingMinutes} min remaining today`}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="pd-childsummary__actions">
                    <LockActions lock={data.lock} busy={lockBusy} onSetLocked={(locked) => void setLocked(locked)} />
                  </div>
                </div>
                <div className="pd-inline-stats">
                  <div>
                    <span className="sg-muted sg-small">Website rules</span>
                    <strong>{data.counts.websites}</strong>
                  </div>
                  <div>
                    <span className="sg-muted sg-small">App approvals</span>
                    <strong>{data.counts.apps}</strong>
                  </div>
                  <div>
                    <span className="sg-muted sg-small">Waiting for you</span>
                    <strong>{data.counts.pendingRequests}</strong>
                  </div>
                  <div>
                    <span className="sg-muted sg-small">Lock state updated</span>
                    <strong>{data.lock.updatedAt ? relativeTime(data.lock.updatedAt) : "Never"}</strong>
                  </div>
                </div>
              </Card>

              <Card
                title="Recent blocked attempts"
                subtitle="Hostnames only — SafeguardOS never records page contents"
                actions={
                  <Button size="sm" variant="ghost" onClick={() => onNavigate("activity")}>
                    All activity
                  </Button>
                }
                flush={data.recentBlocked.length === 0}
              >
                {data.recentBlocked.length === 0 ? (
                  <EmptyState
                    icon="shield"
                    title="Nothing blocked recently"
                    description="When a website is denied, the hostname will appear here for review."
                  />
                ) : (
                  <div className="pd-list">
                    {data.recentBlocked.slice(0, 6).map((event) => (
                      <EventRow key={event.id} event={event} />
                    ))}
                  </div>
                )}
              </Card>
            </div>

            <div className="sg-stack" style={{ gap: 18 }}>
              <Card
                title="Schedule"
                subtitle={data.schedule ? describeSchedule(data.schedule) : "No schedule configured"}
                actions={
                  <Button size="sm" variant="ghost" onClick={() => onNavigate("schedule")}>
                    Edit
                  </Button>
                }
              >
                {data.schedule ? (
                  <div className="pd-facts">
                    <div>
                      <span className="sg-muted sg-small">Time zone</span>
                      <strong>{data.schedule.timezone}</strong>
                    </div>
                    <div>
                      <span className="sg-muted sg-small">Daily limit</span>
                      <strong>{formatMinutes(data.schedule.dailyLimitMinutes)}</strong>
                    </div>
                    <div>
                      <span className="sg-muted sg-small">Schedule</span>
                      <Badge tone={data.schedule.enabled ? "success" : "neutral"}>
                        {data.schedule.enabled ? "Enforced" : "Off"}
                      </Badge>
                    </div>
                  </div>
                ) : (
                  <p className="sg-small sg-muted">The child can use the computer at any time. Add a schedule to set allowed windows.</p>
                )}
                <div className="pd-schedule-note">
                  <Icon name="info" size={15} />
                  <span>Windows and limits are enforced by the operating system, including outside the browser.</span>
                </div>
              </Card>

              <Card
                title="Access requests"
                subtitle={pendingRequests.length > 0 ? `${pendingRequests.length} waiting for review` : "No requests waiting"}
                actions={
                  <Button size="sm" variant="ghost" onClick={() => onNavigate("requests")}>
                    View all
                  </Button>
                }
                flush
              >
                {pending.error ? (
                  <div className="pd-pad">
                    <ErrorPanel error={pending.error} onRetry={pending.reload} />
                  </div>
                ) : pending.data === null && pending.loading ? (
                  <LoadingPanel label="Checking requests…" />
                ) : pendingRequests.length === 0 ? (
                  <EmptyState
                    icon="check"
                    title="All caught up"
                    description="When your child asks to visit an unapproved website, it will appear here."
                  />
                ) : (
                  <div className="pd-list">
                    {pendingRequests.slice(0, 4).map((request) => (
                      <div key={request.id} className="pd-listrow pd-listrow--stack">
                        <HostCell hostname={request.hostname} displayHost={request.displayHost} secondary={request.note ? `“${request.note}”` : undefined} />
                        <div className="pd-listrow__meta">
                          <span>{relativeTime(request.requestedAt)}</span>
                        </div>
                        <div className="pd-listrow__actions">
                          <Button size="sm" variant="secondary" onClick={() => setRequestToApprove(request)}>
                            Approve
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setRequestToReject(request)}>
                            Reject
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          </div>

          <Card
            title="Recent activity"
            subtitle="Allowed and blocked website destinations on this computer"
            actions={
              <Button size="sm" variant="ghost" onClick={() => onNavigate("activity")}>
                Full activity log
              </Button>
            }
            flush
          >
            {data.recentEvents.length === 0 ? (
              <EmptyState
                icon="activity"
                title="No website activity yet"
                description="Once the child browses, allowed and blocked hostnames appear here."
              />
            ) : (
              <div className="sg-table-wrap">
                <table className="sg-table">
                  <thead>
                    <tr>
                      <th>Website</th>
                      <th>Result</th>
                      <th>Reason</th>
                      <th>When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentEvents.slice(0, 8).map((event) => (
                      <tr key={event.id}>
                        <td>
                          <HostCell hostname={event.hostname ?? "unknown"} displayHost={event.displayHost ?? event.hostname ?? "Unknown host"} />
                        </td>
                        <td>
                          <Badge tone={event.result === "allowed" ? "success" : "warning"}>
                            {event.result === "allowed" ? "Allowed" : "Blocked"}
                          </Badge>
                        </td>
                        <td className="sg-small">{reasonLabel(event.reason)}</td>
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
        </>
      )}

      <ApproveRequestDialog
        request={requestToApprove}
        open={requestToApprove !== null}
        onClose={() => setRequestToApprove(null)}
        onDecided={() => {
          overview.reload();
          pending.reload();
          onDataChanged();
        }}
      />

      <ConfirmDialog
        open={requestToReject !== null}
        title="Reject this request?"
        description="No website rule will be created. Your child will see that the request was not approved."
        confirmLabel="Reject request"
        tone="danger"
        busy={rejectBusy}
        onClose={() => setRequestToReject(null)}
        onConfirm={rejectRequest}
      >
        {requestToReject && (
          <HostCell hostname={requestToReject.hostname} displayHost={requestToReject.displayHost} />
        )}
      </ConfirmDialog>
    </div>
  );
}
