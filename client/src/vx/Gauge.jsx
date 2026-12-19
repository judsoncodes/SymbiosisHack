const R = 74;
const C = 2 * Math.PI * R;
const SWEEP = 0.75; // 270° dial

/** Risk gauge. Arc length eases via CSS transition; thresholds are ticks on the dial. */
export default function Gauge({ score, amber, red, level, size = 200 }) {
  const max = Math.max(red * 1.6, 15);
  const frac = Number.isFinite(score) ? Math.max(0, Math.min(1, score / max)) : 0;
  const arc = (f) => `${C * SWEEP * f} ${C}`;
  const tick = (value) => {
    const a = (135 + (value / max) * 270) * (Math.PI / 180);
    return { x1: 90 + Math.cos(a) * 62, y1: 90 + Math.sin(a) * 62, x2: 90 + Math.cos(a) * 84, y2: 90 + Math.sin(a) * 84 };
  };
  return (
    <div className={`vx-gauge vx-gauge-${level}`} style={{ width: size }} role="img"
      aria-label={`Risk score ${Number.isFinite(score) ? score.toFixed(1) : 'unavailable'}. Watch at ${amber.toFixed(1)}, high risk at ${red.toFixed(1)}.`}>
      <svg viewBox="0 0 180 180">
        <circle className="vx-gauge-track" cx="90" cy="90" r={R} strokeDasharray={arc(1)} transform="rotate(135 90 90)" />
        <circle className="vx-gauge-fill" cx="90" cy="90" r={R} strokeDasharray={arc(frac)} transform="rotate(135 90 90)" />
        <line className="vx-gauge-tick vx-tick-amber" {...tick(amber)} />
        <line className="vx-gauge-tick vx-tick-red" {...tick(red)} />
      </svg>
      <div className="vx-gauge-read">
        <b className="vy-num">{Number.isFinite(score) ? score.toFixed(1) : '—'}</b>
        <span>of 100</span>
      </div>
    </div>
  );
}

/** Compact score history. Solid = observed so far, faint = rest of the recording. */
export function Spark({ series, index, red, width = 160, height = 40, level = 'green' }) {
  const values = series.map((r) => r.score);
  const max = Math.max(red * 1.4, ...values, 1);
  const x = (i) => (i / Math.max(1, values.length - 1)) * width;
  const y = (v) => height - 3 - (Math.max(0, v) / max) * (height - 6);
  const path = (list) => list.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  return (
    <svg className={`vx-spark vx-spark-${level}`} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" x2={width} y1={y(red)} y2={y(red)} className="vx-spark-thr" />
      <path d={path(values)} className="vx-spark-future" />
      <path d={path(values.slice(0, index + 1))} className="vx-spark-line" />
      <circle cx={x(index)} cy={y(values[index])} r="2.6" className="vx-spark-dot" />
    </svg>
  );
}
