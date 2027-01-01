export interface ChartPoint {
  xLabel: string;
  value: number | null;
}

export interface ComputedPoint {
  index: number;
  x: number;
  y: number;
  value: number;
  xLabel: string;
}

export interface LineChartGeometry {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  minY: number;
  maxY: number;
  points: ComputedPoint[];
  linePath: string;
  areaPath: string;
  yTicks: Array<{ value: number; y: number }>;
}

export function computeLineChartGeometry(
  data: ChartPoint[],
  options: {
    width?: number;
    height?: number;
    padLeft?: number;
    fixedMin?: number;
    fixedMax?: number;
    tickCount?: number;
  } = {},
): LineChartGeometry {
  const width = Math.max(180, Math.round(options.width ?? 600));
  const height = Math.max(120, Math.round(options.height ?? 176));
  const padLeft = options.padLeft ?? 52;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 26;
  const plotW = Math.max(10, width - padLeft - padRight);
  const plotH = Math.max(10, height - padTop - padBottom);

  const validValues = data
    .map((d) => d.value)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const minY = options.fixedMin ?? (validValues.length > 0 ? Math.min(...validValues) : 0);
  let maxY = options.fixedMax ?? (validValues.length > 0 ? Math.max(...validValues) : 100);

  if (maxY <= minY) {
    maxY = minY + (minY === 0 ? 1 : Math.abs(minY) * 0.2 + 1);
  }

  const denomX = Math.max(1, data.length - 1);
  const points: ComputedPoint[] = [];

  for (let i = 0; i < data.length; i++) {
    const item = data[i];
    if (!item || item.value === null || !Number.isFinite(item.value)) continue;
    const clamped = Math.max(minY, Math.min(maxY, item.value));
    const ratioX = data.length === 1 ? 0.5 : i / denomX;
    const ratioY = (clamped - minY) / (maxY - minY);
    const x = Math.round((padLeft + ratioX * plotW) * 100) / 100;
    const y = Math.round((padTop + plotH - ratioY * plotH) * 100) / 100;
    points.push({
      index: i,
      x,
      y,
      value: item.value,
      xLabel: item.xLabel,
    });
  }

  let linePath = '';
  let areaPath = '';
  if (points.length === 1 && points[0]) {
    const p = points[0];
    linePath = `M ${padLeft} ${p.y} L ${padLeft + plotW} ${p.y}`;
    areaPath = `${linePath} L ${padLeft + plotW} ${padTop + plotH} L ${padLeft} ${padTop + plotH} Z`;
  } else if (points.length > 1) {
    linePath = points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
      .join(' ');
    const first = points[0]!;
    const last = points[points.length - 1]!;
    areaPath = `${linePath} L ${last.x} ${padTop + plotH} L ${first.x} ${padTop + plotH} Z`;
  }

  const tickCount = Math.max(2, options.tickCount ?? 3);
  const yTicks: Array<{ value: number; y: number }> = [];
  for (let t = 0; t < tickCount; t++) {
    const frac = t / (tickCount - 1);
    const val = minY + frac * (maxY - minY);
    const y = Math.round((padTop + plotH - frac * plotH) * 100) / 100;
    yTicks.push({ value: val, y });
  }

  return {
    width,
    height,
    padLeft,
    padRight,
    padTop,
    padBottom,
    minY,
    maxY,
    points,
    linePath,
    areaPath,
    yTicks,
  };
}

export interface BarDatum {
  label: string;
  count: number;
}

export interface ComputedBar {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  count: number;
}

export interface BarChartGeometry {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  maxY: number;
  bars: ComputedBar[];
  yTicks: Array<{ value: number; y: number }>;
}

export function computeBarChartGeometry(
  data: BarDatum[],
  options: { width?: number; height?: number } = {},
): BarChartGeometry {
  const width = Math.max(180, Math.round(options.width ?? 640));
  const height = Math.max(120, Math.round(options.height ?? 180));
  const padLeft = 42;
  const padRight = 12;
  const padTop = 14;
  const padBottom = 26;
  const plotW = Math.max(10, width - padLeft - padRight);
  const plotH = Math.max(10, height - padTop - padBottom);

  const rawMax = data.reduce((acc, d) => Math.max(acc, d.count), 0);
  const maxY = rawMax <= 0 ? 4 : Math.ceil(rawMax * 1.1);

  const n = Math.max(1, data.length);
  const slotW = plotW / n;
  const barW = Math.max(4, Math.min(48, slotW * 0.72));

  const bars: ComputedBar[] = data.map((d, idx) => {
    const safeCount = Math.max(0, d.count);
    const h = maxY > 0 ? (safeCount / maxY) * plotH : 0;
    const x = Math.round((padLeft + idx * slotW + (slotW - barW) / 2) * 100) / 100;
    const y = Math.round((padTop + plotH - h) * 100) / 100;
    return {
      index: idx,
      x,
      y,
      width: Math.round(barW * 100) / 100,
      height: Math.round(h * 100) / 100,
      label: d.label,
      count: safeCount,
    };
  });

  const yTicks = [0, Math.round(maxY / 2), maxY].map((val) => {
    const frac = maxY > 0 ? val / maxY : 0;
    return {
      value: val,
      y: Math.round((padTop + plotH - frac * plotH) * 100) / 100,
    };
  });

  return {
    width,
    height,
    padLeft,
    padRight,
    padTop,
    padBottom,
    maxY,
    bars,
    yTicks,
  };
}
