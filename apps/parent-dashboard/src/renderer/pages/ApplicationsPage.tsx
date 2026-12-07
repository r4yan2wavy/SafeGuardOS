import React, { useMemo, useState } from "react";
import type { AppInfo } from "@shared/types";
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Toggle } from "@shared/ui";
import { api, friendlyError } from "../api";
import { useApi } from "../hooks";
import { ErrorPanel, LoadingPanel, NoChildProfile } from "../components/PageState";
import { useToast } from "../components/Toast";
import { appCategoryTone } from "../helpers/labels";

function AppRow({
  app,
  busy,
  onToggle,
}: {
  app: AppInfo;
  busy: boolean;
  onToggle: (approved: boolean) => void;
}) {
  return (
    <div className="pd-approw">
      <span className="pd-approw__icon" aria-hidden="true">
        {app.name.slice(0, 1).toUpperCase()}
      </span>
      <div className="pd-approw__text">
        <div className="pd-approw__title">
          <strong>{app.name}</strong>
          {app.category && <Badge tone={appCategoryTone(app.category)}>{app.category}</Badge>}
        </div>
        <p className="sg-small sg-muted">{app.description || "No description provided."}</p>
      </div>
      <div className="pd-approw__toggle">
        <Toggle
          checked={app.approved}
          onChange={onToggle}
          disabled={busy}
          label={<span className="sg-sr-only">{app.approved ? `Block ${app.name}` : `Approve ${app.name}`}</span>}
          id={`app-toggle-${app.id}`}
        />
        <span className={`pd-approw__state ${app.approved ? "is-on" : ""}`}>
          {app.approved ? "Approved" : "Blocked"}
        </span>
      </div>
    </div>
  );
}

export function ApplicationsPage({
  childId,
  refreshKey,
  onDataChanged,
}: {
  childId: number | null;
  refreshKey: number;
  onDataChanged: () => void;
}) {
  const { showToast } = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const apps = useApi(
    () => (childId === null ? Promise.resolve<AppInfo[]>([]) : api.request("admin.apps.list", { childId })),
    [childId, refreshKey],
  );

  const grouped = useMemo(() => {
    const groups = new Map<string, AppInfo[]>();
    for (const app of apps.data ?? []) {
      const key = app.category || "Other";
      const list = groups.get(key) ?? [];
      list.push(app);
      groups.set(key, list);
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [apps.data]);

  async function setApproval(app: AppInfo, approved: boolean) {
    if (childId === null) return;
    setBusyId(app.id);
    try {
      await api.request("admin.apps.setApproval", { childId, appId: app.id, approved });
      showToast(`${app.name} ${approved ? "approved" : "blocked"}.`, "success");
      apps.reload();
      onDataChanged();
    } catch (error) {
      showToast(friendlyError(error), "error");
    } finally {
      setBusyId(null);
    }
  }

  if (childId === null) {
    return (
      <div className="sg-stack" style={{ gap: 20 }}>
        <PageHeader title="Approved applications" description="Choose which installed applications can run." />
        <Card>
          <NoChildProfile />
        </Card>
      </div>
    );
  }

  const total = apps.data?.length ?? 0;
  const approvedCount = (apps.data ?? []).filter((app) => app.approved).length;

  return (
    <div className="sg-stack" style={{ gap: 20 }}>
      <PageHeader
        eyebrow="Application control"
        title="Approved applications"
        description="This list is built into SafeguardOS at build time. Approving an app makes it available in the child's launcher — the policy service also checks every launch."
        actions={
          <Button variant="secondary" icon="refresh" onClick={apps.reload}>
            Refresh
          </Button>
        }
      />

      <Alert tone="info" title="Hiding is not enforcement">
        The launcher only shows approved applications, but approval is also verified by the privileged policy service
        when an application starts. Removing an approval takes effect immediately.
      </Alert>

      {apps.error && <ErrorPanel error={apps.error} onRetry={apps.reload} />}
      {apps.loading && !apps.data && <LoadingPanel label="Reading the application catalogue…" />}

      {apps.data && total === 0 && (
        <Card>
          <EmptyState
            icon="grid"
            title="No applications in the catalogue"
            description="The SafeguardOS image did not provide an application catalogue. Rebuild the image with system/apps/catalog.json included."
          />
        </Card>
      )}

      {total > 0 && (
        <>
          <div className="pd-app-summary">
            <span>
              <strong>{approvedCount}</strong> of {total} applications approved
            </span>
            <Badge tone={approvedCount === total ? "warning" : "info"}>
              {approvedCount === total ? "All applications approved" : "Default deny"}
            </Badge>
          </div>
          <div className="sg-stack" style={{ gap: 16 }}>
            {grouped.map(([category, list]) => (
              <Card key={category} title={category} subtitle={`${list.length} ${list.length === 1 ? "application" : "applications"}`}>
                <div className="pd-applist">
                  {list.map((app) => (
                    <AppRow
                      key={app.id}
                      app={app}
                      busy={busyId === app.id}
                      onToggle={(approved) => void setApproval(app, approved)}
                    />
                  ))}
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
