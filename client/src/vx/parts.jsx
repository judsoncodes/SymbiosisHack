import { useEffect, useMemo, useState } from 'react';
import { RiskChip, Tooltip } from '../design/ui.jsx';
import { scoreFeatures, topFactors } from '../riskFeatures';
import { clock, fmt, model, SIGNAL_PLAIN, thresholds } from './data.js';
import Waveform from './Waveform.jsx';

export const levelWord = { green: 'stable', amber: 'on watch', red: 'at high risk' };
const join = (list) => (list.length < 2 ? list[0] ?? '' : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

/** "Why flagged" in plain clinical language, with the signals that pushed the score up or held it down. */
export function Explain({ row }) {
  const view = useMemo(() => {
    if (!row?.features) return null;
    const result = scoreFeatures(model, row.features);
    const ranked = Object.entries(result.contributions).sort((a, b) => b[1] - a[1]);
    const up = topFactors(result, row.features, 4);
    const down = ranked.filter(([, v]) => v < -0.02).slice(-2).reverse().map(([signal, v]) => ({ signal, weight: v }));
    const max = Math.max(0.1, ...up.map((f) => f.weight), ...down.map((f) => Math.abs(f.weight)));
    return { up, down, max };
  }, [row]);
  if (!view) return null;
  const { up, down, max } = view;
  const headline = row.level === 'green'
    ? 'Nothing is pushing this patient toward the alert lines.'
    : `Score ${fmt(row.score, 1)} is above the ${row.level === 'red' ? `high-risk line (${fmt(thresholds.red, 1)})` : `watch line (${fmt(thresholds.amber, 1)})`}.`;
  const because = !up.length ? 'No single signal stands out.'
    : row.level === 'green' ? `Largest small contributors: ${join(up.slice(0, 2).map((f) => f.label))}.`
    : `Mainly because ${join(up.slice(0, 2).map((f) => f.label))}.`;
  return (
    <section className="vx-explain" aria-labelledby="why-h">
      <p className="vy-eyebrow">Why flagged</p>
      <h3 id="why-h">{headline}</h3>
      <p className="vx-explain-lede">{because} {down.length > 0 && `Holding the score down: ${join(down.map((d) => SIGNAL_PLAIN[d.signal]))}.`}</p>
      <ul className="vx-contrib">
        {up.map((f) => (
          <li key={f.signal}>
            <span>{f.label}</span>
            <i className="up" style={{ '--w': f.weight / max }} />
          </li>
        ))}
        {down.map((f) => (
          <li key={f.signal}>
            <span>{SIGNAL_PLAIN[f.signal]} <em>(protective)</em></span>
            <i className="down" style={{ '--w': Math.abs(f.weight) / max }} />
          </li>
        ))}
      </ul>
      <p className="vx-explain-foot">
        <Tooltip text="Contributions are the model's per-signal attribution in log-odds. They describe what moved the score, not what caused the illness.">
          <button type="button" className="vx-link">How to read this</button>
        </Tooltip>
      </p>
    </section>
  );
}

/** The three ventilator traces with current values. Shapes are illustrative; values are the recorded minute. */
export function WaveStack({ row, paused }) {
  const params = { rr: row.rr, vt: row.vt, pip: row.pip ?? 20, peep: row.peep ?? 5 };
  return (
    <div className="vx-waves">
      <Waveform kind="pressure" params={params} color="var(--vy-wave-pressure)" label="Pressure" unit="cmH₂O" value={fmt(row.pip)} height={84} paused={paused} />
      <Waveform kind="flow" params={params} color="var(--vy-wave-flow)" label="Flow" unit="L/s" height={84} paused={paused} />
      <Waveform kind="volume" params={params} color="var(--vy-wave-volume)" label="Volume" unit="mL" value={fmt(row.vt)} height={84} paused={paused} />
      <p className="vx-wave-note">Trace shapes are modelled from each minute's rate, volume and pressure. The numbers are recorded values.</p>
    </div>
  );
}

const kindText = { amber: 'Entered watch range', red: 'Crossed high-risk line', event: 'Ventilatory event' };
export function Timeline({ events, acked, onAck, onJump, empty = 'No alarms yet.' }) {
  if (!events.length) return <p className="vx-tl-empty">{empty}</p>;
  return (
    <ol className="vx-tl">
      {events.map((e) => (
        <li key={e.id ?? `${e.minute}-${e.kind}`} className={`vx-tl-${e.kind} ${acked?.[e.id] ? 'done' : ''}`}>
          <div className="vx-tl-top">
            <RiskChip level={e.kind === 'event' ? 'red' : e.kind} label={e.kind === 'event' ? 'Event' : undefined} />
            <time className="vy-num">{clock(e.minute)}</time>
          </div>
          <p>{e.bed && <b>{e.bed} · </b>}{kindText[e.kind]}{e.kind !== 'event' && <> · score <span className="vy-num">{fmt(e.score, 1)}</span></>}</p>
          {e.factors?.length > 0 && <small>{e.factors.join(' + ')}</small>}
          <div className="vx-tl-actions">
            {onJump && <button type="button" className="vx-link" onClick={() => onJump(e)}>Go to</button>}
            {onAck && !acked?.[e.id] && <button type="button" className="vx-link" onClick={() => onAck(e.id)}>Acknowledge</button>}
            {acked?.[e.id] && <span>Acknowledged · {acked[e.id].by} · {acked[e.id].at}</span>}
          </div>
        </li>
      ))}
    </ol>
  );
}

const targets = [
  ['spo2', 'SpO₂', '%'], ['etco2', 'EtCO₂', 'mmHg'], ['vt', 'Tidal volume', 'mL'],
  ['rr', 'Breathing rate', '/min'], ['pip', 'Peak pressure', 'cmH₂O'], ['rsbi', 'RSBI', ''],
];
export function VitalTiles({ row }) {
  const lead = new Set((row.factors ?? []).map((f) => f.signal));
  return (
    <dl className="vx-vitals">
      {targets.map(([k, label, unit]) => (
        <div key={k} className={lead.has(k) ? `lead lead-${row.level}` : ''}>
          <dt>{label}</dt><dd className="vy-num">{fmt(row[k])}<small>{unit}</small></dd>
        </div>
      ))}
    </dl>
  );
}

/** All trends at once: one small chart per signal, drawn up to "now" with the rest of the recording faint. */
export function TrendGrid({ series, index, curves, amber, red }) {
  const W = 320; const H = 84; const pad = 6;
  return (
    <section className="vx-trends" aria-label="Trends">
      <div className="vx-trends-head"><h3>Trends</h3><span className="vy-hint">Solid line = recorded so far · faint = rest of recording</span></div>
      <div className="vx-trends-grid">
        {curves.map((c, k) => {
          const vals = series.map((r) => (Number.isFinite(r[c.id]) ? r[c.id] : null));
          const [lo, hi] = c.id === 'score' ? [0, Math.max(red * 1.4, ...vals.filter((v) => v != null))] : c.range;
          const x = (i) => pad + (i / Math.max(1, vals.length - 1)) * (W - pad * 2);
          const y = (v) => H - pad - ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (H - pad * 2);
          const path = (list, off = 0) => list.map((v, i) => (v == null ? '' : `${i + off === 0 || list[i - 1] == null ? 'M' : 'L'}${x(i + off).toFixed(1)} ${y(v).toFixed(1)}`)).join('');
          const now = vals[index];
          const past = vals.slice(0, index + 1);
          const area = past.length > 1 ? `${path(past)}L${x(index).toFixed(1)} ${H - pad}L${x(0).toFixed(1)} ${H - pad}Z` : '';
          const id = `tg-${c.id}`;
          return (
            <article key={c.id} className={`vx-trend-card ${k === 0 ? 'wide' : ''}`} style={{ '--c': c.color }}>
              <header><span>{c.label}</span><b className="vy-num">{now == null ? '—' : fmt(now, c.id === 'score' ? 1 : 0)}<small>{c.unit}</small></b></header>
              <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${c.label} trend`}>
                <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={c.color} stopOpacity="0.28" /><stop offset="1" stopColor={c.color} stopOpacity="0" /></linearGradient></defs>
                {c.id === 'score' && <>
                  <line x1="0" x2={W} y1={y(amber)} y2={y(amber)} className="vx-tr-thr vx-tr-amber" />
                  <line x1="0" x2={W} y1={y(red)} y2={y(red)} className="vx-tr-thr vx-tr-red" />
                </>}
                <path d={path(vals)} className="vx-tr-future" />
                {area && <path d={area} fill={`url(#${id})`} />}
                <path d={path(past)} className="vx-tr-line" />
                {now != null && <circle cx={x(index)} cy={y(now)} r="3.4" className="vx-tr-dot" />}
              </svg>
              {c.id === 'score' && <footer><i className="vx-tr-key vx-tr-amber" />watch {fmt(amber, 1)}<i className="vx-tr-key vx-tr-red" />high risk {fmt(red, 1)}</footer>}
            </article>
          );
        })}
      </div>
    </section>
  );
}

/** Every trend on one graph. Each line is scaled to its own range so the shapes can be compared; chips toggle lines. */
export function TrendOne({ series, index: fixed, curves, amber, red, eventMinute, alertMinute, animate = false, stepMs = 70 }) {
  const [off, setOff] = useState({});
  const [pos, setPos] = useState(0);
  const playing = animate;
  const last = series.length - 1;
  useEffect(() => {
    if (!playing) return undefined;
    let raf; let t0 = performance.now();
    const loop = (now) => {
      const p = ((now - t0) / stepMs); // fractional index, continuous
      if (p >= last + 14) t0 = now; // short hold at the end, then loop
      setPos(Math.min(last, Math.max(0, (now - t0) / stepMs)));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, last, stepMs]);
  const fpos = playing ? pos : fixed;
  const index = Math.floor(fpos);
  const frac = fpos - index;
  const W = 760; const H = 280; const L = 8; const R = 8; const T = 12; const B = 26;
  const scoreMax = Math.max(red * 1.4, ...series.map((r) => r.score ?? 0));
  const scale = (c, v) => {
    const [lo, hi] = c.id === 'score' ? [0, scoreMax] : c.range;
    return Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  };
  const n = series.length;
  const x = (i) => L + (i / Math.max(1, n - 1)) * (W - L - R);
  const y = (f) => T + (1 - f) * (H - T - B);
  const minuteX = (m) => x(Math.max(0, series.findIndex((r) => r.minute >= m)));
  const nx = Math.min(last, index + 1);
  const xf = x(index) + (x(nx) - x(index)) * frac;
  const lerp = (c) => { const a = series[index][c.id]; const b = series[nx][c.id]; return Number.isFinite(a) && Number.isFinite(b) ? a + (b - a) * frac : a; };
  const path = (c, to = n - 1) => series.slice(0, to + 1).map((r, i) => (Number.isFinite(r[c.id]) ? `${i && Number.isFinite(series[i - 1][c.id]) ? 'L' : 'M'}${x(i).toFixed(1)} ${y(scale(c, r[c.id])).toFixed(1)}` : '')).join('');
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(series[0].minute + f * (series.at(-1).minute - series[0].minute)));
  const score = curves[0];
  return (
    <div className="vx-one">
      <div className="vx-one-legend" role="group" aria-label="Show or hide lines">
        {curves.map((c) => (
          <button key={c.id} type="button" aria-pressed={!off[c.id]} style={{ '--c': c.color }} onClick={() => setOff((o) => ({ ...o, [c.id]: !o[c.id] }))}>
            <i />{c.label}
          </button>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="All trends on one graph. Risk score rises ahead of the recorded event.">
        {[0, 0.25, 0.5, 0.75, 1].map((f) => <line key={f} x1={L} x2={W - R} y1={y(f)} y2={y(f)} className="vx-one-grid" />)}
        <line x1={L} x2={W - R} y1={y(scale(score, amber))} y2={y(scale(score, amber))} className="vx-tr-thr vx-tr-amber" />
        <line x1={L} x2={W - R} y1={y(scale(score, red))} y2={y(scale(score, red))} className="vx-tr-thr vx-tr-red" />
        {alertMinute != null && <g><line x1={minuteX(alertMinute)} x2={minuteX(alertMinute)} y1={T} y2={H - B} className="vx-one-mark vx-one-alert" /><text x={minuteX(alertMinute) - 6} y={T + 10} textAnchor="end" className="vx-one-label">first alert</text></g>}
        {eventMinute != null && <g><line x1={minuteX(eventMinute)} x2={minuteX(eventMinute)} y1={T} y2={H - B} className="vx-one-mark vx-one-event" /><text x={minuteX(eventMinute) + 6} y={T + 10} className="vx-one-label">recorded event</text></g>}
        {curves.filter((c) => !off[c.id]).map((c) => (
          <g key={c.id} style={{ '--c': c.color }} className={c.id === 'score' ? 'vx-one-hero' : ''}>
            <path d={path(c)} className="vx-tr-future" />
            <path d={`${path(c, index)}${Number.isFinite(lerp(c)) ? `L${xf.toFixed(1)} ${y(scale(c, lerp(c))).toFixed(1)}` : ''}`} className="vx-tr-line" />
            {Number.isFinite(lerp(c)) && <circle cx={xf} cy={y(scale(c, lerp(c)))} r="3.6" className="vx-tr-dot" />}
          </g>
        ))}
        {playing && <g><line x1={xf} x2={xf} y1={T} y2={H - B} className="vx-one-now" /><text x={xf} y={H - 14} textAnchor={index > n * 0.85 ? 'end' : 'start'} dx={index > n * 0.85 ? -4 : 4} className="vx-one-label">minute {series[index].minute}</text></g>}
        {ticks.map((m, k) => <text key={k} x={x(series.findIndex((r) => r.minute >= m))} y={H - 6} textAnchor={k === 0 ? 'start' : k === 4 ? 'end' : 'middle'} className="vx-one-tick">{m} min</text>)}
      </svg>
      <p className="vx-one-note">Each line is scaled to its own range (risk score: 0 to {fmt(scoreMax, 0)}). Dashed lines mark the watch ({fmt(amber, 1)}) and high-risk ({fmt(red, 1)}) thresholds on the score.</p>
    </div>
  );
}
