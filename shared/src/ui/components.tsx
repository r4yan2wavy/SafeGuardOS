import React, { useEffect, useId, useRef } from "react";
import { Icon, type IconName } from "./icons";

/* ------------------------------------------------------------------ Button */

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "quiet-danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  icon?: IconName;
  block?: boolean;
}

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  icon,
  block = false,
  className = "",
  children,
  disabled,
  ...props
}: ButtonProps) {
  const classes = [
    "sg-btn",
    `sg-btn--${variant}`,
    size !== "md" ? `sg-btn--${size}` : "",
    block ? "sg-btn--block" : "",
    !children ? "sg-btn--icon" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button className={classes} disabled={disabled || loading} type={props.type ?? "button"} {...props}>
      {loading ? <span className="sg-spinner" aria-hidden="true" /> : icon ? <Icon name={icon} size={size === "sm" ? 15 : 17} /> : null}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------- Badge */

export type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info";

export function Badge({ tone = "neutral", children, className = "" }: { tone?: BadgeTone; children: React.ReactNode; className?: string }) {
  return <span className={`sg-badge ${tone !== "neutral" ? `sg-badge--${tone}` : ""} ${className}`.trim()}>{children}</span>;
}

/* -------------------------------------------------------------------- Card */

export function Card({
  title,
  subtitle,
  actions,
  children,
  flush = false,
  className = "",
  style,
}: {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  flush?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <section className={`sg-card ${className}`.trim()} style={style}>
      {(title || actions) && (
        <div className="sg-card__head">
          <div className="sg-grow">
            {title && <div className="sg-card__title">{title}</div>}
            {subtitle && <div className="sg-card__subtitle">{subtitle}</div>}
          </div>
          {actions && <div className="sg-card__actions">{actions}</div>}
        </div>
      )}
      {children && <div className={`sg-card__body ${flush ? "sg-card__body--flush" : ""}`.trim()}>{children}</div>}
    </section>
  );
}

/* ---------------------------------------------------------------- PageHead */

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <header className="sg-pagehead">
      <div>
        {eyebrow && <div className="sg-pagehead__eyebrow">{eyebrow}</div>}
        <h1 className="sg-pagehead__title">{title}</h1>
        {description && <p className="sg-pagehead__desc">{description}</p>}
      </div>
      {actions && <div className="sg-pagehead__actions">{actions}</div>}
    </header>
  );
}

/* ------------------------------------------------------------------- Stats */

export function Stat({
  label,
  value,
  note,
  icon,
}: {
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  icon?: IconName;
}) {
  return (
    <div className="sg-stat">
      {icon && (
        <span className="sg-stat__icon" aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
      )}
      <span className="sg-stat__label">{label}</span>
      <span className="sg-stat__value">{value}</span>
      {note && <span className="sg-stat__note">{note}</span>}
    </div>
  );
}

/* ------------------------------------------------------------------ Fields */

export function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
}: {
  label?: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="sg-field">
      {label && (
        <label className="sg-field__label" htmlFor={htmlFor}>
          {label}
        </label>
      )}
      {children}
      {error ? <span className="sg-field__error">{error}</span> : hint ? <span className="sg-field__hint">{hint}</span> : null}
    </div>
  );
}

export const TextInput = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(
  function TextInput({ className = "", invalid = false, ...props }, ref) {
    return <input ref={ref} className={`sg-input ${invalid ? "sg-input--invalid" : ""} ${className}`.trim()} {...props} />;
  },
);

export function Select({
  invalid = false,
  className = "",
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) {
  return (
    <select className={`sg-select ${invalid ? "sg-select--invalid" : ""} ${className}`.trim()} {...props}>
      {children}
    </select>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  id,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
  disabled?: boolean;
  id?: string;
}) {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <label className="sg-toggle" htmlFor={inputId}>
      <input
        id={inputId}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="sg-toggle__track" aria-hidden="true">
        <span className="sg-toggle__thumb" />
      </span>
      <span className="sg-toggle__text">
        <span className="sg-toggle__label">{label}</span>
        {description && <span className="sg-toggle__desc">{description}</span>}
      </span>
    </label>
  );
}

