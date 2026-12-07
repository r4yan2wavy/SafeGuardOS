import React, { useId } from "react";

export function LogoMark({ size = 40, className = "" }: { size?: number; className?: string }) {
  const gradientId = useId().replace(/:/g, "");
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      className={className}
      role="img"
      aria-label="SafeguardOS shield"
    >
      <defs>
        <linearGradient id={`${gradientId}-g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4F93FF" />
          <stop offset="1" stopColor="#1D4ED8" />
        </linearGradient>
      </defs>
      <path
        d="M24 3.2 40.2 9v13.2c0 10.4-6.7 18.6-16.2 22.6C14.5 40.8 7.8 32.6 7.8 22.2V9L24 3.2Z"
        fill={`url(#${gradientId}-g)`}
      />
      <path
        d="m16.2 24.4 5.6 5.8L32.2 18.6"
        fill="none"
        stroke="#fff"
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Wordmark({ size = 22, tone = "dark" }: { size?: number; tone?: "dark" | "light" }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "baseline",
        gap: 1,
        fontWeight: 750,
        fontSize: size,
        letterSpacing: "-0.035em",
        color: tone === "light" ? "#fff" : "var(--sg-ink-900)",
      }}
    >
      Safeguard<span style={{ color: tone === "light" ? "#93C5FD" : "var(--sg-blue-600)" }}>OS</span>
    </span>
  );
}

export function Lockup({ size = 34, tone = "dark", subtitle }: { size?: number; tone?: "dark" | "light"; subtitle?: string }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
      <LogoMark size={size} />
      <span style={{ display: "flex", flexDirection: "column" }}>
        <Wordmark size={size * 0.55} tone={tone} />
        {subtitle && (
          <span style={{ fontSize: 10, letterSpacing: "0.14em", textTransform: "uppercase", color: tone === "light" ? "rgba(255,255,255,0.65)" : "var(--sg-ink-500)" }}>
            {subtitle}
          </span>
        )}
      </span>
    </span>
  );
}
