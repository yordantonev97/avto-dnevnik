/**
 * Малка линия на последните стойности. С `fluid` се разтяга по ширината на
 * контейнера (за плочките на таблото).
 */
export function Sparkline({
  data,
  width = 120,
  height = 28,
  fluid = false,
  className,
}: {
  data: number[];
  width?: number;
  height?: number;
  fluid?: boolean;
  className?: string;
}) {
  const size = fluid ? { width: '100%', height } : { width, height };
  if (data.length < 2) return <svg {...size} className={className} aria-hidden="true" />;
  let lo = Math.min(...data);
  let hi = Math.max(...data);
  if (hi === lo) {
    hi += 1;
    lo -= 1;
  }
  const pts = data
    .map((v, i) => `${((i / (data.length - 1)) * width).toFixed(1)},${(height - ((v - lo) / (hi - lo)) * (height - 2) - 1).toFixed(1)}`)
    .join(' ');
  return (
    <svg {...size} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className={className} aria-hidden="true">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
