import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import TrendChart from './TrendChart';
import LungsViz from './LungsViz';
import { AlertBanner, useAlertEngine } from './alertSystem';
import { LoginGate, OperatorProvider, useOperator } from './operatorStore';
import Header from './Header';
import { eventDetails, formatTime, illustrativeMotion, liveSeries, liveSnapshot, phases, scenarios } from './monitoring';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-sans/700.css';
import '@fontsource/ibm-plex-sans-condensed/600.css';
import '@fontsource/ibm-plex-sans-condensed/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import './styles.css';
import './workspace.css';
import './theme.css';

const VentilationLab = lazy(() => import('./VentilationLab'));
const RamicStudy = lazy(() => import('./RamicStudy'));
const ModelBReplay = lazy(() => import('./ModelBReplay'));
const RiskMonitor = lazy(() => import('./RiskMonitor'));
const Dashboard = lazy(() => import('./Dashboard'));
const Replay = lazy(() => import('./vx/Replay'));
const ModelCard = lazy(() => import('./vx/ModelCard'));
const Console = lazy(() => import('./vx/Console'));
const Landing = lazy(() => import('./vx/Landing'));


function currentView() {
  const hash = window.location.hash.slice(1);
  if (!hash) return 'home';
  return ['monitor', 'ventilation', 'icu', 'dashboard', 'dashboard-classic', 'live', 'replay', 'about'].includes(hash) ? hash : 'risk';
}

const apiUrl = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, '') || '/api';
const chartOptions = [
  { id: 'motion', label: 'Chest motion', color: '#16a34a' },
  { id: 'pulse', label: 'Pulse', color: '#2563eb' },
  { id: 'oxygen', label: 'SpO₂', color: '#0d9488' },
];
const benchChartOptions = [
  ...chartOptions,
  { id: 'flow', label: 'Flow', color: '#16a34a' },
  { id: 'pressure', label: 'Pressure', color: '#ca8a04' },
];
const defaultScenario = scenarios.find(({ id }) => id === 'stabilization_low_spo2');
const defaultPosition = defaultScenario.rows.at(-1).time;
const toneLabels = { attention: 'Attention', review: 'Review', signal: 'Signal issue' };

function useTelemetry(enabled, device) {
  const [response, setResponse] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!enabled) {
      setResponse(null);
      setError('');
      return;
    }
    const controller = new AbortController();
    let timer;
    const query = device ? `?device_id=${encodeURIComponent(device)}` : '';

    async function poll() {
      try {
        const result = await fetch(`${apiUrl}/readings${query}`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4500)]),
        });
        if (result.status === 404) throw new Error('Enable the bench receiver to start streaming.');
        if (!result.ok) throw new Error('The bench receiver returned an error.');
        const payload = await result.json();
        if (!Array.isArray(payload.samples) || !Array.isArray(payload.devices)) throw new Error('Unexpected receiver response.');
        if (controller.signal.aborted) return;
        setResponse(payload);
        setError('');
      } catch (failure) {
        if (controller.signal.aborted) return;
        setResponse(null);
        setError(failure instanceof TypeError ? 'Could not reach the bench receiver.' : failure.message);
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(poll, 1000);
      }
    }

    poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [enabled, device]);

  return { feed: !device || response?.device_id === device ? response : null, error };
}

function SignalCard({ icon, label, value, unit, detail, tone }) {
  return (
    <article className={`signal-card ${tone ? `signal-${tone}` : ''}`}>
      <div className="signal-title"><span className="signal-icon" aria-hidden="true">{icon}</span><h2>{label}</h2></div>
      <p className="signal-value">{value ?? '—'} {value != null && <span>{unit}</span>}</p>
      <p className="signal-detail">{detail}</p>
    </article>
  );
}

