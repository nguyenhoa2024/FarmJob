import { useLayoutEffect, useRef, useState } from 'react';
import {
  computeBarChartGeometry,
  computeLineChartGeometry,
  type BarDatum,
  type ChartPoint,
} from '../lib/charts.ts';
import { clampPercent } from '../lib/version.ts';

function useMeasuredWidth(fallback = 600): {
  containerRef: React.RefObject<HTMLDivElement | null>;
  width: number;
} {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number>(fallback);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const update = (nextW: number) => {
      const rounded = Math.floor(nextW);
      if (rounded >= 160) {
        setWidth((prev) => (prev === rounded ? prev : rounded));
      }
    };

    update(el.getBoundingClientRect().width || el.clientWidth);

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        update(entry.contentRect.width);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return { containerRef, width };
}

export function HourlyBarChart({
  data,
  title,
  emptyText,
}: {
  data: BarDatum[];
  title: string;
  emptyText: string;
}) {
  const { containerRef, width } = useMeasuredWidth(640);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center text-[13px] text-[var(--fg-muted)]">
        {emptyText}
      </div>
    );
  }

  const chartHeight = 180;
  const geo = computeBarChartGeometry(data, { width, height: chartHeight });
  const activeBar =
    hoverIdx !== null ? geo.bars[hoverIdx] : geo.bars[geo.bars.length - 1];

  return (
    <div ref={containerRef} className="w-full min-w-0">
      <div className="mb-1.5 flex items-center justify-between text-xs text-[var(--fg-muted)] tabular-nums">
        <span>{activeBar ? activeBar.label : ''}</span>
        <span className="text-[13px] font-semibold text-[var(--fg-primary)]">
          {activeBar ? activeBar.count : 0}
        </span>
      </div>
      <svg
        width={geo.width}
        height={geo.height}
        viewBox={`0 0 ${geo.width} ${geo.height}`}
        className="block w-full select-none"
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
              x={geo.padLeft - 8}
              y={t.y + 4}
              textAnchor="end"
              fontSize="12"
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
                rx={2}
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
                  fontSize="12"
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
  const { containerRef, width } = useMeasuredWidth(580);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const chartHeight = 176;
  const geo = computeLineChartGeometry(data, {
    width,
    height: chartHeight,
    padLeft: 56,
    fixedMin,
    fixedMax,
    tickCount: 3,
  });

  if (geo.points.length === 0) {
    return (
      <div
        ref={containerRef}
        className="flex h-40 items-center justify-center text-[13px] text-[var(--fg-muted)]"
      >
        {emptyText}
      </div>
    );
  }

  const fmt = formatValue ?? ((v: number) => `${Math.round(v * 10) / 10}${unit}`);

  const activePoint =
    hoverIdx !== null && geo.points[hoverIdx]
      ? geo.points[hoverIdx]!
      : geo.points[geo.points.length - 1]!;

  const firstLabel = data[0]?.xLabel ?? '';
  const lastLabel = data[data.length - 1]?.xLabel ?? '';

  return (
    <div ref={containerRef} className="w-full min-w-0">
      <div className="mb-1 flex items-center justify-between text-xs tabular-nums">
        <span className="text-[var(--fg-muted)]">{activePoint.xLabel}</span>
        <span className="text-[13px] font-semibold text-[var(--fg-primary)]">
          {fmt(activePoint.value)}
        </span>
      </div>
      <svg
        width={geo.width}
        height={geo.height}
        viewBox={`0 0 ${geo.width} ${geo.height}`}
        className="block w-full select-none"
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
              x={geo.padLeft - 8}
              y={t.y + 4}
              textAnchor="end"
              fontSize="12"
              fill="var(--fg-muted)"
            >
              {fmt(t.value)}
            </text>
          </g>
        ))}

        {geo.areaPath ? (
          <path d={geo.areaPath} fill="var(--accent)" fillOpacity={0.12} />
        ) : null}

        {geo.linePath ? (
          <path
            d={geo.linePath}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ) : null}

        <circle
          cx={activePoint.x}
          cy={activePoint.y}
          r={4}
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
          fontSize="12"
          fill="var(--fg-muted)"
        >
          {firstLabel}
        </text>
        {lastLabel !== firstLabel ? (
          <text
            x={geo.width - geo.padRight}
            y={geo.height - 6}
            textAnchor="end"
            fontSize="12"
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
      <div className="flex items-baseline justify-between gap-2 text-[13px]">
        <span className="font-medium text-[var(--fg-secondary)]">{label}</span>
        <span className="font-mono font-medium tabular-nums text-[var(--fg-primary)]">
          {valueText}
        </span>
      </div>
      <svg
        viewBox="0 0 200 6"
        preserveAspectRatio="none"
        className="h-2 w-full rounded-sm overflow-hidden"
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
        <p className="text-xs text-[var(--fg-muted)] tabular-nums">{subText}</p>
      ) : null}
    </div>
  );
}
