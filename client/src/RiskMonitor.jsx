import { useEffect, useMemo, useRef, useState } from 'react';
import TrendChart from './TrendChart';
import LungsViz from './LungsViz';
import { HeroPipes } from './VentPipes';
import { SIGNALS } from './riskFeatures';
import { fixed, percent, openingPosition, formatClock, scoreReplay } from './riskData';
import { AlertBanner, useAlertEngine } from './alertSystem';
import { ROOMS, useOperator } from './operatorStore';
import model from './generated/risk-model.json';
import replays from './generated/risk-replay.json';

const apiUrl = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, '') || '/api';
const levelText = { green: 'Low risk', amber: 'Watch closely', red: 'High risk', unknown: 'Waiting for data' };
const curves = [
  { id: 'all', label: 'All signals', unit: '% of range', color: '#16181a' },
  { id: 'score', label: 'Risk score', unit: 'points', color: '#16a34a', range: [0, 30] },
  { id: 'spo2', label: 'SpO₂', unit: '%', color: '#2563eb', range: [85, 100] },
  { id: 'etco2', label: 'EtCO₂', unit: 'mmHg', color: '#7c3aed', range: [20, 60] },
  { id: 'vt', label: 'Tidal volume', unit: 'mL', color: '#0d9488', range: [150, 700] },
  { id: 'rr', label: 'Breathing rate', unit: 'breaths/min', color: '#dc2626', range: [6, 36] },
  { id: 'rsbi', label: 'RSBI', unit: 'min⁻¹/L', color: '#ca8a04', range: [0, 150] },
];
const readings = [
  ['spo2', 'SpO₂', 85, 100, 'Target 94–100%'],
  ['etco2', 'EtCO₂', 20, 60, 'Target 35–45 mmHg'],
  ['vt', 'Tidal volume', 150, 700, 'Target 350–550 mL'],
  ['rr', 'Breathing rate', 6, 36, 'Target 12–20 /min'],
  ['rsbi', 'RSBI', 0, 150, 'Target < 105'],
  ['pip', 'Peak pressure', 5, 40, 'Target 10–25 cmH₂O'],
];

