import { useState } from 'react';
import {
  computeBarChartGeometry,
  computeLineChartGeometry,
  type BarDatum,
  type ChartPoint,
} from '../lib/charts.ts';
import { clampPercent } from '../lib/version.ts';

export function HourlyBarChart({
  data,
  title,
  emptyText,
}: {
  data: BarDatum[];
  title: string;
  emptyText: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center text-xs text-[var(--fg-muted)]">
        {emptyText}
      </div>
    );
  }

  const geo = computeBarChartGeometry(data, { width: 560, height: 164 });
  const activeBar =
    hoverIdx !== null ? geo.bars[hoverIdx] : geo.bars[geo.bars.length - 1];

  return (
    <div className="w-full">
      <div className="mb-1.5 flex items-center justify-between text-xs text-[var(--fg-muted)] tabular-nums">
        <span>{activeBar ? activeBar.label : ''}</span>
        <span className="font-medium text-[var(--fg-primary)]">
          {activeBar ? activeBar.count : 0}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${geo.width} ${geo.height}`}
        className="w-full h-40 select-none overflow-visible"
        role="img"
        aria-label={title}
      >
        <title>{title}</title>
        {geo.yTicks.map((t, i) => (
          <g key={i}>
            <line
              x1={geo.padLeft}
              y1={t.y}
              x2={geo.width - geo.padRight}
              y2={t.y}
              stroke="var(--border-subtle)"
              strokeWidth={1}
            />
            <text
              x={geo.padLeft - 6}
              y={t.y + 3.5}
              textAnchor="end"
              fontSize="10"
              fill="var(--fg-muted)"
            >
              {t.value}
            </text>
          </g>
        ))}

        {geo.bars.map((bar) => {
          const isHovered = hoverIdx === bar.index;
          const showLabel =
            bar.index === 0 ||
            bar.index === Math.floor(geo.bars.length / 2) ||
            bar.index === geo.bars.length - 1;
          return (
            <g
              key={bar.index}
              onMouseEnter={() => setHoverIdx(bar.index)}
              onMouseLeave={() => setHoverIdx(null)}
            >
              <rect
                x={bar.x}
                y={bar.height > 0 ? bar.y : geo.height - geo.padBottom - 1}
                width={bar.width}
                height={Math.max(1, bar.height)}
                rx={1.5}
                fill={isHovered ? 'var(--accent-hover)' : 'var(--accent)'}
                fillOpacity={bar.count === 0 ? 0.25 : isHovered ? 1 : 0.85}
              />
              {showLabel ? (
                <text
                  x={bar.x + bar.width / 2}
                  y={geo.height - 6}
                  textAnchor={
                    bar.index === 0
                      ? 'start'
                      : bar.index === geo.bars.length - 1
                        ? 'end'
                        : 'middle'
                  }
                  fontSize="10"
                  fill="var(--fg-muted)"
                >
                  {bar.label}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function TimeSeriesChart({
  data,
  title,
  unit = '',
  fixedMin,
  fixedMax,
  emptyText,
  formatValue,
}: {
  data: ChartPoint[];
  title: string;
  unit?: string;
  fixedMin?: number;
  fixedMax?: number;
  emptyText: string;
  formatValue?: (v: number) => string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const geo = computeLineChartGeometry(data, {
    width: 520,
    height: 156,
    fixedMin,
    fixedMax,
    tickCount: 3,
  });

  if (geo.points.length === 0) {
    return (
      <div className="flex h-36 items-center justify-center text-xs text-[var(--fg-muted)]">
        {emptyText}
      </div>
    );
  }

  const fmt =
    formatValue ??
    ((v: number) => `${Math.round(v * 10) / 10}${unit}`);

  const activePoint =
    hoverIdx !== null && geo.points[hoverIdx]
      ? geo.points[hoverIdx]!
      : geo.points[geo.points.length - 1]!;

  const firstLabel = data[0]?.xLabel ?? '';
  const lastLabel = data[data.length - 1]?.xLabel ?? '';

  return (
    <div className="w-full">
      <div className="mb-1 flex items-center justify-between text-xs tabular-nums">
        <span className="text-[var(--fg-muted)]">{activePoint.xLabel}</span>
        <span className="font-semibold text-[var(--fg-primary)]">
          {fmt(activePoint.value)}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${geo.width} ${geo.height}`}
        className="w-full h-36 select-none overflow-visible"
        role="img"
        aria-label={title}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <title>{title}</title>
        {geo.yTicks.map((t, idx) => (
          <g key={idx}>
            <line
              x1={geo.padLeft}
              y1={t.y}
              x2={geo.width - geo.padRight}
              y2={t.y}
              stroke="var(--border-subtle)"
              strokeWidth={1}
            />
            <text
              x={geo.padLeft - 6}
              y={t.y + 3.5}
              textAnchor="end"
              fontSize="10"
              fill="var(--fg-muted)"
            >
              {fmt(t.value)}
            </text>
          </g>
        ))}

        {geo.areaPath ? (
          <path d={geo.areaPath} fill="var(--accent)" fillOpacity={0.1} />
        ) : null}

        {geo.linePath ? (
          <path
            d={geo.linePath}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={1.75}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ) : null}

        <circle
          cx={activePoint.x}
          cy={activePoint.y}
          r={3.5}
          fill="var(--accent)"
          stroke="var(--bg-surface)"
          strokeWidth={1.5}
        />

        {geo.points.map((pt, idx) => {
          const hitW = Math.max(
            6,
            (geo.width - geo.padLeft - geo.padRight) / Math.max(1, geo.points.length),
          );
          return (
            <rect
              key={pt.index}
              x={pt.x - hitW / 2}
              y={geo.padTop}
              width={hitW}
              height={geo.height - geo.padTop - geo.padBottom}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(idx)}
            />
          );
        })}

        <text
          x={geo.padLeft}
          y={geo.height - 6}
          textAnchor="start"
          fontSize="10"
          fill="var(--fg-muted)"
        >
          {firstLabel}
        </text>
        {lastLabel !== firstLabel ? (
          <text
            x={geo.width - geo.padRight}
            y={geo.height - 6}
            textAnchor="end"
            fontSize="10"
            fill="var(--fg-muted)"
          >
            {lastLabel}
          </text>
        ) : null}
      </svg>
    </div>
  );
}

export function MeterBar({
  label,
  valueText,
  percent,
  subText,
  warnThreshold = 80,
  critThreshold = 90,
}: {
  label: string;
  valueText: string;
  percent: number;
  subText?: string;
  warnThreshold?: number;
  critThreshold?: number;
}) {
  const safePct = clampPercent(percent);
  let fill = 'var(--accent)';
  if (safePct >= critThreshold) {
    fill = 'var(--status-err)';
  } else if (safePct >= warnThreshold) {
    fill = 'var(--status-warn)';
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium text-[var(--fg-secondary)]">{label}</span>
        <span className="font-mono font-medium tabular-nums text-[var(--fg-primary)]">
          {valueText}
        </span>
      </div>
      <svg
        viewBox="0 0 200 6"
        preserveAspectRatio="none"
        className="h-1.5 w-full rounded-sm overflow-hidden"
        role="img"
        aria-label={`${label}: ${valueText}`}
      >
        <rect x="0" y="0" width="200" height="6" fill="var(--bg-subtle)" />
        <rect
          x="0"
          y="0"
          width={Math.round((safePct / 100) * 200 * 10) / 10}
          height="6"
          fill={fill}
        />
      </svg>
      {subText ? (
        <p className="text-[11px] text-[var(--fg-muted)] tabular-nums">{subText}</p>
      ) : null}
    </div>
  );
}