function AlertPanel({ events, acknowledged, onAcknowledge, onReview, live, hasFeed }) {
  const pending = events.filter((event) => !acknowledged.has(event.id)).length;
  return (
    <section className="panel alert-panel" aria-labelledby="alerts-heading">
      <div className="panel-heading">
        <div><h2 id="alerts-heading">{live ? 'Bench signal status' : 'Demo alerts'}</h2><p>{live ? 'Bench connection and sensor status' : 'Events in this replay'}</p></div>
        <span className={`pill ${pending ? 'pill-attention' : 'pill-neutral'}`}>{pending} {live ? 'open' : 'unreviewed'}</span>
      </div>
      <div className="alert-list" aria-live="polite">
        {events.length === 0 && (
          <div className="alert-empty">
            <span aria-hidden="true">{live && !hasFeed ? '·' : '✓'}</span>
            <strong>{live && !hasFeed ? 'Waiting for telemetry' : 'No alerts in this view'}</strong>
            <p>{live ? 'Connection and sensor issues appear here.' : 'Events appear as the replay reaches them.'}</p>
          </div>
        )}
        {events.map((event) => (
          <article className={`alert-card alert-${event.tone}`} key={event.id}>
            <div className="alert-meta"><span>{toneLabels[event.tone]}</span><time>{event.time == null ? 'Now' : formatTime(event.time)}</time></div>
            <h3>{event.title}</h3>
            <p>{event.description}</p>
            {!live && <div className="alert-actions">
              <button className="text-button" onClick={() => onReview(event.chart)}>View trend <span aria-hidden="true">↗</span></button>
              <button className="text-button muted" disabled={acknowledged.has(event.id)} onClick={() => onAcknowledge(event.id)}>
                {acknowledged.has(event.id) ? 'Reviewed' : 'Mark reviewed'}
              </button>
            </div>}
          </article>
        ))}
      </div>
    </section>
  );
}

