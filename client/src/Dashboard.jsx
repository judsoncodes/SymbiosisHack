import { useEffect, useMemo, useRef, useState } from 'react';
import TrendChart from './TrendChart';
import LungsViz from './LungsViz';
import { AlertBanner, useAlertEngine } from './alertSystem';
import { ROOMS, useOperator } from './operatorStore';
import model from './generated/risk-model.json';
import replays from './generated/risk-replay.json';
import { fixed, formatClock, openingPosition } from './riskData';
import { publishWardStatus, scoredBed } from './wardStatus';

const levelText = { green: 'Stable', amber: 'Watch', red: 'High risk' };
const pillText = { green: 'Stable', amber: 'Watch', red: 'High' };
const curves = [
  { id: 'score', label: 'Risk score', unit: 'points', color: '#16a34a', range: [0, 30] },
  { id: 'spo2', label: 'SpO₂', unit: '%', color: '#2563eb', range: [85, 100] },
  { id: 'etco2', label: 'EtCO₂', unit: 'mmHg', color: '#7c3aed', range: [20, 60] },
  { id: 'vt', label: 'Tidal volume', unit: 'mL', color: '#0d9488', range: [150, 700] },
  { id: 'rr', label: 'Breathing rate', unit: 'breaths/min', color: '#dc2626', range: [6, 36] },
  { id: 'rsbi', label: 'RSBI', unit: 'min⁻¹/L', color: '#ca8a04', range: [0, 150] },
];
const params = [
  ['vt', 'Tidal volume', 'mL', 'Target 350–550'],
  ['rr', 'Resp. rate', '/min', 'Target 12–20'],
  ['pip', 'Peak pressure', 'cmH₂O', 'Target 10–25'],
  ['etco2', 'EtCO₂', 'mmHg', 'Target 35–45'],
  ['spo2', 'SpO₂', '%', 'Target 94–100'],
  ['rsbi', 'RSBI', 'min⁻¹/L', 'Target < 105'],
];
const rank = { green: 0, amber: 1, red: 2 };
const caseFor = (room) => replays.cases[Math.min(room.caseIndex, replays.cases.length - 1)];

