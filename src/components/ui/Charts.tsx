import React, { useState } from 'react';

export interface BarDatum {
  label: string;
  value: number;
  secondaryValue?: number;
  tooltipTitle?: string;
  tooltipValue?: string;
  highlight?: boolean;
}

interface CapsuleBarChartProps {
  data: BarDatum[];
  height?: number;
  formatValue?: (val: number) => string;
  emptyLabel?: string;
}

/**
 * Fintech rounded capsule bar chart inspired by the purple dashboard aesthetic.
 * Renders 100% real data passed via props, highlighting the peak or selected bar.
 */
export const CapsuleBarChart: React.FC<CapsuleBarChartProps> = ({
  data,
  height = 190,
  formatValue = (v) => String(v),
  emptyLabel = 'Sem movimentações no período.',
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (!data || data.length === 0) {
    return (
      <div
        className="flex items-center justify-center text-xs text-muted rounded-2xl bg-surface-2/60 border border-border/60"
        style={{ height }}
      >
        {emptyLabel}
      </div>
    );
  }

  const maxVal = Math.max(1, ...data.map((d) => Math.max(0, d.value)));
  const peakIdx = data.reduce(
    (best, cur, idx, arr) => (cur.value > arr[best].value ? idx : best),
    0
  );
  const activeIdx = hoveredIdx !== null ? hoveredIdx : peakIdx;
  const activeItem = data[activeIdx];

  return (
    <div className="w-full select-none">
      {/* Floating summary badge for hovered or peak bar */}
      <div className="flex items-center justify-between mb-3 min-h-[34px]">
        <div className="text-xs text-muted">
          {activeItem?.tooltipTitle || activeItem?.label}
        </div>
        {activeItem && (
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-xl gema-gradient-soft text-white text-xs font-semibold font-mono-num shadow-sm">
            <span>{activeItem.tooltipValue ?? formatValue(activeItem.value)}</span>
          </div>
        )}
      </div>

      {/* SVG Capsule Bars */}
      <div className="relative w-full" style={{ height }}>
        <div className="absolute inset-0 flex flex-col justify-between pointer-events-none">
          {[0, 1, 2, 3].map((line) => (
            <div
              key={line}
              className="w-full border-b border-dashed border-border/80"
            />
          ))}
        </div>

        <div className="relative z-10 h-full flex items-end justify-between gap-2 sm:gap-3 pt-4 pb-1">
          {data.map((item, idx) => {
            const ratio = maxVal > 0 ? Math.max(0, item.value) / maxVal : 0;
            const barHeightPct = item.value > 0 ? Math.max(12, Math.round(ratio * 100)) : 6;
            const isActive = idx === activeIdx || item.highlight;

            return (
              <button
                key={`${item.label}-${idx}`}
                type="button"
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                onFocus={() => setHoveredIdx(idx)}
                onClick={() => setHoveredIdx(idx)}
                className="flex-1 h-full flex flex-col items-center justify-end gap-2 group cursor-pointer focus:outline-none min-w-0"
                title={`${item.tooltipTitle || item.label}: ${item.tooltipValue ?? formatValue(item.value)}`}
              >
                <div className="w-full flex-1 flex items-end justify-center">
                  <div
                    className={`w-3.5 sm:w-5 rounded-full transition-all duration-300 ${
                      isActive
                        ? 'gema-gradient shadow-md shadow-[#4B0BDB]/30 scale-y-[1.02]'
                        : item.value > 0
                          ? 'bg-primary/25 dark:bg-primary/35 group-hover:bg-primary/60'
                          : 'bg-border/80'
                    }`}
                    style={{ height: `${barHeightPct}%` }}
                  />
                </div>
                <span
                  className={`text-[10px] sm:text-[11px] font-medium truncate max-w-full ${
                    isActive ? 'text-primary font-bold' : 'text-muted'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

interface SparklineBarsProps {
  values: number[];
  tone?: 'purple' | 'success' | 'danger';
  height?: number;
}

export const SparklineBars: React.FC<SparklineBarsProps> = ({
  values,
  tone = 'purple',
  height = 46,
}) => {
  if (!values || values.length === 0) {
    return (
      <div
        className="w-full rounded-xl bg-surface-2/60 flex items-center justify-center text-[11px] text-muted"
        style={{ height }}
      >
        Sem série histórica no filtro atual
      </div>
    );
  }

  const maxAbs = Math.max(1, ...values.map((v) => Math.abs(v)));

  return (
    <div
      className="w-full flex items-end gap-1.5"
      style={{ height }}
      aria-hidden="true"
    >
      {values.map((val, idx) => {
        const pct = Math.max(14, Math.round((Math.abs(val) / maxAbs) * 100));
        const isLast = idx === values.length - 1;
        const barColor =
          val < 0 || tone === 'danger'
            ? isLast
              ? 'bg-danger'
              : 'bg-danger/40'
            : tone === 'success'
              ? isLast
                ? 'bg-success'
                : 'bg-success/40'
              : isLast
                ? 'bg-primary'
                : 'bg-primary/35';

        return (
          <div
            key={idx}
            className={`flex-1 rounded-full transition-all ${barColor}`}
            style={{ height: `${pct}%` }}
          />
        );
      })}
    </div>
  );
};

export interface DonutSegment {
  label: string;
  value: number;
  color: string;
}

interface DonutRingChartProps {
  segments: DonutSegment[];
  centerValue: string;
  centerLabel: string;
  size?: number;
}

export const DonutRingChart: React.FC<DonutRingChartProps> = ({
  segments,
  centerValue,
  centerLabel,
  size = 152,
}) => {
  const total = segments.reduce((acc, s) => acc + Math.max(0, s.value), 0);
  const strokeWidth = 14;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  let cumulativeOffset = 0;

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--gema-surface-2)"
          strokeWidth={strokeWidth}
        />
        {total > 0 &&
          segments.map((seg, i) => {
            const val = Math.max(0, seg.value);
            if (val === 0) return null;
            const segLength = (val / total) * circumference;
            const dashArray = `${Math.max(0, segLength - 3)} ${circumference}`;
            const dashOffset = -cumulativeOffset;
            cumulativeOffset += segLength;

            return (
              <circle
                key={`${seg.label}-${i}`}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={strokeWidth}
                strokeDasharray={dashArray}
                strokeDashoffset={dashOffset}
                strokeLinecap="round"
              />
            );
          })}
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3">
        <span className="font-display font-extrabold text-xl text-ink font-mono-num leading-none">
          {centerValue}
        </span>
        <span className="mt-1 text-[11px] font-semibold text-muted leading-tight">
          {centerLabel}
        </span>
      </div>
    </div>
  );
};
