import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertBanner, useAlertEngine } from '../alertSystem';
import { ROOMS, useOperator } from '../operatorStore';
import replays from '../generated/risk-replay.json';
import { openingPosition } from '../riskData';
import { publishWardStatus, scoredBed } from '../wardStatus';
import { Button, RiskChip, riskLabel, useToast } from '../design/ui.jsx';
import Gauge, { Spark } from './Gauge.jsx';
import { Explain, Timeline, TrendGrid, VitalTiles, WaveStack } from './parts.jsx';
import { fmt, thresholds, clock, WARMUP } from './data.js';
import VxPage from './VxPage.jsx';

const rank = { green: 0, amber: 1, red: 2 };
const caseFor = (room) => replays.cases[Math.min(room.caseIndex, replays.cases.length - 1)];
const curves = [
  { id: 'score', label: 'Risk score', unit: 'points', color: '#2dd4bf', range: [0, 30] },
  { id: 'spo2', label: 'SpO₂', unit: '%', color: '#6cb6ff', range: [85, 100] },
  { id: 'etco2', label: 'EtCO₂', unit: 'mmHg', color: '#a78bfa', range: [20, 60] },
  { id: 'vt', label: 'Tidal volume', unit: 'mL', color: '#f472b6', range: [150, 700] },
  { id: 'rr', label: 'Breathing rate', unit: 'breaths/min', color: '#fbbf24', range: [6, 36] },
];

