// 0 → 1 → 0 breath curve: ~38% inspiration, passive exhalation. Shared by the 3D model and the trace.
export function breathCurve(p) {
  const ease = (x) => x * x * (3 - 2 * x);
  if (p < 0.38) return ease(p / 0.38);
  return 1 - ease(Math.min(1, (p - 0.38) / 0.62));
}
