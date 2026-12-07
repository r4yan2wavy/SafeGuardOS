import React, { useEffect, useState } from "react";
import type { Health } from "@shared/types";
import { Alert, Button, Loading, PageHeader } from "@shared/ui";
import { api, friendlyError } from "./api";
import { useApi } from "./hooks";
import { Shell } from "./components/Shell";
import type { Theme } from "./components/ThemeToggle";
import type { DashboardUser } from "../ipc-types";
import { PAGE_BY_ID, type PageId } from "./navigation";
import { OverviewPage } from "./pages/OverviewPage";
import { WebsitesPage } from "./pages/WebsitesPage";
import { ActivityPage } from "./pages/ActivityPage";
import { ApplicationsPage } from "./pages/ApplicationsPage";
import { SchedulePage } from "./pages/SchedulePage";
import { ReportsPage } from "./pages/ReportsPage";
import { RequestsPage } from "./pages/RequestsPage";
import { SecurityPage } from "./pages/SecurityPage";

export function Dashboard({
  user,
  theme,
  onToggleTheme,
  onSignedOut,
}: {
  user: DashboardUser;
  theme: Theme;
  onToggleTheme: () => void;
  onSignedOut: () => void;
}) {
  const [page, setPage] = useState<PageId>("overview");
  const [selectedChildId, setSelectedChildId] = useState<number | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [health, setHealth] = useState<Health | null>(null);
  const [healthUnavailable, setHealthUnavailable] = useState(false);

  const children = useApi(() => api.request("admin.children.list"), [refreshKey]);
  const selectedChild = children.data?.find((child) => child.id === selectedChildId) ?? children.data?.[0] ?? null;

  useEffect(() => {
    if (!children.data || children.data.length === 0) {
      setSelectedChildId(null);
      return;
    }
    if (selectedChildId === null || !children.data.some((child) => child.id === selectedChildId)) {
      setSelectedChildId(children.data[0]?.id ?? null);
    }
  }, [children.data, selectedChildId]);

  useEffect(() => {
    let active = true;
    async function loadHealth() {
      try {
        const result = await api.request("admin.health");
        if (active) {
          setHealth(result);
          setHealthUnavailable(false);
        }
      } catch {
        if (active) setHealthUnavailable(true);
      }
    }
    void loadHealth();
    const timer = setInterval(() => void loadHealth(), 30_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [refreshKey]);

  function navigate(next: PageId) {
    setPage(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function onDataChanged() {
    setRefreshKey((value) => value + 1);
  }

  async function signOut() {
    try {
      await api.logout();
    } finally {
      onSignedOut();
    }
  }

  const meta = PAGE_BY_ID.get(page)!;

  let pageContent: React.ReactNode;
  if (children.loading && !children.data) {
    pageContent = (
      <div className="sg-stack">
        <PageHeader title={meta.title} description={meta.description} />
        <Loading label="Loading child profiles…" />
      </div>
    );
  } else if (children.error) {
    pageContent = (
      <div className="sg-stack">
        <PageHeader title={meta.title} description={meta.description} />
        <Alert
          tone="danger"
          title="The policy service is unavailable"
          action={
            <Button size="sm" variant="secondary" icon="refresh" onClick={children.reload}>
              Retry
            </Button>
          }
        >
          {friendlyError(children.error)} Child Mode fails closed while the service is unavailable.
        </Alert>
      </div>
    );
  } else {
    switch (page) {
      case "overview":
        pageContent = <OverviewPage onNavigate={navigate} refreshKey={refreshKey} onDataChanged={onDataChanged} />;
        break;
      case "websites":
        pageContent = (
          <WebsitesPage
            childId={selectedChild?.id ?? null}
            onNavigate={navigate}
            refreshKey={refreshKey}
            onDataChanged={onDataChanged}
          />
        );
        break;
      case "activity":
        pageContent = <ActivityPage childId={selectedChild?.id ?? null} refreshKey={refreshKey} />;
        break;
      case "applications":
        pageContent = (
          <ApplicationsPage childId={selectedChild?.id ?? null} refreshKey={refreshKey} onDataChanged={onDataChanged} />
        );
        break;
      case "schedule":
        pageContent = (
          <SchedulePage childId={selectedChild?.id ?? null} refreshKey={refreshKey} onDataChanged={onDataChanged} />
        );
        break;
      case "reports":
        pageContent = <ReportsPage refreshKey={refreshKey} />;
        break;
      case "requests":
        pageContent = <RequestsPage refreshKey={refreshKey} onDataChanged={onDataChanged} />;
        break;
      case "security":
        pageContent = (
          <SecurityPage
            user={user}
            childId={selectedChild?.id ?? null}
            refreshKey={refreshKey}
            onDataChanged={onDataChanged}
          />
        );
        break;
      default:
        pageContent = null;
    }
  }

  return (
    <Shell
      user={user}
      page={page}
      onNavigate={navigate}
      profiles={children.data ?? []}
      selectedChildId={selectedChildId}
      onSelectChild={setSelectedChildId}
      health={health}
      healthUnavailable={healthUnavailable}
      theme={theme}
      onToggleTheme={onToggleTheme}
      onLogout={() => void signOut()}
      pageContent={pageContent}
    />
  );
}
