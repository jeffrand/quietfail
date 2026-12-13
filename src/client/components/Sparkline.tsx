import type { MonitorStatus } from '../../shared/types';

interface SparklineProps {
  buckets: number[];
  status: MonitorStatus;
  label?: string;
}

export function Sparkline({ buckets, status, label }: SparklineProps) {
  const safeBuckets = buckets.length === 24 ? buckets : new Array(24).fill(0);
  const maxVal = Math.max(1, ...safeBuckets);
  const width = 132;
  const height = 28;
  const barWidth = 4;
  const gap = 1.5;

  const color =
    status === 'runaway'
      ? '#f59e0b'
      : status === 'silent'
        ? '#f43f5e'
        : status === 'new'
          ? '#818cf8'
          : '#10b981';

  return (
    <svg
      className="sparkline-svg"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label ?? '24-hour ping volume sparkline'}
    >
      {safeBuckets.map((val, idx) => {
        const x = idx * (barWidth + gap);
        const h = val === 0 ? 2 : Math.max(4, Math.round((val / maxVal) * (height - 4)));
        const y = height - h;
        const opacity = val === 0 ? 0.2 : idx >= 21 ? 1 : 0.72;
        return (
          <rect
            key={idx}
            x={x}
            y={y}
            width={barWidth}
            height={h}
            rx={1.2}
            fill={color}
            opacity={opacity}
          >
            <title>{`${23 - idx}h ago: ${val} ping${val === 1 ? '' : 's'}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}
