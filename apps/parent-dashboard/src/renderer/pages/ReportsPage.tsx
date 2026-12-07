import React, { useState } from "react";
import {
  Alert,
  Badge,
  BarChart,
  Button,
  Card,
  EmptyState,
  Icon,
  LineChart,
  PageHeader,
  Progress,
  Segmented,
  Stat,
} from "@shared/ui";
import { formatDuration } from "@shared/format";
import { api } from "../api";
import { useApi } from "../hooks";
import { HostCell } from "../components/HostCell";
import { ErrorPanel, LoadingPanel } from "../components/PageState";
import { buildReportSeries, hasReportData, topApps, topHosts } from "../helpers/reports";

type Range = "7" | "30";

export function ReportsPage({ refreshKey }: { refreshKey: number }) {
  const [range, setRange] = useState<Range>("7");
  const days = Number(range);
  const report = useApi(() => api.request("admin.reports.get", { days }), [days, refreshKey]);

  const data = report.data;
  const series = buildReportSeries(data);
  const hosts = topHosts(data, 6);
  const apps = topApps(data, 6);
  const maxLaunches = Math.max(1, ...apps.map((app) => app.launches));

  return (
    <div className="sg-stack" style={{ gap: 20 }}>
      <PageHeader
        eyebrow="Local reports"
        title="Usage reports"
        description="Real usage recorded by this computer: session time, website decisions and application launches. Nothing here is sampled, estimated or uploaded."
        actions={
          <>
            <Segmented
              label="Report range"
              value={range}
              onChange={(next) => setRange(next)}
              options={[
                { value: "7", label: "Last 7 days" },
                { value: "30", label: "Last 30 days" },
              ]}
            />
            <Button variant="secondary" icon="refresh" onClick={report.reload}>
              Refresh
            </Button>
          </>
        }
      />

      {report.error && <ErrorPanel error={report.error} onRetry={report.reload} />}
      {report.loading && !data && <LoadingPanel label="Building the local report…" />}

      {data && (
        <>
          {!hasReportData(data) ? (
            <Card>
              <EmptyState
                icon="chart"
                title="No activity in this period"
                description="Once the child uses the computer, daily use, approved visits, blocked attempts and application launches will appear here."
              />
            </Card>
          ) : (
            <>
              <div className="pd-grid pd-grid--stats">
                <Stat label="Computer use" value={formatDuration(data.totals.usageSeconds)} icon="clock" note={`Across ${days} days`} />
                <Stat label="Approved visits" value={data.totals.allowed} icon="globe" note="Website events allowed" />
                <Stat label="Blocked attempts" value={data.totals.blocked} icon="shield" note="Destinations denied" />
                <Stat label="App launches" value={data.totals.launches} icon="grid" note="Mediated by the policy service" />
              </div>

              <div className="pd-grid pd-grid--reports">
                <Card title="Daily computer use" subtitle="Active child sessions, measured by the operating system">
                  <LineChart
                    data={series.usage}
                    formatValue={(value) => formatDuration(value)}
                    emptyLabel="No usage recorded"
                  />
                </Card>
                <Card title="Website decisions" subtitle="Allowed and blocked destinations per day">
                  <div className="sg-stack" style={{ gap: 16 }}>
                    <div>
                      <div className="pd-chart-label">
                        <span>Blocked attempts</span>
                        <Badge tone="warning">{data.totals.blocked} total</Badge>
                      </div>
                      <BarChart data={series.blocked} height={110} formatValue={(value) => `${value}`} />
                    </div>
                    <div>
                      <div className="pd-chart-label">
                        <span>Approved visits</span>
                        <Badge tone="success">{data.totals.allowed} total</Badge>
                      </div>
                      <BarChart data={series.allowed} height={110} formatValue={(value) => `${value}`} />
                    </div>
                  </div>
                </Card>
              </div>

              <div className="pd-grid pd-grid--reports">
                <Card title="Most visited hostnames" subtitle="Grouped by hostname only" flush>
                  {hosts.length === 0 ? (
                    <EmptyState icon="globe" title="No website activity" description="No hostname events were recorded in this period." />
                  ) : (
                    <div className="sg-table-wrap">
                      <table className="sg-table">
                        <thead>
                          <tr>
                            <th>Website</th>
                            <th>Allowed</th>
                            <th>Blocked</th>
                          </tr>
                        </thead>
                        <tbody>
                          {hosts.map((host) => (
                            <tr key={host.hostname}>
                              <td>
                                <HostCell hostname={host.hostname} displayHost={host.displayHost} />
                              </td>
                              <td>
                                <Badge tone={host.allowed > 0 ? "success" : "neutral"}>{host.allowed}</Badge>
                              </td>
                              <td>
                                <Badge tone={host.blocked > 0 ? "warning" : "neutral"}>{host.blocked}</Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>

                <Card title="Application launches" subtitle="Approved launches started by the child">
                  {apps.length === 0 ? (
                    <EmptyState icon="grid" title="No application launches" description="Launch an approved application to see it counted." />
                  ) : (
                    <div className="pd-appusage">
                      {apps.map((app) => (
                        <div className="pd-appusage__row" key={app.appId}>
                          <div className="pd-appusage__head">
                            <span>{app.name}</span>
                            <strong>{app.launches}</strong>
                          </div>
                          <Progress value={app.launches} max={maxLaunches} label={`${app.name} launches`} />
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>

              <Alert tone="info" title="What is not recorded">
                <span className="sg-row" style={{ gap: 8 }}>
                  <Icon name="lock" size={15} />
                  SafeguardOS does not record page contents, search terms, query strings, keystrokes, screenshots, camera
                  or microphone data. It counts what the local policy engine decided.
                </span>
              </Alert>
            </>
          )}
        </>
      )}
    </div>
  );
}