/** Smoothly tweens a number toward its latest value. */
function CountUp({ value, digits = 0, duration = 700 }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (!Number.isFinite(value)) { setShown(value); from.current = value; return undefined; }
    const start = Number.isFinite(from.current) ? from.current : 0;
    const t0 = performance.now();
    let frame;
    const tick = (now) => {
      const k = Math.min(1, (now - t0) / duration);
      const eased = 1 - (1 - k) ** 3;
      const next = start + (value - start) * eased;
      from.current = next;
      setShown(next);
      if (k < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);
  return fixed(shown, digits);
}

function Hero({ metrics, beds, level }) {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-copy">
        <p className="hero-eyebrow"><span aria-hidden="true" />Ventilator Yield &amp; Risk Alert-System</p>
        <h1 id="hero-title">Early warning for<br />ventilatory failure</h1>
        <p className="hero-lede">
          VYRA follows SpO₂, EtCO₂, tidal volume, breathing rate and airway pressure for every bed, scores deterioration
          minute by minute, and raises an alarm before the event in recorded cases.
        </p>
        <div className="hero-actions">
          <a className="btn btn-primary" href="#lung-view" onClick={(e) => { e.preventDefault(); document.getElementById('lung-view')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>View 3D lung model</a>
          <a className="btn btn-ghost" href="/#monitor">Open bedside monitor</a>
        </div>
        <dl className="hero-facts">
          <div><dt>Beds monitored</dt><dd>{beds}</dd></div>
          <div><dt>Median lead time</dt><dd>{fixed(metrics.medianLeadMinutes)} min</dd></div>
          <div><dt>Held-out ROC AUC</dt><dd>{fixed(metrics.rocAuc, 3)}</dd></div>
        </dl>
      </div>
      <div className={`hero-art hero-${level}`} aria-hidden="true">
        <HeroPipes />
        <img src="/vyra-mark.png" alt="" />
      </div>
      <p className="hero-note">Retrospective research prototype. Not a medical device.</p>
    </section>
  );
}

function formatLiveWallClock(baseMs, elapsedSec) {
  const d = new Date(baseMs + elapsedSec * 1000);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

function useLiveRisk(enabled) {
  const [state, setState] = useState({ data: null, error: '' });
  useEffect(() => {
    if (!enabled) return undefined;
    let timer;
    const controller = new AbortController();
    async function poll() {
      try {
        const response = await fetch(`${apiUrl}/risk`, { signal: controller.signal });
        if (response.status === 404) throw new Error('Enable the bench receiver (ENABLE_BENCH_TELEMETRY=true).');
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Risk endpoint error.');
        setState({ data, error: '' });
      } catch (error) {
        if (!controller.signal.aborted) setState({ data: null, error: error instanceof TypeError ? 'Could not reach the API.' : error.message });
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(poll, 2000);
      }
    }
    poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [enabled]);
  return state;
}

function ScoreCard({ score, level, factors, rule, redThreshold }) {
  const clamped = Number.isFinite(score) ? Math.max(0, Math.min(100, (score / Math.max(redThreshold * 1.6, 15)) * 100)) : 0;
  return (
    <article className={`risk-score risk-${level}`}>
      <div className="risk-card-heading">
        <h2>Risk score</h2>
        <span className="risk-level"><span className="risk-light" aria-hidden="true" />{levelText[level]}</span>
      </div>
      <p className="risk-number"><CountUp value={score} digits={1} /><span>/ 100</span></p>
      {score != null && (
        <div className="risk-meter-wrap" aria-hidden="true">
          <div className="risk-meter-track">
            <span className="risk-zone-green" />
            <span className="risk-zone-yellow" />
            <span className="risk-zone-red" />
            <span className="risk-meter-pin" style={{ left: `${clamped}%` }} />
          </div>
          <div className="risk-meter-labels">
            <span>Safe</span>
            <span>Watch</span>
            <span>Red ≥ {fixed(redThreshold, 1)}</span>
          </div>
        </div>
      )}
      {score != null && <p className="risk-factors">{factors?.length ? factors.join(' + ') : 'No leading signal change'}</p>}
      {rule != null && <p className="risk-rule"><span>Rule baseline</span><strong>{Math.round(rule)} / 100</strong></p>}
    </article>
  );
}

export default function RiskMonitor() {
  const operatorCtx = useOperator();
  const [demoRoom, setDemoRoom] = useState(ROOMS[0]);
  const activeRoom = operatorCtx?.session ? operatorCtx.activeRoom : demoRoom;
  const [mode, setMode] = useState('replay');
  const [replayIndex, setReplayIndex] = useState(() => Math.min(activeRoom.caseIndex, replays.cases.length - 1));
  const [elapsedSec, setElapsedSec] = useState(() => openingPosition(replays.cases[Math.min(activeRoom.caseIndex, replays.cases.length - 1)]) * 60);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(20);
  const [clockBaseMs] = useState(() => Date.now() - openingPosition(replays.cases[0]) * 60000);
  const [chart, setChart] = useState('all');
  const live = mode === 'live';
  const { data: liveData, error } = useLiveRisk(live);

  useEffect(() => {
    const idx = Math.min(activeRoom.caseIndex, replays.cases.length - 1);
    setReplayIndex(idx);
    setElapsedSec(openingPosition(replays.cases[idx]) * 60);
    setPlaying(false);
  }, [activeRoom]);

  const wardSummaries = useMemo(() => ROOMS.map((room) => {
    const c = replays.cases[Math.min(room.caseIndex, replays.cases.length - 1)];
    const s = scoreReplay(c);
    const sampleRow = s[openingPosition(c)];
    return { ...room, score: sampleRow.score, level: sampleRow.level, title: c.title };
  }), []);

  const replay = replays.cases[replayIndex];
  const scored = useMemo(() => scoreReplay(replay), [replay]);
  const end = scored.length - 1;
  const maxSec = end * 60;

  useEffect(() => {
    if (!playing) return undefined;
    let lastTick = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const dtSec = ((now - lastTick) / 1000) * speed;
      lastTick = now;
      setElapsedSec((current) => {
        const next = current + dtSec;
        if (next >= maxSec) { setPlaying(false); return maxSec; }
        return next;
      });
    }, 60);
    return () => window.clearInterval(timer);
  }, [playing, maxSec, speed]);

  const position = Math.min(Math.floor(elapsedSec / 60), end);
  const row = scored[position];
  const firstAlert = scored.find((item, index) => index > 0 && item.score >= model.thresholds.red
    && scored[index - 1].score >= model.thresholds.red);
  const onset = replay.eventMinute;

  let view;
  if (live) {
    const latest = liveData?.latest ?? {};
    view = {
      score: liveData?.score, level: liveData?.level ?? 'unknown', factors: liveData?.factors, rule: liveData?.rule_score,
      values: { ...latest, rsbi: latest.rr && latest.vt ? latest.rr / (latest.vt / 1000) : null },
      series: (liveData?.history ?? []).map((point) => ({ time: point.minute * 60000, value: chart === 'score' ? point.score : null })),
      events: [],
    };
  } else {
    const activeChartId = chart === 'all' ? 'score' : chart;
    view = {
      score: row.score, level: row.level, factors: row.factors.map(({ label }) => label), rule: row.rule,
      values: row,
      series: scored.map((item) => ({ time: item.minute * 60000, value: item[activeChartId] ?? null })),
      events: [firstAlert?.minute, onset].filter((minute) => minute != null && minute <= row.minute).map((minute) => minute * 60000),
    };
  }

  const curve = curves.find(({ id }) => id === chart) || curves[0];
  const scoreCeiling = Math.min(100, 5 * Math.ceil(Math.max(5, model.thresholds.red, ...view.series.map(({ value }) => value ?? 0)) / 5));
  const multiSeries = useMemo(() => {
    if (live || chart !== 'all') return null;
    return curves.filter((c) => c.id !== 'all').map((c) => ({
      ...c,
      points: scored.map((item) => ({ time: item.minute * 60000, value: item[c.id] ?? null })),
    }));
  }, [live, chart, scored]);

  const metrics = model.metrics.model;
  const rule = model.metrics.rule;

  const alertKey = `${mode}-${activeRoom.id}-${replayIndex}-${view.level}`;
  const factorText = view.factors?.length ? view.factors.join(' + ') : 'Elevated respiratory risk';
  const alertEngine = useAlertEngine(view.level, alertKey, factorText);
  const alertTitle = view.level === 'red'
    ? `HIGH RISK ALERT · ${activeRoom.id} · ${fixed(view.score, 1)} / 100`
    : `WATCH CLOSELY · ${activeRoom.id} · ${fixed(view.score, 1)} / 100`;

  const factorTone = (label, signal) => {
    const hit = view.factors?.some((f) => f.toLowerCase().includes(label.toLowerCase()) || f.toLowerCase().includes(signal));
    return hit ? (view.level === 'red' ? 'crit' : view.level === 'amber' ? 'warn' : '') : '';
  };
  const chipValue = (signal, digits = 0) => fixed(view.values?.[signal], digits);
  const chips = [
    { slot: 'insp', label: 'Tidal volume', value: chipValue('vt'), unit: 'mL', tone: factorTone('Tidal volume', 'vt') },
    { slot: 'exp', label: 'RSBI', value: chipValue('rsbi'), unit: 'min⁻¹/L', tone: factorTone('RSBI', 'rsbi') },
    { slot: 'airway', label: 'Peak pressure', value: chipValue('pip'), unit: 'cmH₂O', tone: factorTone('Peak pressure', 'pip') },
    { slot: 'lungL', label: 'SpO₂', value: chipValue('spo2'), unit: '%', tone: factorTone('SpO₂', 'spo2') },
    { slot: 'lungR', label: 'EtCO₂', value: chipValue('etco2'), unit: 'mmHg', tone: factorTone('EtCO₂', 'etco2') },
    { slot: 'extra', label: 'Risk score', value: fixed(view.score, 1), unit: '/100', tone: view.level === 'red' ? 'crit' : view.level === 'amber' ? 'warn' : '' },
  ];
  const heroStats = [
    { label: 'ROC AUC', value: fixed(metrics.rocAuc, 3), note: `Rule score ${fixed(rule.rocAuc, 3)}` },
    { label: 'Events flagged early', value: percent(metrics.eventSensitivity), note: `${metrics.eventsWarned} of ${metrics.events} events` },
    { label: 'Median lead time', value: `${fixed(metrics.medianLeadMinutes)} min`, note: 'Before the recorded event' },
    { label: 'Held-out cases', value: model.split.test.cases.toLocaleString(), note: `${model.split.test.positiveWindows.toLocaleString()} positive minutes` },
  ];

  return (
    <main className="workspace risk-workspace" id="risk">
      <Hero metrics={metrics} beds={ROOMS.length} level={view.level} />
      <div className="page-heading">
        <div>
          <p className={`source-label ${live && liveData?.device_id ? 'source-connected' : ''}`}><span className="status-dot" />
            {live ? (error || (liveData?.device_id ? `Live · ${liveData.device_id}` : 'Waiting for ESP32')) : `${activeRoom.label} · VitalDB Recording`}</p>
          <h2>Ventilatory failure risk</h2>
          <p>Respiratory trends and experimental risk scoring.</p>
        </div>
        <div className="segment source-switch" aria-label="Data source">
          <button aria-pressed={!live} onClick={() => setMode('replay')}>Recorded replay</button>
          <button aria-pressed={live} onClick={() => { setPlaying(false); setMode('live'); }}>Live feed</button>
        </div>
      </div>

      {!live && (
        <section className="ward-strip" aria-label="Ward beds">
          {wardSummaries.map((room) => {
            const isSelected = room.id === activeRoom.id;
            const currentScore = isSelected ? view.score : room.score;
            const currentLevel = isSelected ? view.level : room.level;
            return (
              <button
                type="button"
                key={room.id}
                className={`ward-bed ward-bed-${currentLevel} ${isSelected ? 'ward-bed-active' : ''}`}
                onClick={() => {
                  if (operatorCtx?.session) operatorCtx.switchRoom(room.id);
                  else setDemoRoom(ROOMS.find(({ id }) => id === room.id));
                }}
              >
                <div className="ward-bed-top">
                  <strong>{room.id}</strong>
                  <span className="ward-bed-score">{fixed(currentScore, 1)}</span>
                </div>
                <span className="ward-bed-sub">{room.label.split('·')[1]?.trim()} · {room.patientTag}</span>
              </button>
            );
          })}
        </section>
      )}

      <AlertBanner
        title={alertTitle}
        detail={`${factorText} — immediate clinician review recommended`}
        engine={alertEngine}
      />

      <LungsViz
        id="lung-view"
        level={view.level}
        rate={view.values?.rr}
        chips={chips}
        stats={heroStats}
        badge={live ? 'Live respiratory model' : `Respiratory model · ${activeRoom.id}`}
        title="Lung status · 3D model"
        subtitle="Lung motion follows the breathing rate; tissue tint follows the current alert level. Drag to rotate, scroll to zoom."
      />

      <div className="risk-top">
        <ScoreCard score={view.score} level={view.level} factors={view.factors} rule={view.rule} redThreshold={model.thresholds.red} />
        <section className="panel measurements" aria-labelledby="measurements-heading">
          <div className="measurements-heading">
            <h2 id="measurements-heading">Measurements</h2>
            <span>{live ? 'Latest minute median' : `${formatLiveWallClock(clockBaseMs, elapsedSec)} · ${formatClock(elapsedSec)}`}</span>
          </div>
          <dl className="risk-signals">
            {readings.map(([signal, label, minRange, maxRange, targetText]) => {
              const val = view.values?.[signal];
              const isFactor = view.factors?.some((f) => f.toLowerCase().includes(label.toLowerCase()) || f.toLowerCase().includes(signal));
              const readingTone = isFactor && view.level === 'red' ? 'risk-reading-crit'
                : isFactor && view.level === 'amber' ? 'risk-reading-warn' : '';
              const badgeClass = readingTone === 'risk-reading-crit' ? 'vital-crit'
                : readingTone === 'risk-reading-warn' ? 'vital-warn' : 'vital-ok';
              const badgeText = readingTone === 'risk-reading-crit' ? 'ALERT'
                : readingTone === 'risk-reading-warn' ? 'WATCH' : 'OK';
              const fillPct = Number.isFinite(val)
                ? Math.max(6, Math.min(100, ((val - minRange) / (maxRange - minRange)) * 100))
                : 0;
              return (
                <div className={`risk-reading ${readingTone}`} key={signal}>
                  <div className="risk-reading-top">
                    <dt>{label}</dt>
                    {Number.isFinite(val) && <span className={`vital-badge ${badgeClass}`}>{badgeText}</span>}
                  </div>
                  <dd><CountUp value={val} />{Number.isFinite(val)
                    && <span>{SIGNALS[signal]?.[0] ?? 'min⁻¹/L'}</span>}</dd>
                  <div className="vital-meter" aria-hidden="true">
                    <div className="vital-meter-fill" style={{ width: `${fillPct}%` }} />
                  </div>
                  <div className="vital-range"><span>{targetText}</span></div>
                </div>
              );
            })}
          </dl>
        </section>
      </div>

      <div className="risk-detail-grid">
        <section className="panel trend-panel risk-trend" aria-labelledby="risk-trends-heading">
          <div className="panel-heading trend-heading">
            <div><h2 id="risk-trends-heading">Trends</h2><p>{live ? 'Latest 60 minutes' : replay.title}</p></div>
            <div className="segment chart-switch" aria-label="Chart signal">
              {curves.map((option) => <button key={option.id} aria-pressed={chart === option.id} onClick={() => setChart(option.id)}>{option.label}</button>)}
            </div>
          </div>
          <div className="chart-label">
            {chart === 'all' && !live ? (
              <div className="multi-legend">
                {curves.filter((c) => c.id !== 'all').map((c) => {
                  const currentVal = row[c.id];
                  return (
                    <span key={c.id} className="multi-legend-item">
                      <span className="legend-dot" style={{ backgroundColor: c.color }} />
                      <span>{c.label}:</span>
                      <strong>{fixed(currentVal, c.id === 'score' ? 1 : 0)}</strong>
                    </span>
                  );
                })}
              </div>
            ) : (
              <>
                <span className="legend-dot" style={{ backgroundColor: curve.color }} />
                {curve.label} <span className="chart-unit">({curve.unit})</span>
                {chart === 'score' && <span className="chart-note">Red threshold {fixed(model.thresholds.red, 2)}</span>}
              </>
            )}
          </div>
          <TrendChart
            points={view.series}
            multiSeries={multiSeries}
            unit={curve.unit}
            color={curve.color}
            title={curve.label}
            bounds={chart === 'score' ? [0, scoreCeiling] : undefined}
            threshold={chart === 'score' ? model.thresholds.red : undefined}
            playbackTime={live ? undefined : scored[0].minute * 60000 + elapsedSec * 1000}
            events={view.events}
            fill={chart === 'score'}
          />
          {!live && (
            <div className="panel-controls">
              <label className="scenario-select">Case <select aria-label="Case" value={replayIndex} onChange={(event) => {
                const index = Number(event.target.value);
                setReplayIndex(index); setElapsedSec(openingPosition(replays.cases[index]) * 60); setPlaying(false);
              }}>{replays.cases.map((item, index) => <option key={item.id} value={index}>{item.title}</option>)}</select></label>
              <div className="lab-play-buttons">
                <button className="outline-button" onClick={() => { setElapsedSec(0); setPlaying(false); }}>Restart</button>
                <button className="play-button" onClick={() => {
                  if (elapsedSec >= maxSec) setElapsedSec(0);
                  setPlaying(!playing);
                }}>{playing ? 'Pause' : elapsedSec >= maxSec ? 'Replay' : 'Play'}</button>
              </div>
              <label>Speed
                <select aria-label="Clock speed" value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
                  <option value="1">1× (Real clock)</option>
                  <option value="10">10×</option>
                  <option value="20">20× (Video demo)</option>
                  <option value="60">60×</option>
                </select>
              </label>
              <label className="playhead"><span className="sr-only">Replay position</span>
                <input type="range" min="0" max={maxSec} step="1" value={Math.floor(elapsedSec)} onChange={(event) => { setPlaying(false); setElapsedSec(Number(event.target.value)); }} />
                <span>{formatClock(elapsedSec)} / {formatClock(maxSec)}</span>
              </label>
            </div>
          )}
        </section>

        <section className="panel risk-metrics" aria-labelledby="risk-evaluation-heading">
          <div className="panel-heading"><div><h2 id="risk-evaluation-heading">Held-out results</h2>
            <p>{model.split.test.cases.toLocaleString()} surgical cases · {model.split.test.positiveWindows.toLocaleString()} positive minutes</p></div></div>
          <table>
            <thead><tr><th /><th>Model</th><th>Rule score</th></tr></thead>
            <tbody>
              <tr>
                <th>ROC AUC</th>
                <td><div className="metric-bar-cell"><span>{fixed(metrics.rocAuc, 3)}</span><div className="metric-bar-track"><div className="metric-bar-fill" style={{ width: `${metrics.rocAuc * 100}%` }} /></div></div></td>
                <td><div className="metric-bar-cell"><span>{fixed(rule.rocAuc, 3)}</span><div className="metric-bar-track"><div className="metric-bar-fill metric-bar-rule" style={{ width: `${rule.rocAuc * 100}%` }} /></div></div></td>
              </tr>
              <tr>
                <th>Average precision</th>
                <td><div className="metric-bar-cell"><span>{fixed(metrics.averagePrecision, 3)}</span><div className="metric-bar-track"><div className="metric-bar-fill" style={{ width: `${Math.min(100, metrics.averagePrecision * 500)}%` }} /></div></div></td>
                <td><div className="metric-bar-cell"><span>{fixed(rule.averagePrecision, 3)}</span><div className="metric-bar-track"><div className="metric-bar-fill metric-bar-rule" style={{ width: `${Math.min(100, rule.averagePrecision * 500)}%` }} /></div></div></td>
              </tr>
              <tr>
                <th>Events flagged early</th>
                <td><div className="metric-bar-cell"><span>{metrics.eventsWarned} / {metrics.events} ({percent(metrics.eventSensitivity)})</span><div className="metric-bar-track"><div className="metric-bar-fill" style={{ width: `${metrics.eventSensitivity * 100}%` }} /></div></div></td>
                <td><div className="metric-bar-cell"><span>{rule.eventsWarned} / {rule.events} ({percent(rule.eventSensitivity)})</span><div className="metric-bar-track"><div className="metric-bar-fill metric-bar-rule" style={{ width: `${rule.eventSensitivity * 100}%` }} /></div></div></td>
              </tr>
              <tr><th>Median lead time</th><td>{fixed(metrics.medianLeadMinutes)} min</td><td>{fixed(rule.medianLeadMinutes)} min</td></tr>
              <tr><th>False alerts per patient-day</th><td>{fixed(metrics.falseAlertsPerPatientDay, 1)}</td><td>{fixed(rule.falseAlertsPerPatientDay, 1)}</td></tr>
            </tbody>
          </table>
          <div className="risk-note">
            <p>{model.outcome}.</p>
            <p>Trained on {model.split.train.cases.toLocaleString()} surgical cases. Early stopping kept {model.training.bestRound.toLocaleString()} of up to {model.training.maxRounds.toLocaleString()} boosting rounds.</p>
            <p>Single-centre retrospective study. Research use only.</p>
          </div>
        </section>
      </div>

      {alertEngine.auditLog.length > 0 && (
        <section className="panel audit-panel" aria-label="Operator alert log">
          <div className="panel-heading">
            <div><h2>Alert &amp; Operator Audit Log</h2><p>Real-time record of alerts dispatched and clinician acknowledgments</p></div>
          </div>
          <ul className="audit-list">
            {alertEngine.auditLog.map((entry) => (
              <li key={entry.id} className={`audit-item audit-${entry.level.toLowerCase()}`}>
                <span className="audit-time">{entry.time}</span>
                <span className="audit-badge">{entry.level}</span>
                <strong>{entry.room}</strong>
                <span>{entry.action} by {entry.operator}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
