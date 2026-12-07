import React from "react";
import { hostAccent, initialsFor } from "@shared/format";

export function HostCell({
  hostname,
  displayHost,
  label,
  secondary,
}: {
  hostname: string;
  displayHost?: string | null;
  label?: string | null;
  secondary?: React.ReactNode;
}) {
  const accent = hostAccent(hostname);
  return (
    <span className="pd-host">
      <span
        className="pd-host__icon"
        style={{ background: `linear-gradient(135deg, ${accent.from}, ${accent.to})` }}
        aria-hidden="true"
      >
        {initialsFor(hostname)}
      </span>
      <span className="pd-host__text">
        <span className="pd-host__name">{label?.trim() || displayHost || hostname}</span>
        <span className="pd-host__host">{displayHost || hostname}</span>
        {secondary && <span className="pd-host__secondary">{secondary}</span>}
      </span>
    </span>
  );
}
