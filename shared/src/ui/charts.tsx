import React from "react";

export interface BarDatum {
  label: string;
  value: number;
  secondary?: number;
  title?: string;
}

/** Responsive CSS bar chart (no chart dependency, readable at small sizes). */
export function BarChart({
  data,
  height = 170,
  formatValue = (value: number) => String(value),
  emptyLabel = "No data yet",
}: {
  data: BarDatum[];
  height?: number;
  formatValue?: (value: number) => string;
  emptyLabel?: string;
}) {
  const max = Math.max(1, ...data.map((datum) => Math.max(datum.value, datum.secondary ?? 0)));
  if (data.length === 0) {
    return <div className="sg-muted sg-small">{emptyLabel}</div>;
  }
  return (
    <div className="sg-bars" style={{ height }} role="img" aria-label="Bar chart">
      {data.map((datum, index) => (
        <div className="sg-bars__col" key={`${datum.label}-${index}`}>
          <div className="sg-bars__track">
            <div
              className="sg-bars__bar"
              style={{ height: `${Math.max(datum.value === 0 ? 0 : 2, (datum.value / max) * 100)}%` }}
              title={`${datum.label}: ${formatValue(datum.value)}`}
            />
          </div>
          <div className="sg-bars__label">{datum.label}</div>
        </div>
      ))}
    </div>
  );
}

/** Lightweight SVG line chart for usage trends. */
export function LineChart({
  data,
  height = 160,
  formatValue = (value: number) => String(value),
  emptyLabel = "No data yet",
}: {
  data: BarDatum[];
  height?: number;
  formatValue?: (value: number) => string;
  emptyLabel?: string;
}) {
  if (data.length === 0) return <div className="sg-muted sg-small">{emptyLabel}</div>;
  const width = 600;
  const padX = 6;
  const padY = 14;
  const max = Math.max(1, ...data.map((datum) => datum.value));
  const step = data.length > 1 ? (width - padX * 2) / (data.length - 1) : 0;
  const points = data.map((datum, index) => {
    const x = padX + index * step;
    const y = height - padY - (datum.value / max) * (height - padY * 2);
    return { x, y, datum };
  });
  const line = points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
  const area = `${padX},${height - padY} ${line} ${(padX + (data.length - 1) * step).toFixed(1)},${height - padY}`;

  return (
    <div>
      <svg className="sg-spark" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Line chart">
        {[0.25, 0.5, 0.75].map((fraction) => (
          <line
            key={fraction}
            className="sg-spark__grid"
            x1={padX}
            x2={width - padX}
            y1={padY + (height - padY * 2) * fraction}
            y2={padY + (height - padY * 2) * fraction}
          />
        ))}
        <polygon className="sg-spark__area" points={area} />
        <polyline className="sg-spark__line" points={line} />
        {points.map((point) => (
          <circle key={point.x} cx={point.x} cy={point.y} r={2.6} fill="var(--sg-blue-600)">
            <title>{`${point.datum.label}: ${formatValue(point.datum.value)}`}</title>
          </circle>
        ))}
      </svg>
      <div className="sg-row sg-row-between" style={{ marginTop: 6 }}>
        <span className="sg-small sg-muted">{data[0]?.label}</span>
        <span className="sg-small sg-muted">{data[data.length - 1]?.label}</span>
      </div>
    </div>
  );
}
