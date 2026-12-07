import React from "react";
import type { ChildSummary, Health } from "@shared/types";
import { Badge, Button, Icon, LogoMark, Wordmark } from "@shared/ui";
import type { DashboardUser } from "../../ipc-types";
import { healthLabel, healthTone } from "../helpers/labels";
import { PAGES, PAGE_BY_ID, type PageId } from "../navigation";
import { ThemeToggle, type Theme } from "./ThemeToggle";

export function Shell({
  user,
  page,
  onNavigate,
  profiles,
  selectedChildId,
  onSelectChild,
  health,
  healthUnavailable,
  theme,
  onToggleTheme,
  onLogout,
  pageContent,
}: {
  user: DashboardUser;
  page: PageId;
  onNavigate: (page: PageId) => void;
  profiles: ChildSummary[];
  selectedChildId: number | null;
  onSelectChild: (id: number) => void;
  health: Health | null;
  healthUnavailable: boolean;
  theme: Theme;
  onToggleTheme: () => void;
  onLogout: () => void;
  pageContent: React.ReactNode;
}) {
  const meta = PAGE_BY_ID.get(page)!;
  const selected = profiles.find((child) => child.id === selectedChildId) ?? profiles[0] ?? null;
  const healthState = healthLabel(health, healthUnavailable);
  const healthToneValue = healthTone(health, healthUnavailable);
  const today = new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date());

  return (
    <div className="pd-shell">
      <a className="sg-sr-only pd-skip" href="#pd-main">
        Skip to page content
      </a>

      <aside className="pd-sidebar">
        <button type="button" className="pd-sidebar__brand" onClick={() => onNavigate("overview")} aria-label="SafeguardOS overview">
          <LogoMark size={34} />
          <span className="pd-sidebar__brand-text">
            <Wordmark size={19} tone="light" />
            <span>Parent Mode</span>
          </span>
        </button>

        <div className="pd-childcard">
          <span className="pd-avatar" aria-hidden="true">
            {(selected?.displayName ?? "?").slice(0, 1).toUpperCase()}
          </span>
          <div className="pd-childcard__text">
            <span className="pd-childcard__eyebrow">Child profile</span>
            <span className="pd-childcard__name">{selected?.displayName ?? "No child profile"}</span>
            <span className="pd-childcard__meta">{selected ? `@${selected.username}` : "Complete set-up"}</span>
          </div>
          {profiles.length > 1 && (
            <label className="pd-childcard__select">
              <span className="sg-sr-only">Choose child profile</span>
              <select
                value={selected?.id ?? ""}
                onChange={(event) => onSelectChild(Number(event.target.value))}
                aria-label="Choose child profile"
              >
                {profiles.map((child) => (
                  <option key={child.id} value={child.id}>
                    {child.displayName}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <nav className="pd-nav" aria-label="Parent dashboard sections">
          {PAGES.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`pd-nav__item ${page === item.id ? "is-active" : ""}`}
              aria-current={page === item.id ? "page" : undefined}
              onClick={() => onNavigate(item.id)}
            >
              <Icon name={item.icon} size={18} />
              <span>{item.navLabel}</span>
            </button>
          ))}
        </nav>

        <div className="pd-sidebar__foot">
          <div className="pd-userchip">
            <span className="pd-avatar pd-avatar--parent" aria-hidden="true">
              {user.displayName.slice(0, 1).toUpperCase()}
            </span>
            <span>
              <span className="pd-userchip__name">{user.displayName}</span>
              <span className="pd-userchip__role">Parent · @{user.username}</span>
            </span>
          </div>
          <div className="pd-sidebar__actions">
            <ThemeToggle theme={theme} onToggle={onToggleTheme} />
            <Button variant="ghost" size="sm" icon="logout" className="pd-signout" onClick={onLogout}>
              Sign out
            </Button>
          </div>
        </div>
      </aside>

      <div className="pd-frame">
        <header className="pd-topbar">
          <div className="pd-topbar__title">
            <span className="pd-topbar__crumb">Parent Mode</span>
            <span className="pd-topbar__page">{meta.topbarTitle}</span>
            <span className="pd-topbar__date">{today}</span>
          </div>
          <div className="pd-topbar__actions">
            <Badge tone={healthToneValue} className="pd-health">
              <span className="sg-dot" aria-hidden="true" />
              {healthState}
            </Badge>
            <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          </div>
        </header>
        <main className="pd-main" id="pd-main" tabIndex={-1}>
          {pageContent}
        </main>
      </div>
    </div>
  );
}