function ConsoleInner() {
  const operator = useOperator();
  const toast = useToast();
  const [elapsed, setElapsed] = useState(() => openingPosition(caseFor(ROOMS[0])) * 60);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(20);
  const [acked, setAcked] = useState({});
  const prev = useRef({});

  const beds = useMemo(() => ROOMS.map((room) => ({ room, replay: caseFor(room), scored: scoredBed(room) })), []);
  const endSec = Math.max(...beds.map((b) => (b.scored.length - 1) * 60));
  const startSec = openingPosition(caseFor(ROOMS[0])) * 60;

  useEffect(() => {
    if (!playing) return undefined;
    let last = performance.now();
    const t = window.setInterval(() => {
      const now = performance.now();
      const dt = ((now - last) / 1000) * speed;
      last = now;
      setElapsed((c) => (c + dt >= endSec ? startSec : c + dt));
    }, 80);
    return () => window.clearInterval(t);
  }, [playing, speed, endSec, startSec]);

  const state = beds.map((b) => {
    const index = Math.min(Math.floor(elapsed / 60), b.scored.length - 1);
    return { ...b, index, row: b.scored[index] };
  });
  const ranked = [...state].sort((a, b) => rank[b.row.level] - rank[a.row.level] || b.row.score - a.row.score);
  const selected = state.find((b) => b.room.id === operator.activeRoom.id) ?? state[0];
  const row = selected.row;
  const reds = state.filter((b) => b.row.level === 'red');
  const ambers = state.filter((b) => b.row.level === 'amber');
  const topLevel = reds.length ? 'red' : ambers.length ? 'amber' : 'green';
  const alertBed = reds[0] ?? ambers[0] ?? ranked[0];
  const factorText = alertBed.row.factors?.map((f) => f.label).join(' + ') || 'Elevated respiratory risk';
  const engine = useAlertEngine(topLevel, `vx-${alertBed.room.id}-${topLevel}`, factorText);

  const events = useMemo(() => {
    const list = [];
    state.forEach((bed) => {
      for (let i = WARMUP + 1; i <= bed.index; i += 1) {
        const a = bed.scored[i - 1]; const c = bed.scored[i];
        if (rank[c.level] > rank[a.level]) list.push({ id: `${bed.room.id}-${i}`, bed: bed.room.id, minute: c.minute, kind: c.level, score: c.score, factors: c.factors.map((f) => f.label) });
      }
    });
    return list.sort((a, b) => b.minute - a.minute).slice(0, 8);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.map((b) => b.index).join(',')]);

  const levelKey = state.map((b) => `${b.room.id}:${b.row.level}`).join('|');
  useEffect(() => {
    state.forEach((b) => {
      const before = prev.current[b.room.id];
      if (before && rank[b.row.level] > rank[before]) {
        toast({ tone: b.row.level === 'red' ? 'error' : 'warning', title: `${b.room.id} ${b.row.level === 'red' ? 'high risk' : 'on watch'}`, body: b.row.factors.map((f) => f.label).join(' + ') || undefined });
      }
      prev.current[b.room.id] = b.row.level;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [levelKey]);

  const statusKey = state.map((b) => `${b.room.id}:${b.index}`).join('|');
  useEffect(() => {
    publishWardStatus(state.map((b) => ({ id: b.room.id, label: b.room.label, level: b.row.level, score: b.row.score })));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusKey]);

  const operatorName = operator.session?.operator?.name ?? 'Operator';
  const ack = (ids) => setAcked((cur) => {
    const at = new Date().toLocaleTimeString([], { hour12: false });
    const next = { ...cur };
    ids.forEach((id) => { if (!next[id]) next[id] = { by: operatorName, at }; });
    return next;
  });
  const pending = events.filter((e) => !acked[e.id]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(e.target.tagName)) return;
      if (e.key >= '1' && e.key <= String(ROOMS.length)) operator.switchRoom(ROOMS[Number(e.key) - 1].id);
      else if (e.key === ' ') { e.preventDefault(); setPlaying((p) => !p); }
      else if (e.key.toLowerCase() === 'a') ack(pending.map((x) => x.id));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="cx">
      <header className="cx-head">
        <div>
          <p className="vy-eyebrow">Ward console · simulated replay</p>
          <h1>Ward</h1>
        </div>
        <dl className="cx-kpis">
          <div><dt>High risk</dt><dd className={`vy-num ${reds.length ? 'hot' : ''}`}>{reds.length}</dd></div>
          <div><dt>On watch</dt><dd className="vy-num">{ambers.length}</dd></div>
          <div><dt>Stable</dt><dd className="vy-num">{state.length - reds.length - ambers.length}</dd></div>
          <div><dt>Replay clock</dt><dd className="vy-num">{clock(Math.floor(elapsed / 60))}</dd></div>
        </dl>
        <div className="cx-ctl">
          <label className="vy-label" htmlFor="cx-speed">Speed</label>
          <select id="cx-speed" className="vy-input cx-select" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
            {[1, 10, 20, 60].map((s) => <option key={s} value={s}>{s}×</option>)}
          </select>
          <Button size="sm" onClick={() => setElapsed(startSec)}>Restart</Button>
          <Button size="sm" variant="primary" onClick={() => setPlaying((p) => !p)}>{playing ? 'Pause' : 'Resume'}</Button>
        </div>
      </header>

      <div className="cx-alert"><AlertBanner
        title={`${topLevel === 'red' ? 'HIGH RISK' : 'WATCH'} · ${alertBed.room.id} · ${fmt(alertBed.row.score, 1)} / 100`}
        detail={`${factorText}. Clinician review recommended.`} engine={engine} /></div>

      <div className="cx-grid">
        <nav className="cx-beds" aria-label="Beds ranked by risk">
          <p className="vy-eyebrow">Ranked by risk</p>
          {ranked.map((b, i) => (
            <button key={b.room.id} type="button" aria-pressed={b.room.id === selected.room.id}
              className={`cx-bed cx-bed-${b.row.level}`} onClick={() => operator.switchRoom(b.room.id)}>
              <span className="cx-rank vy-num">{i + 1}</span>
              <span className="cx-bed-main">
                <b>{b.room.id}</b><small>{b.room.label.split('·')[1]?.trim()} · {b.room.patientTag}</small>
                <Spark series={b.scored} index={b.index} red={thresholds.red} width={150} height={30} level={b.row.level} />
              </span>
              <span className="cx-bed-side"><b className="vy-num">{fmt(b.row.score, 1)}</b><RiskChip level={b.row.level} /></span>
            </button>
          ))}
          <p className="cx-hint"><kbd>1</kbd>–<kbd>{ROOMS.length}</kbd> select · <kbd>Space</kbd> pause · <kbd>A</kbd> acknowledge</p>
        </nav>

        <main className="cx-detail" aria-label={`Patient detail ${selected.room.id}`}>
          <div className="cx-detail-head">
            <div><p className="vy-eyebrow">{selected.room.label}</p><h2>{selected.room.patientTag} <span>· {selected.replay.title.replace(/\s·.*/, '')}</span></h2></div>
            <RiskChip level={row.level} />
          </div>
          <div className="cx-hero">
            <Gauge score={row.score} amber={thresholds.amber} red={thresholds.red} level={row.level} size={190} />
            <div className="cx-hero-side">
              <p className="cx-state">This bed is <b>{riskLabel[row.level].toLowerCase()}</b>.</p>
              <VitalTiles row={row} />
            </div>
          </div>
          <WaveStack row={row} paused={!playing} />
          <TrendGrid series={selected.scored} index={selected.index} curves={curves} amber={thresholds.amber} red={thresholds.red} />
        </main>

        <aside className="cx-side" aria-label="Alarms and explanation">
          <Explain row={row} />
          <section className="cx-alarms" aria-labelledby="al-h">
            <div className="cx-alarms-head">
              <h3 id="al-h">Alarm timeline</h3>
              {pending.length > 0 ? <Button size="sm" onClick={() => ack(pending.map((x) => x.id))}>Acknowledge all ({pending.length})</Button> : <span className="vy-hint">All handled</span>}
            </div>
            <Timeline events={events} acked={acked} onAck={(id) => ack([id])} empty="No alarms yet in this replay." />
          </section>
        </aside>
      </div>
    </div>
  );
}

export default function Console() {
  return <VxPage><ConsoleInner /></VxPage>;
}