/* ------------------------------------------------------------------- Alert */

export function Alert({
  tone = "info",
  title,
  children,
  action,
}: {
  tone?: "info" | "success" | "warning" | "danger";
  title?: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  const icon: IconName = tone === "success" ? "check" : tone === "warning" ? "alert" : tone === "danger" ? "alert" : "info";
  return (
    <div className={`sg-alert sg-alert--${tone}`} role={tone === "danger" ? "alert" : "status"}>
      <span className="sg-alert__icon" aria-hidden="true">
        <Icon name={icon} size={18} />
      </span>
      <div className="sg-alert__body">
        {title && <div className="sg-alert__title">{title}</div>}
        {children && <div>{children}</div>}
      </div>
      {action}
    </div>
  );
}

/* ------------------------------------------------------------------- Modal */

export function Modal({
  open,
  title,
  description,
  onClose,
  children,
  footer,
  wide = false,
  dismissible = true,
}: {
  open: boolean;
  title: React.ReactNode;
  description?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
  dismissible?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && dismissible) onClose();
    };
    document.addEventListener("keydown", onKey);
    const previous = document.activeElement as HTMLElement | null;
    const focusTarget = panelRef.current?.querySelector<HTMLElement>("input, textarea, select, button");
    focusTarget?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, [open, dismissible, onClose]);

  if (!open) return null;
  return (
    <div
      className="sg-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && dismissible) onClose();
      }}
    >
      <div
        className={`sg-modal ${wide ? "sg-modal--wide" : ""}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={panelRef}
      >
        <div className="sg-modal__head">
          <div className="sg-grow">
            <div className="sg-modal__title" id={titleId}>
              {title}
            </div>
            {description && <div className="sg-modal__desc">{description}</div>}
          </div>
          {dismissible && (
            <Button variant="ghost" size="sm" icon="close" aria-label="Close dialog" onClick={onClose} />
          )}
        </div>
        <div className="sg-modal__body">{children}</div>
        {footer && <div className="sg-modal__foot">{footer}</div>}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------- EmptyState */

export function EmptyState({
  icon = "shield",
  title,
  description,
  action,
}: {
  icon?: IconName;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="sg-empty">
      <span className="sg-empty__icon" aria-hidden="true">
        <Icon name={icon} size={22} />
      </span>
      <div className="sg-empty__title">{title}</div>
      {description && <div className="sg-empty__desc">{description}</div>}
      {action && <div className="sg-empty__action">{action}</div>}
    </div>
  );
}

/* ----------------------------------------------------------------- Loading */

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="sg-loading" role="status">
      <span className="sg-spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

/* --------------------------------------------------------------- Segmented */

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  label?: string;
}) {
  return (
    <div className="sg-segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/* ----------------------------------------------------------------- Progress */

export function Progress({ value, max = 100, label }: { value: number; max?: number; label?: string }) {
  const pct = max <= 0 ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="sg-progress" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="sg-progress__fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

/* --------------------------------------------------------------- Host pill */

export function HostPill({ hostname, displayHost, accent }: { hostname: string; displayHost?: string | null; accent: { from: string; to: string } }) {
  return (
    <span className="sg-host-pill">
      <span
        className="sg-host-pill__icon"
        style={{ background: `linear-gradient(135deg, ${accent.from}, ${accent.to})` }}
        aria-hidden="true"
      >
        {(hostname.split(".")[0] ?? hostname).slice(0, 2).toUpperCase()}
      </span>
      <span className="sg-grow" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{displayHost ?? hostname}</span>
    </span>
  );
}

/* ---------------------------------------------------------------- Textarea */

export const TextArea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(
  function TextArea({ className = "", invalid = false, ...props }, ref) {
    return <textarea ref={ref} className={`sg-textarea ${invalid ? "sg-input--invalid" : ""} ${className}`.trim()} {...props} />;
  },
);
