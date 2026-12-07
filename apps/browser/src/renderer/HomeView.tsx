import { Alert, Badge, Button, EmptyState, Icon, Loading } from "@shared/ui";
import type { ChildStatus, WebsiteTile } from "@shared/types";
import { formatDuration, hostAccent, initialsFor, titleCase } from "@shared/format";
import type { HomeData } from "../common/types";

interface HomeViewProps {
  home: HomeData | null;
  status: ChildStatus | null;
  loading: boolean;
  error: string | null;
  scheduleBlocked: boolean;
  onRefresh: () => void;
  onOpenSite: (site: WebsiteTile) => void;
}

export function HomeView({ home, status, loading, error, scheduleBlocked, onRefresh, onOpenSite }: HomeViewProps) {
  const name = home?.child.displayName ?? status?.child.displayName ?? "there";
  const websites = home?.websites ?? [];
  const locked = status?.locked ?? false;
  const remaining = status?.remainingMinutes ?? null;

  return (
    <div className="home">
      <section className="home__hero">
        <div>
          <div className="home__eyebrow">
            <Icon name="shield" size={14} />
            SafeguardOS · A safer place to explore
          </div>
          <h1 className="home__title">Hello, {name}.</h1>
          <p className="home__subtitle">
            These websites have been chosen for you. Anything else stays blocked until a parent approves it.
          </p>
        </div>
        <div className="home__hero-badge">
          <BrandedShield />
          <div>
            <div className="home__hero-badge-title">Your approved space</div>
            <div className="home__hero-badge-text">
              {websites.length} {websites.length === 1 ? "website" : "websites"} approved
            </div>
          </div>
        </div>
      </section>

      {scheduleBlocked && (
        <Alert
          tone="warning"
          title={locked ? "This computer is locked by a parent." : "Computer time is finished for now."}
          action={
            status?.remainingMinutes !== null && status?.remainingMinutes !== undefined ? (
              <Badge tone="warning">{formatDuration(Math.max(0, status.remainingMinutes * 60))} left</Badge>
            ) : null
          }
        >
          Browsing stays blocked outside the times your parent has set. You can still look at the approved list below.
        </Alert>
      )}

      {error && (
        <Alert
          tone="danger"
          title="SafeguardOS couldn't load your approved websites."
          action={
            <Button size="sm" variant="secondary" icon="refresh" onClick={onRefresh}>
              Try again
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      <section className="home__section" aria-labelledby="approved-sites-title">
        <div className="home__section-head">
          <h2 id="approved-sites-title">Approved websites</h2>
          <div className="sg-row sg-small sg-muted">
            {remaining !== null && !scheduleBlocked && (
              <span className="home__time">
                <Icon name="clock" size={13} />
                {formatDuration(Math.max(0, remaining * 60))} left today
              </span>
            )}
            <Button variant="ghost" size="sm" icon="refresh" onClick={onRefresh} loading={loading}>
              Refresh
            </Button>
          </div>
        </div>

        {loading && !home ? (
          <Loading label="Loading your approved websites…" />
        ) : websites.length === 0 ? (
          <div className="home__empty-card">
            <EmptyState
              icon="globe"
              title="No websites have been approved yet"
              description="Ask a parent to open Parent Mode and add a website. When they approve one, it will appear here."
            />
          </div>
        ) : (
          <div className="site-grid">
            {websites.map((site) => {
              const accent = hostAccent(site.hostname);
              return (
                <button
                  type="button"
                  key={site.ruleId}
                  className="site-card"
                  onClick={() => onOpenSite(site)}
                  disabled={scheduleBlocked}
                  title={scheduleBlocked ? "Browsing is unavailable right now" : `Open ${site.displayHost}`}
                >
                  <span
                    className="site-card__icon"
                    style={{ background: `linear-gradient(135deg, ${accent.from}, ${accent.to})` }}
                    aria-hidden="true"
                  >
                    {initialsFor(site.hostname)}
                  </span>
                  <span className="site-card__body">
                    <span className="site-card__name">{site.label}</span>
                    <span className="site-card__host">{site.displayHost}</span>
                    <span className="site-card__meta">
                      {site.category ? <Badge tone="neutral">{titleCase(site.category)}</Badge> : <span className="sg-small sg-muted">Approved website</span>}
                    </span>
                  </span>
                  <span className="site-card__open" aria-hidden="true">
                    <Icon name="arrow-right" size={15} />
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      <footer className="home__footer">
        <span className="home__footer-icon" aria-hidden="true">
          <Icon name="lock" size={14} />
        </span>
        <span>
          SafeguardOS checks every page you open. Approving one website never approves the websites it links to.
        </span>
      </footer>
    </div>
  );
}

function BrandedShield() {
  return (
    <span className="home__shield" aria-hidden="true">
      <Icon name="shield" size={22} />
    </span>
  );
}
