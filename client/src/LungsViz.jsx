import { Component, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { breathCurve } from './breath';

const LungsScene = lazy(() => import('./LungsScene'));

const levelMeta = {
  green: { tone: 'ok', label: 'Stable' },
  amber: { tone: 'warn', label: 'Watch' },
  red: { tone: 'crit', label: 'Critical' },
  unknown: { tone: 'idle', label: 'No data' },
};
const traceColor = { ok: '#34d399', warn: '#fbbf24', crit: '#f87171', idle: '#94a3b8' };

function webglAvailable() {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

class SceneBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function Unavailable({ message }) {
  return (
    <div className="vz-unavailable" role="status">
      <strong>3D view unavailable</strong>
      <p>{message}</p>
    </div>
  );
}

/** Rolling airway-pressure trace driven by the same breath clock as the 3D model. */
function Trace({ phaseRef, tone }) {
  const canvas = useRef(null);
  const toneRef = useRef(tone);
  toneRef.current = tone;

  useEffect(() => {
    const el = canvas.current;
    const ctx = el.getContext('2d');
    const WINDOW_MS = 12000;
    const samples = [];
    let frame;
    let width = 0;
    let height = 0;
    const resize = () => {
      const ratio = window.devicePixelRatio || 1;
      width = el.clientWidth;
      height = el.clientHeight;
      el.width = Math.round(width * ratio);
      el.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);

    const draw = (now) => {
      const p = phaseRef.current % 1;
      // Pressure-like waveform: rapid rise during inspiration, plateau, exponential fall.
      const v = p < 0.38 ? 0.18 + 0.82 * breathCurve(p) ** 0.85 : 0.18 + 0.82 * breathCurve(p) ** 1.6;
      samples.push([now, v]);
      while (samples.length && now - samples[0][0] > WINDOW_MS) samples.shift();
      ctx.clearRect(0, 0, width, height);

      ctx.strokeStyle = 'rgba(148,163,184,0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < 4; i += 1) { const y = Math.round((height * i) / 4) + 0.5; ctx.moveTo(0, y); ctx.lineTo(width, y); }
      for (let i = 1; i < 12; i += 1) { const x = Math.round((width * i) / 12) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, height); }
      ctx.stroke();

      ctx.strokeStyle = traceColor[toneRef.current] ?? traceColor.idle;
      ctx.lineWidth = 1.75;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      samples.forEach(([t, value], index) => {
        const x = width - ((now - t) / WINDOW_MS) * width;
        const y = height - 6 - value * (height - 14);
        if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [phaseRef]);

  return <canvas ref={canvas} className="vz-trace-canvas" aria-hidden="true" />;
}

/**
 * Respiratory digital twin: a 3D anatomical lung model that breathes at the supplied rate,
 * tinted by the current alert level, with a synchronised pressure trace and a readout panel.
 */
export default function LungsViz({ id, compact = false, level = 'unknown', rate, chips = [], title, subtitle, stats = [], badge, children }) {
  const meta = levelMeta[level] ?? levelMeta.unknown;
  const safeRate = Number.isFinite(rate) && rate > 3 ? Math.min(rate, 40) : 14;
  const [showLungs, setShowLungs] = useState(true);
  const [showAirways, setShowAirways] = useState(true);
  const [showCircuit, setShowCircuit] = useState(true);
  const [autoRotate, setAutoRotate] = useState(() => !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const [viewKey, setViewKey] = useState(0);
  const [preset, setPreset] = useState(null);
  const [supported] = useState(webglAvailable);

  const phaseRef = useRef(0);
  const rateRef = useRef(safeRate);
  rateRef.current = safeRate;
  const phaseLabel = useRef(null);

  // One shared breath clock for the 3D model, the trace and the phase label.
  useEffect(() => {
    let last = performance.now();
    let shown = '';
    let smooth = rateRef.current;
    let frame;
    const tick = (now) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      smooth += (rateRef.current - smooth) * Math.min(1, dt * 1.5);
      phaseRef.current = (phaseRef.current + (dt * smooth) / 60) % 1;
      const next = phaseRef.current < 0.38 ? 'Inspiration' : 'Expiration';
      if (next !== shown && phaseLabel.current) { shown = next; phaseLabel.current.textContent = next; }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <section id={id} className={`vz vz-${meta.tone} ${compact ? 'vz-compact' : ''}`} aria-label="Respiratory 3D view">
      <header className="vz-head">
        <div key={`${badge}|${title}`} className="vz-swap">
          <p className="vz-eyebrow">{badge}</p>
          <h2>{title}</h2>
          {subtitle && <p className="vz-sub">{subtitle}</p>}
        </div>
        <span className="vz-state"><span aria-hidden="true" />{meta.label}</span>
      </header>

      <div className="vz-toolbar" role="toolbar" aria-label="3D view controls">
        <div className="vz-seg" role="group" aria-label="Layers">
          <button type="button" aria-pressed={showLungs} onClick={() => setShowLungs((v) => !v)}>Lung tissue</button>
          <button type="button" aria-pressed={showAirways} onClick={() => setShowAirways((v) => !v)}>Airways</button>
          <button type="button" aria-pressed={showCircuit} onClick={() => setShowCircuit((v) => !v)}>Circuit</button>
        </div>
        <div className="vz-seg" role="group" aria-label="Camera views">
          {[['front', 'Front'], ['left', 'Left'], ['right', 'Right'], ['back', 'Back']].map(([name, label]) => (
            <button key={name} type="button" onClick={() => { setAutoRotate(false); setPreset({ name, n: Date.now() }); }}>{label}</button>
          ))}
        </div>
        <div className="vz-seg vz-seg-end" role="group" aria-label="View options">
          <button type="button" aria-pressed={autoRotate} onClick={() => setAutoRotate((v) => !v)}>Auto-rotate</button>
          <button type="button" onClick={() => { setPreset(null); setViewKey((v) => v + 1); }}>Reset</button>
        </div>
      </div>

      <div className="vz-body">
        <div className="vz-viewport">
          {supported ? (
            <SceneBoundary fallback={<Unavailable message="The 3D model could not be loaded. Readings are unaffected." />}>
              <Suspense fallback={<div className="vz-loading" role="status"><div className="vz-lung-skeleton" aria-hidden="true"><i /><i /></div><p>Loading anatomical model</p><div className="vz-bar" aria-hidden="true"><span /></div></div>}>
                <LungsScene phaseRef={phaseRef} level={level} showLungs={showLungs} showAirways={showAirways} showCircuit={showCircuit}
                  autoRotate={autoRotate} controlsKey={viewKey} preset={preset} />
              </Suspense>
            </SceneBoundary>
          ) : <Unavailable message="WebGL is not available in this browser. Readings are unaffected." />}

          <div className="vz-hud vz-hud-tl">
            <span>Respiratory rate</span>
            <strong>{safeRate.toFixed(0)}<small>/min</small></strong>
            <em ref={phaseLabel}>Inspiration</em>
          </div>

          <div className="vz-trace">
            <span>Airway pressure · simulated breath cycle</span>
            <Trace phaseRef={phaseRef} tone={meta.tone} />
          </div>
        </div>

        <dl className="vz-readouts" key={badge}>
          {chips.map((chip) => (
            <div key={chip.slot} className={`vz-readout ${chip.tone ? `vz-readout-${chip.tone}` : ''}`}>
              <dt>{chip.label}</dt>
              <dd>{chip.value}<small>{chip.unit}</small></dd>
            </div>
          ))}
        </dl>
      </div>

      {stats.length > 0 && (
        <dl className="vz-stats">
          {stats.map((stat) => (
            <div key={stat.label}>
              <dt>{stat.label}</dt>
              <dd>{stat.value}</dd>
              {stat.note && <span>{stat.note}</span>}
            </div>
          ))}
        </dl>
      )}
      {children}
      <p className="vz-footnote">
        Lung model: Human Reference Atlas “Lung, Male” v1.3 (NIH 3D), CC BY 4.0, decimated. Motion is animated from the displayed rate. Not a medical device.
      </p>
    </section>
  );
}
