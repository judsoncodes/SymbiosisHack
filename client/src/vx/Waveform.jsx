import { useEffect, useRef } from 'react';
import { breathCurve } from '../breath';

const INSP = 0.38;

/**
 * Illustrative ventilator waveforms synthesised from minute-level values (RR, Vt, PIP, PEEP).
 * The source data holds one reading per minute, so the shape within a breath is modelled, not recorded.
 */
export function sampleBreath(kind, phase, { vt = 450, pip = 20, peep = 5 }) {
  const p = ((phase % 1) + 1) % 1;
  const volume = vt * breathCurve(p);
  if (kind === 'volume') return volume;
  const e = 0.0025;
  const dv = (breathCurve(Math.min(1, p + e)) - breathCurve(Math.max(0, p - e))) / (2 * e);
  if (kind === 'flow') return (dv * vt) / 1000 * 0.9; // L/s-ish, sign follows direction
  const inspiring = p < INSP ? Math.min(1, p / 0.05) : Math.max(0, 1 - (p - INSP) / 0.04);
  return peep + (pip - peep) * (0.55 * (volume / vt) + 0.45 * inspiring);
}

const RANGE = {
  pressure: (o) => [Math.min(o.peep ?? 5, 5) - 2, Math.max(o.pip ?? 20, 20) + 4],
  flow: () => [-1.6, 1.6],
  volume: (o) => [0, Math.max(o.vt ?? 450, 400) * 1.15],
};

/**
 * Sweeping trace on a canvas. `params` may change every render without restarting the sweep.
 * With reduced motion it draws one static cycle instead of animating.
 */
export default function Waveform({ kind, params, color, height = 120, seconds = 8, paused = false, label, unit, value, className }) {
  const canvas = useRef(null);
  const live = useRef(params);
  const pausedRef = useRef(paused);
  live.current = params;
  pausedRef.current = paused;

  useEffect(() => {
    const el = canvas.current;
    const ctx = el.getContext('2d');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let W = 0; let H = 0; let frame; let last = performance.now();
    let t = 0; let phase = 0; let lastX = 0; let lastY = null; let stroke = color;

    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      W = el.clientWidth; H = el.clientHeight;
      el.width = W * dpr; el.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      lastY = null; lastX = 0; t = 0;
      stroke = getComputedStyle(el).getPropertyValue('--wave').trim() || color;
    };
    const yOf = (v) => {
      const [lo, hi] = RANGE[kind](live.current);
      return H - 6 - ((v - lo) / (hi - lo)) * (H - 12);
    };
    const drawTo = (x, y) => {
      ctx.strokeStyle = stroke; ctx.lineWidth = 1.8; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(lastX, lastY ?? y); ctx.lineTo(x, y); ctx.stroke();
      lastX = x; lastY = y;
    };
    const rate = () => Math.max(4, Math.min(40, live.current.rr ?? 14)) / 60;

    const stepTo = (dt) => {
      const px = W / seconds;
      const steps = Math.max(1, Math.ceil((dt * px) / 1.5));
      for (let i = 0; i < steps; i += 1) {
        const d = dt / steps;
        t += d; phase += d * rate();
        let x = (t % seconds) * px;
        if (x < lastX - 2) { ctx.clearRect(0, 0, W, H); lastY = null; lastX = 0; stroke = getComputedStyle(el).getPropertyValue('--wave').trim() || color; }
        x = Math.max(x, 0);
        drawTo(x, yOf(sampleBreath(kind, phase, live.current)));
      }
      ctx.clearRect(lastX + 2, 0, 18, H); // leading gap, like a bedside monitor
    };

    const tick = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!pausedRef.current) stepTo(dt);
      frame = requestAnimationFrame(tick);
    };

    // Pre-draw most of one sweep so the trace is visible immediately, even while paused.
    const prefill = (share) => { const n = Math.ceil(seconds * share * 60); for (let i = 0; i < n; i += 1) stepTo((seconds * share) / n); };
    const ro = new ResizeObserver(() => { resize(); prefill(reduce ? 0.97 : 0.6); });
    ro.observe(el);
    resize();
    prefill(reduce ? 0.97 : 0.6);
    if (!reduce) frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); ro.disconnect(); };
  }, [kind, seconds, color]);

  return (
    <figure className={`vx-wave ${className ?? ''}`} style={{ '--wave': color }}>
      <figcaption>
        <span className="vx-wave-label">{label}</span>
        {value != null && <span className="vx-wave-value vy-num">{value}<small>{unit}</small></span>}
      </figcaption>
      <canvas ref={canvas} style={{ height }} role="img" aria-label={`${label} waveform, illustrative`} />
    </figure>
  );
}