function Sparkline({ series, index, level }) {
  const W = 120;
  const H = 34;
  const values = series.map((r) => r.score);
  const max = Math.max(model.thresholds.red * 1.4, ...values, 1);
  const x = (i) => (i / Math.max(1, values.length - 1)) * W;
  const y = (v) => H - 3 - (Math.max(0, v) / max) * (H - 6);
  const past = values.slice(0, index + 1).map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const future = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  return (
    <svg className={`spark spark-${level}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" x2={W} y1={y(model.thresholds.red)} y2={y(model.thresholds.red)} className="spark-threshold" />
      <path d={future} className="spark-future" />
      <path d={past} className="spark-line" />
      <circle cx={x(index)} cy={y(values[index])} r="2.6" className="spark-dot" />
    </svg>
  );
}

export default function Dashboard() {
  const operator = useOperator();
  const activeRoom = operator.activeRoom;
  const [elapsed, setElapsed] = useState(() => openingPosition(caseFor(ROOMS[0])) * 60);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(20);
  const [acked, setAcked] = useState({});
  const [flash, setFlash] = useState({});
  const prevLevels = useRef({});

  const beds = useMemo(() => ROOMS.map((room) => {
    const replay = caseFor(room);
    return { room, replay, scored: scoredBed(room) };
  }), []);
  const endSec = Math.max(...beds.map((b) => (b.scored.length - 1) * 60));
  const startSec = openingPosition(caseFor(ROOMS[0])) * 60;

  useEffect(() => {
    if (!playing) return undefined;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const dt = ((now - last) / 1000) * speed;
      last = now;
      setElapsed((current) => (current + dt >= endSec ? startSec : current + dt));
    }, 80);
    return () => window.clearInterval(timer);
  }, [playing, speed, endSec, startSec]);

  const state = beds.map((bed) => {
    const index = Math.min(Math.floor(elapsed / 60), bed.scored.length - 1);
    return { ...bed, index, row: bed.scored[index] };
  });
  const selected = state.find((b) => b.room.id === activeRoom.id) ?? state[0];
  const row = selected.row;

  const red = state.filter((b) => b.row.level === 'red');
  const amber = state.filter((b) => b.row.level === 'amber');
  const worst = [...state].sort((a, b) => b.row.score - a.row.score)[0];
  const meanScore = state.reduce((sum, b) => sum + b.row.score, 0) / state.length;

  const events = useMemo(() => {
    const list = [];
    state.forEach((bed) => {
      for (let i = 1; i <= bed.index; i += 1) {
        const prev = bed.scored[i - 1];
        const cur = bed.scored[i];
        if (rank[cur.level] > rank[prev.level]) {
          list.push({ id: `${bed.room.id}-${i}`, bed: bed.room.id, minute: cur.minute, level: cur.level, score: cur.score, factors: cur.factors.map((f) => f.label).join(' + ') });
        }
      }
    });
    return list.sort((a, b) => b.minute - a.minute).slice(0, 7);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.map((b) => b.index).join(',')]);

  // Flash a bed card whenever its level escalates.
  const levelKey = state.map((b) => `${b.room.id}:${b.row.level}`).join('|');
  useEffect(() => {
    const raised = [];
    state.forEach((b) => {
      const before = prevLevels.current[b.room.id];
      if (before && rank[b.row.level] > rank[before]) raised.push(b.room.id);
      prevLevels.current[b.room.id] = b.row.level;
    });
    if (!raised.length) return undefined;
    setFlash((f) => ({ ...f, ...Object.fromEntries(raised.map((id) => [id, Date.now()])) }));
    const timer = window.setTimeout(() => setFlash({}), 1800);
    return () => window.clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [levelKey]);

  const statusKey = state.map((b) => `${b.room.id}:${b.index}`).join('|');
  useEffect(() => {
    publishWardStatus(state.map((b) => ({ id: b.room.id, label: b.room.label, level: b.row.level, score: b.row.score })));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusKey]);

  const operatorName = operator.session?.operator?.name ?? 'Operator';
  const acknowledge = (ids) => setAcked((current) => {
    const stamp = new Date().toLocaleTimeString([], { hour12: false });
    const next = { ...current };
    ids.forEach((id) => { if (!next[id]) next[id] = { by: operatorName, at: stamp }; });
    return next;
  });
  const pending = events.filter((e) => !acked[e.id]);

  // Keyboard: 1-4 select bed, Space pause/resume, A acknowledge all.
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(e.target.tagName)) return;
      if (e.key >= '1' && e.key <= String(ROOMS.length)) operator.switchRoom(ROOMS[Number(e.key) - 1].id);
      else if (e.key === ' ') { e.preventDefault(); setPlaying((p) => !p); }
      else if (e.key.toLowerCase() === 'a') acknowledge(pending.map((x) => x.id));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const topLevel = red.length ? 'red' : amber.length ? 'amber' : 'green';
  const alertBed = red[0] ?? amber[0] ?? worst;
  const factorText = alertBed.row.factors?.length ? alertBed.row.factors.map((f) => f.label).join(' + ') : 'Elevated respiratory risk';
  const alertEngine = useAlertEngine(topLevel, `dash-${alertBed.room.id}-${topLevel}`, factorText);

  const multiSeries = useMemo(() => curves.map((c) => ({
    ...c, points: selected.scored.map((item) => ({ time: item.minute * 60000, value: item[c.id] ?? null })),
  })), [selected.room.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const tone = (label, key) => {
    const hit = row.factors?.some((f) => f.label.toLowerCase().includes(label.toLowerCase()) || f.label.toLowerCase().includes(key));
    return hit ? (row.level === 'red' ? 'crit' : 'warn') : '';
  };

  return (
    <main className="workspace dash" id="dashboard">
      <div className="page-heading">
        <div>
          <p className="source-label"><span className="status-dot dash-live" />Simulated replay · {beds.length} beds · {playing ? 'running' : 'paused'}</p>
          <h1>Ward dashboard</h1>
          <p>Every bed, every signal and every alarm in one place.</p>
        </div>
        <div className="dash-controls">
          <label>Speed
            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Simulation speed">
              <option value="1">1×</option><option value="10">10×</option><option value="20">20×</option><option value="60">60×</option>
            </select>
          </label>
          <button type="button" className="outline-button" onClick={() => setElapsed(startSec)}>Restart</button>
          <button type="button" className="play-button" onClick={() => setPlaying((p) => !p)}>{playing ? 'Pause' : 'Resume'}</button>
        </div>
      </div>

      <AlertBanner
        title={`${topLevel === 'red' ? 'HIGH RISK ALERT' : 'WATCH CLOSELY'} · ${alertBed.room.id} · ${fixed(alertBed.row.score, 1)} / 100`}
        detail={`${factorText}. Clinician review recommended.`}
        engine={alertEngine}
      />

      <section className="kpis" aria-label="Ward summary">
        <article className="kpi"><span>Beds monitored</span><strong>{beds.length}</strong><em>{state.length - red.length - amber.length} stable</em></article>
        <article className={`kpi ${red.length ? 'kpi-crit' : ''}`}><span>High-risk alarms</span><strong>{red.length}</strong><em>{amber.length} on watch</em></article>
        <article className={`kpi kpi-${worst.row.level}`}><span>Highest risk</span><strong>{worst.room.id}</strong><em>Score {fixed(worst.row.score, 1)} · red at {fixed(model.thresholds.red, 1)}</em></article>
        <article className="kpi"><span>Mean risk score</span><strong>{fixed(meanScore, 1)}</strong><em>Across {beds.length} beds</em></article>
        <article className="kpi"><span>Replay clock</span><strong className="mono">{formatClock(elapsed)}</strong><em>{speed}× speed</em></article>
      </section>

      <div className="dash-grid">
        <section className="dash-beds" aria-label="Beds">
          <h2 className="dash-h">Ward</h2>
          {state.map((bed) => (
            <button type="button" key={bed.room.id} onClick={() => operator.switchRoom(bed.room.id)}
              className={`bed bed-${bed.row.level} ${bed.room.id === selected.room.id ? 'bed-selected' : ''} ${flash[bed.room.id] ? 'bed-flash' : ''}`}
              aria-pressed={bed.room.id === selected.room.id}>
              <div className="bed-top">
                <div><strong>{bed.room.id}</strong><span>{bed.room.label.split('·')[1]?.trim()} · {bed.room.patientTag}</span></div>
                <b className="bed-score">{fixed(bed.row.score, 1)}</b>
              </div>
              <Sparkline series={bed.scored} index={bed.index} level={bed.row.level} />
              <div className="bed-vitals">
                <span>SpO₂ <b>{fixed(bed.row.spo2)}</b></span>
                <span>EtCO₂ <b>{fixed(bed.row.etco2)}</b></span>
                <span>RR <b>{fixed(bed.row.rr)}</b></span>
                <i className={`bed-pill bed-pill-${bed.row.level}`}>{pillText[bed.row.level]}</i>
              </div>
            </button>
          ))}
        </section>

        <LungsViz
          compact
          level={row.level}
          rate={row.rr}
          badge={`Selected bed · ${selected.room.id}`}
          title="Respiratory model"
          subtitle={selected.replay.title}
          chips={[
            { slot: 'a', label: 'Risk score', value: fixed(row.score, 1), unit: '/100', tone: row.level === 'red' ? 'crit' : row.level === 'amber' ? 'warn' : '' },
            { slot: 'b', label: 'SpO₂', value: fixed(row.spo2), unit: '%', tone: tone('SpO₂', 'spo2') },
            { slot: 'c', label: 'EtCO₂', value: fixed(row.etco2), unit: 'mmHg', tone: tone('EtCO₂', 'etco2') },
            { slot: 'd', label: 'Peak pressure', value: fixed(row.pip), unit: 'cmH₂O', tone: tone('Peak pressure', 'pip') },
          ]}
        />

        <section className="dash-alerts" aria-label="Alarm feed"><div className="dash-alerts-inner">
          <div className="dash-alerts-head"><h2 className="dash-h">Alarm feed</h2>{pending.length ? <button type="button" className="feed-ack-all" onClick={() => acknowledge(pending.map((x) => x.id))}>Acknowledge all ({pending.length})</button> : <span>All handled</span>}</div>
          <ol>
            {events.length === 0 && <li className="feed-empty">No alarms yet in this replay.</li>}
            {events.map((e) => (
              <li key={e.id} className={`feed feed-${e.level} ${acked[e.id] ? 'feed-acked' : ''}`}>
                <div className="feed-top"><strong>{e.bed}</strong><time>{formatClock(e.minute * 60)}</time>
                  {!acked[e.id] && <button type="button" className="feed-ack" onClick={() => acknowledge([e.id])}>Acknowledge</button>}
                </div>
                <p>{e.level === 'red' ? 'Crossed high-risk threshold' : 'Entered watch range'} · {fixed(e.score, 1)}</p>
                {e.factors && <small>{e.factors}</small>}
                {acked[e.id]
                  && <span className="feed-by">Acknowledged · {acked[e.id].by} · {acked[e.id].at}</span>}
              </li>
            ))}
          </ol>
        </div></section>
      </div>

      <div className="dash-lower">
        <section className="vent-panel" aria-label="Ventilator parameters">
          <header>
            <div><p>Ventilator parameters</p><h2>{selected.room.id} · {selected.room.patientTag}</h2></div>
            <span className={`vent-state vent-${row.level}`}>{levelText[row.level]}</span>
          </header>
          <div className="vent-grid">
            {params.map(([key, label, unit, target]) => (
              <div key={key} className={`vent-tile ${tone(label, key) ? `vent-tile-${tone(label, key)}` : ''}`}>
                <span>{label}</span>
                <strong>{fixed(row[key])}<small>{unit}</small></strong>
                <em>{target}</em>
              </div>
            ))}
          </div>
        </section>

        <section className="panel trend-panel dash-trend" aria-label="Signal trends">
          <div className="panel-heading">
            <div><h2>Signal trends · {selected.room.id}</h2><p>{selected.replay.title}</p></div>
            <div className="multi-legend">
              {curves.map((c) => (
                <span key={c.id} className="multi-legend-item"><span className="legend-dot" style={{ backgroundColor: c.color }} />{c.label}: <strong>{fixed(row[c.id], c.id === 'score' ? 1 : 0)}</strong></span>
              ))}
            </div>
          </div>
          <TrendChart multiSeries={multiSeries} unit="% of range" playbackTime={selected.scored[0].minute * 60000 + elapsed * 1000}
            events={[selected.replay.eventMinute].filter((m) => m != null && m * 60 <= elapsed).map((m) => m * 60000)} />
        </section>
      </div>

      <footer className="footer"><span className="kbd-hint"><kbd>1</kbd>–<kbd>4</kbd> select bed <kbd>Space</kbd> pause <kbd>A</kbd> acknowledge all</span><span>Recorded VitalDB cases replayed as simulated data. Not a medical device.</span></footer>
    </main>
  );
}