function Monitor() {
  const [mode, setMode] = useState('demo');
  const live = mode === 'live';
  const [scenario, setScenario] = useState(defaultScenario);
  const [position, setPosition] = useState(defaultPosition);
  const [playbackStart, setPlaybackStart] = useState(null);
  const playing = playbackStart !== null;
  const [chart, setChart] = useState('motion');
  const availableCharts = live ? benchChartOptions : chartOptions;
  const [acknowledged, setAcknowledged] = useState(new Set());
  const [livePhase, setLivePhase] = useState('stabilization');
  const [device, setDevice] = useState('');
  const [axis, setAxis] = useState('gx_dps');
  const trendPanel = useRef(null);
  const { feed, error } = useTelemetry(live, device);
  const samples = feed?.samples;
  const snapshot = liveSnapshot(feed);
  const phaseId = live ? livePhase : scenario.phase;
  const phase = phases.find(({ id }) => id === phaseId);
  const end = scenario.rows.at(-1).time;

  useEffect(() => {
    if (playbackStart === null || live) return;
    const timer = window.setInterval(() => {
      const next = Math.min(Math.round(performance.now() - playbackStart), end);
      setPosition(next);
      if (next >= end) setPlaybackStart(null);
    }, 75);
    return () => window.clearInterval(timer);
  }, [playbackStart, live, end]);

  const replayEvents = useMemo(() => scenario.rows.filter(({ event }) => eventDetails[event])
    .map(({ event, time }) => {
      const [title, description, tone] = eventDetails[event];
      return {
        id: `${scenario.id}-${time}-${event}`,
        time, title, description, tone,
        chart: event.startsWith('spo2') || event.startsWith('ppg') ? 'oxygen'
          : event.startsWith('pulse') ? 'pulse' : 'motion',
      };
    }), [scenario]);

  const series = useMemo(() => {
    if (live) return liveSeries(samples ?? [], chart, axis);
    if (chart === 'motion') return { points: illustrativeMotion(scenario.rows), title: 'Chest motion', unit: 'relative units' };
    const title = chart === 'pulse' ? 'Pulse rate' : 'Estimated SpO₂';
    return {
      points: scenario.rows.map((row) => ({ time: row.time, value: row.ppg ? row[chart] : null })),
      title,
      unit: chart === 'pulse' ? 'bpm' : '%',
    };
  }, [axis, chart, live, samples, scenario]);

  const status = error ? 'Receiver unavailable' : !feed?.device_id ? 'Waiting for ESP32'
    : feed.age_ms >= 6000 ? 'Stream paused' : 'Receiving data';
  const connected = live && status === 'Receiving data';
  const replayRow = scenario.rows.findLast(({ time }) => time <= position);
  const readings = live ? snapshot : replayRow;
  const events = live ? [] : replayEvents.filter(({ time }) => time <= position);
  if (live && error) {
    events.push({ id: 'receiver', title: 'Receiver unavailable', description: error, tone: 'signal' });
  } else if (live && feed?.device_id && !connected) {
    events.push({ id: 'stream', title: 'ESP32 stream paused', description: 'The receiver has not seen a recent packet.', tone: 'signal' });
  } else if (connected) {
    if (!snapshot.imu) events.push({ id: 'imu', title: 'Motion signal unavailable', description: 'Check the MPU‑6500 feed and its validity flag.', tone: 'signal' });
    if (!snapshot.ppg) events.push({ id: 'ppg', title: 'Pulse ox signal unavailable', description: 'Check the MAX30102 feed and finger contact.', tone: 'signal' });
  }

  function chooseScenario(next) {
    setScenario(next);
    setPosition(next.rows.at(-1).time);
    setPlaybackStart(null);
    setAcknowledged(new Set());
  }

  function togglePlayback() {
    if (playing) {
      setPlaybackStart(null);
      return;
    }
    if (position >= end) {
      setPosition(0);
      setAcknowledged(new Set());
    }
    setPlaybackStart(performance.now() - (position >= end ? 0 : position));
  }

  const oxygenAlert = events.some((event) => event.id.includes('spo2_below'));
  const pulseAlert = events.some((event) => event.id.includes('pulse_above') || event.id.includes('pulse_below'));
  const rateAlert = events.some((event) => event.id.includes('rr_above'));
  const usable = Number(readings.imu) + Number(readings.ppg);
  const liveUnitNote = chart === 'motion' ? 'Measured motion' : 'Sensor readings';

  const unreviewedEvents = events.filter((event) => !acknowledged.has(event.id));
  const hasCritical = unreviewedEvents.some((event) => event.tone === 'attention');
  const hasWarning = unreviewedEvents.some((event) => event.tone === 'review' || event.tone === 'signal');
  const monitorLevel = hasCritical ? 'red' : hasWarning ? 'amber' : 'green';
  const latestEvent = unreviewedEvents.at(-1);
  const alertEngine = useAlertEngine(
    monitorLevel,
    `${mode}-${scenario.id}-${unreviewedEvents.map((e) => e.id).join(',')}`,
    latestEvent?.title || 'Bedside monitor event'
  );

  return (
      <main className="workspace" id="monitor">
        <div className="page-heading">
          <div>
            <p className={`source-label ${connected ? 'source-connected' : ''}`}><span className="status-dot" />{live ? status : 'Simulated data'}</p>
            <h1>Respiratory monitor</h1>
            <p>Chest motion, pulse, and oxygen saturation at a glance.</p>
          </div>
          <div className="segment source-switch" aria-label="Data source">
            <button aria-pressed={!live} onClick={() => {
              if (chart === 'flow' || chart === 'pressure') setChart('motion');
              setMode('demo');
            }}>Demo replay</button>
            <button aria-pressed={live} onClick={() => { setPlaybackStart(null); setMode('live'); }}>Bench telemetry</button>
          </div>
        </div>

        <AlertBanner
          title={latestEvent ? `DEMO · ${latestEvent.title}` : 'Demo alerts'}
          detail={latestEvent?.description}
          engine={alertEngine}
        />

        <LungsViz
          level={monitorLevel}
          rate={readings.rate}
          badge={live ? 'Bench feed' : 'Simulated data'}
          title="Lung status · 3D model"
          subtitle="Lung motion follows the breathing rate; tissue tint follows the current alert level. Drag to rotate, scroll to zoom."
          chips={[
            { slot: 'insp', label: 'Breathing rate', value: readings.rate ?? '—', unit: '/min', tone: rateAlert ? 'crit' : '' },
            { slot: 'exp', label: 'Pulse', value: readings.pulse ?? '—', unit: 'bpm', tone: pulseAlert ? 'crit' : '' },
            { slot: 'lungL', label: 'SpO₂', value: readings.oxygen ?? '—', unit: '%', tone: oxygenAlert ? 'crit' : '' },
            { slot: 'lungR', label: 'Sensors', value: `${usable}/2`, unit: 'live', tone: usable < 2 ? 'warn' : '' },
          ]}
        />

        <section className="phase-panel" aria-labelledby="phase-heading">
          <h2 id="phase-heading">Care phase</h2>
          <div className="phase-options">
            {phases.map((item) => (
              <button key={item.id} aria-pressed={item.id === phaseId} onClick={() => {
                if (item.id === phaseId) return;
                if (live) setLivePhase(item.id);
                else chooseScenario(scenarios.find(({ phase: id }) => id === item.id));
              }}><span className="status-dot" />{item.name}</button>
            ))}
          </div>
          <p>{live ? 'Selected manually for the bench feed' : phase.rates}</p>
        </section>

        <section className="signal-grid" aria-label="Current readings">
          <SignalCard icon="∿" label="Breathing rate" value={readings.rate} unit="breaths/min"
            detail={readings.rate == null ? 'No usable rate estimate' : 'Estimated from chest motion'} tone={rateAlert ? 'attention' : ''} />
          <SignalCard icon="♡" label="Pulse rate" value={readings.pulse} unit="bpm"
            detail={readings.pulse == null ? 'No usable pulse estimate' : 'MAX30102 · Optical pulse'} tone={pulseAlert ? 'attention' : ''} />
          <SignalCard icon="◌" label="Estimated SpO₂" value={readings.oxygen} unit="%"
            detail={readings.oxygen == null ? 'No usable oxygen estimate' : oxygenAlert ? 'Below demo range' : 'MAX30102 · Oxygen saturation'} tone={oxygenAlert ? 'attention' : ''} />
          <SignalCard icon="◈" label="Sensor signals" value={`${usable}/2`}
            detail={usable === 2 ? 'Motion and pulse ox available' : 'Motion and pulse ox status'} tone={usable < 2 ? 'signal-issue' : ''} />
        </section>

        <div className="detail-grid">
          <section className="panel trend-panel" aria-labelledby="trend-heading" ref={trendPanel}>
            <div className="panel-heading trend-heading">
              <div><h2 id="trend-heading">Signal trends</h2><p>{live ? 'ESP32 capture time' : 'Selected replay window'}</p></div>
              <div className="segment chart-switch" aria-label="Chart signal">
                {availableCharts.map((option) => <button key={option.id} aria-pressed={chart === option.id}
                  onClick={() => setChart(option.id)}>{option.label}</button>)}
              </div>
            </div>
            <div className="chart-label"><span className="legend-dot" style={{ backgroundColor: availableCharts.find(({ id }) => id === chart).color }} />
              <span>{series.title} <span className="chart-unit">({series.unit})</span></span>
              <span className="chart-note">{live ? liveUnitNote : chart === 'motion' ? 'Illustrative trace' : 'Simulated readings'}</span>
            </div>
            <TrendChart {...series} color={availableCharts.find(({ id }) => id === chart).color}
              playbackTime={live ? undefined : position}
              events={events.filter((event) => event.chart === chart).map(({ time }) => time)} />
            {live ? (
              <div className="panel-controls">
                <label>Device <select value={device || feed?.device_id || ''} disabled={!feed?.devices.length} onChange={(event) => setDevice(event.target.value)}>
                  {!feed?.devices.length && <option value="">{device || 'Waiting for device'}</option>}
                  {feed?.devices.map((id) => <option key={id} value={id}>{id}</option>)}
                </select></label>
                {chart === 'motion' && series.unit === '°/s' && <label>Gyro axis <select value={axis} onChange={(event) => setAxis(event.target.value)}>
                  <option value="gx_dps">X</option><option value="gy_dps">Y</option><option value="gz_dps">Z</option>
                </select></label>}
              </div>
            ) : (
              <div className="panel-controls">
                <label className="scenario-select">Scenario <select value={scenario.id} onChange={(event) => {
                  chooseScenario(scenarios.find(({ id }) => id === event.target.value));
                }}>
                  {scenarios.filter(({ phase: id }) => id === phaseId)
                    .map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select></label>
                <button className="play-button" onClick={togglePlayback}>{playing ? 'Pause' : position >= end ? 'Replay' : 'Play'}</button>
                <label className="playhead">
                  <span className="sr-only">Replay position</span>
                  <input type="range" min="0" max={end} step="50" value={Math.round(position / 50) * 50} onChange={(event) => {
                    setPlaybackStart(null);
                    setPosition(Number(event.target.value));
                  }} />
                  <span>{formatTime(position)} / {formatTime(end)}</span>
                </label>
              </div>
            )}
          </section>

          <AlertPanel events={events} acknowledged={acknowledged} onAcknowledge={(id) => {
            setAcknowledged((previous) => new Set([...previous, id]));
          }} onReview={(signal) => {
            setChart(signal);
            trendPanel.current?.scrollIntoView({ block: 'nearest' });
          }} live={live} hasFeed={Boolean(feed?.device_id)} />
        </div>

        {live && (
          <section className="panel live-panel" aria-labelledby="details-heading">
            <div><h2 id="details-heading">Bench feed details</h2><p>Bench packets show measurements and signal availability. The simulated replay shows demo alerts.</p></div>
            <dl>
              <div><dt>Ambient pressure</dt><dd>{snapshot.environment?.ambient_pressure_hpa != null ? `${snapshot.environment.ambient_pressure_hpa} hPa` : '—'}</dd></div>
              <div><dt>Sensor temperature</dt><dd>{snapshot.environment?.sensor_temp_c != null ? `${snapshot.environment.sensor_temp_c} °C` : '—'}</dd></div>
              <div><dt>Bench pressure</dt><dd>{snapshot.pressure?.pressure_cmh2o != null ? `${snapshot.pressure.pressure_cmh2o} cmH₂O` : '—'}</dd></div>
            </dl>
          </section>
        )}
        <footer className="footer"><span>VYRA · Ventilator Yield &amp; Risk Alert-System</span><span>Simulated and bench data only</span></footer>
      </main>
  );
}

function VyraWatermark() {
  return (
    <svg className="vyra-watermark" viewBox="0 0 400 400" fill="none" aria-hidden="true">
      {/* Outer pointy shield */}
      <path
        d="M200 368 L62 288 L52 108 L200 58 L348 108 L338 288 Z"
        stroke="currentColor"
        strokeWidth="6"
        strokeLinejoin="miter"
      />
      <path
        d="M200 344 L84 276 L76 122 L200 78 L324 122 L316 276 Z"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinejoin="miter"
      />
      {/* Central trachea & signal antenna */}
      <line x1="200" y1="88" x2="200" y2="178" stroke="currentColor" strokeWidth="8" strokeLinecap="square" />
      <circle cx="200" cy="84" r="10" fill="currentColor" />
      <path d="M174 64 C162 76 162 94 174 106" stroke="currentColor" strokeWidth="5" />
      <path d="M156 50 C138 70 138 100 156 120" stroke="currentColor" strokeWidth="5" />
      <path d="M226 64 C238 76 238 94 226 106" stroke="currentColor" strokeWidth="5" />
      <path d="M244 50 C262 70 262 100 244 120" stroke="currentColor" strokeWidth="5" />
      {/* Lungs */}
      <path d="M196 178 L168 206 L154 268 L112 252 L116 176 L168 158 Z" stroke="currentColor" strokeWidth="4" strokeLinejoin="miter" />
      <path d="M204 178 L232 206 L246 268 L288 252 L284 176 L232 158 Z" stroke="currentColor" strokeWidth="4" strokeLinejoin="miter" />
      {/* Pointy V-wings */}
      <path d="M40 124 L132 184 L200 278 L268 184 L360 124 L344 166 L274 206 L200 314 L126 206 L56 166 Z" fill="currentColor" fillOpacity="0.45" stroke="currentColor" strokeWidth="4" strokeLinejoin="miter" />
      <path d="M64 178 L138 220 L200 302 L262 220 L336 178 L322 206 L268 238 L200 328 L132 238 L78 206 Z" stroke="currentColor" strokeWidth="3.5" strokeLinejoin="miter" />
    </svg>
  );
}

function ViewSkeleton() {
  return (
    <main className="workspace skeleton-view" role="status" aria-label="Loading view">
      <div className="sk sk-title" /><div className="sk sk-sub" />
      <div className="sk-row">{[0, 1, 2, 3].map((i) => <div key={i} className="sk sk-card" />)}</div>
      <div className="sk sk-panel" />
      <div className="sk-row sk-row-2"><div className="sk sk-panel-sm" /><div className="sk sk-panel-sm" /></div>
    </main>
  );
}

function AppShell() {
  const { session } = useOperator();
  const [view, setView] = useState(currentView);

  useEffect(() => {
    const update = () => {
      setView(currentView());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);

  return <div className="app-shell">
    <Header view={view} />
    <div className="workspace-stage">
      <VyraWatermark />
      <Suspense fallback={<ViewSkeleton />}>
        {view === 'home' && <Landing />}
        {view === 'live' && <RiskMonitor />}
        {view === 'replay' && <Replay />}
        {view === 'about' && <ModelCard />}
        {!['home', 'live', 'replay', 'about'].includes(view) && !session && <LoginGate />}
        {session && view === 'dashboard' && <Console />}
        {session && view === 'dashboard-classic' && <Dashboard />}
        {session && view === 'risk' && <ModelBReplay />}
        {session && view === 'icu' && <RamicStudy />}
        {session && view === 'monitor' && <Monitor />}
        {session && view === 'ventilation' && <VentilationLab />}
      </Suspense>
    </div>
  </div>;
}

createRoot(document.getElementById('root')).render(
  <OperatorProvider>
    <AppShell />
  </OperatorProvider>
);
