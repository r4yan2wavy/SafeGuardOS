import React, { useEffect, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Segmented,
} from "@shared/ui";
import { formatDateTime } from "@shared/format";
import { api } from "../api";
import { useApi } from "../hooks";
import { HostCell } from "../components/HostCell";
import { ErrorPanel, LoadingPanel, NoChildProfile } from "../components/PageState";
import { reasonLabel, reasonTone, sourceLabel } from "../helpers/labels";

type Filter = "all" | "allowed" | "blocked";
const PAGE_SIZE = 25;

export function ActivityPage({
  childId,
  refreshKey,
}: {
  childId: number | null;
  refreshKey: number;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    setOffset(0);
  }, [filter, childId]);

  const activity = useApi(
    () =>
      childId === null
        ? Promise.resolve({ events: [], total: 0 })
        : api.request("admin.activity.websites", {
            childId,
            result: filter === "all" ? null : filter,
            limit: PAGE_SIZE,
            offset,
          }),
    [childId, filter, offset, refreshKey],
  );

  if (childId === null) {
    return (
      <div className="sg-stack" style={{ gap: 20 }}>
        <PageHeader title="Website activity" description="A transparent, local record of website decisions." />
        <Card>
          <NoChildProfile />
        </Card>
      </div>
    );
  }

  const total = activity.data?.total ?? 0;
  const events = activity.data?.events ?? [];
  const showingFrom = total === 0 ? 0 : offset + 1;
  const showingTo = Math.min(offset + PAGE_SIZE, total);

  return (
    <div className="sg-stack" style={{ gap: 20 }}>
      <PageHeader
        eyebrow="Local record"
        title="Website activity"
        description="Allowed and blocked destinations for this child profile. SafeguardOS stores the hostname, result and source — not page contents, searches or query strings."
        actions={
          <Button variant="secondary" icon="refresh" onClick={activity.reload}>
            Refresh
          </Button>
        }
      />

      <Alert tone="info" title="Proportionate by design">
        This log exists so you can understand and adjust the allowlist. It does not record passwords, keystrokes,
        screenshots or private messages, and it never leaves this computer.
      </Alert>

      <Card flush>
        <div className="pd-toolbar">
          <Segmented
            label="Filter website activity"
            value={filter}
            onChange={(next) => setFilter(next)}
            options={[
              { value: "all", label: "All" },
              { value: "allowed", label: "Allowed" },
              { value: "blocked", label: "Blocked" },
            ]}
          />
          <span className="sg-small sg-muted">
            {total === 0 ? "No events" : `${showingFrom}–${showingTo} of ${total}`}
          </span>
        </div>

        {activity.error && <div className="pd-pad"><ErrorPanel error={activity.error} onRetry={activity.reload} /></div>}
        {activity.loading && !activity.data && <LoadingPanel label="Reading website events…" />}

        {activity.data && events.length === 0 && (
          <EmptyState
            icon="activity"
            title="No website activity yet"
            description={
              filter === "blocked"
                ? "No blocked website attempts have been recorded."
                : filter === "allowed"
                  ? "No approved websites have been opened yet."
                  : "Once the child browses, allowed and blocked hostnames will appear here."
            }
          />
        )}

        {events.length > 0 && (
          <>
            <div className="sg-table-wrap">
              <table className="sg-table">
                <thead>
                  <tr>
                    <th>Website</th>
                    <th>Result</th>
                    <th>Reason</th>
                    <th>Source</th>
                    <th>When</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((event) => (
                    <tr key={event.id}>
                      <td>
                        <HostCell
                          hostname={event.hostname ?? "unknown"}
                          displayHost={event.displayHost ?? event.hostname ?? "Unknown host"}
                        />
                      </td>
                      <td>
                        <Badge tone={event.result === "allowed" ? "success" : "warning"}>
                          {event.result === "allowed" ? "Allowed" : "Blocked"}
                        </Badge>
                      </td>
                      <td>
                        <Badge tone={reasonTone(event.reason)}>{reasonLabel(event.reason)}</Badge>
                      </td>
                      <td className="sg-small">{sourceLabel(event.source)}</td>
                      <td className="sg-small sg-muted">{formatDateTime(event.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pd-pagination">
              <Button
                size="sm"
                variant="secondary"
                icon="chevron-left"
                disabled={offset === 0}
                onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))}
              >
                Newer
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={showingTo >= total}
                onClick={() => setOffset((value) => value + PAGE_SIZE)}
              >
                Older
                <span aria-hidden="true" style={{ marginLeft: 4 }}>
                  ›
                </span>
              </Button>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
