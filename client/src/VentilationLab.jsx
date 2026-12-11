import { useEffect, useMemo, useRef, useState } from 'react';
import TrendChart from './TrendChart';
import { AlertBanner, useAlertEngine } from './alertSystem';
import { formatTime } from './monitoring';
import model from './generated/ventilation-model.json';
import {
  alertThreshold, breathFeatures, demoScenarios, extractBreaths, firstAlert, observedChange,
  parseWaveformCsv, scoreBreaths, simulateRun,
} from './ventilation';

const demoSeed = 910423;
const options = [
  { id: 'flow', name: 'Flow', title: 'Airflow', unit: 'L/min', color: '#16a34a' },
  { id: 'pressure', name: 'Pressure', title: 'Airway pressure', unit: 'cmH₂O', color: '#2563eb' },
  { id: 'oxygen', name: 'SpO₂', title: 'Estimated SpO₂', unit: '%', color: '#0d9488' },
];
const fiveCriteria = [
  { id: 'flow', title: '1. Airflow', unit: 'L/min', color: '#16a34a', source: 'samples' },
  { id: 'pressure', title: '2. Airway pressure', unit: 'cmH₂O', color: '#2563eb', source: 'samples' },
  { id: 'volume', title: '3. Tidal volume', unit: 'mL', color: '#0d9488', source: 'breaths' },
  { id: 'rate', title: '4. Breathing rate', unit: 'breaths/min', color: '#dc2626', source: 'breaths' },
  { id: 'oxygen', title: '5. Estimated SpO₂', unit: '%', color: '#ca8a04', source: 'samples' },
];

function prepareDemo(scenario) {
  const { samples } = simulateRun(scenario, demoSeed);
  const breaths = scoreBreaths(breathFeatures(extractBreaths(samples)), model);
  const alertTime = firstAlert(breaths, 'ml')?.time;
  return { samples, breaths, alertTime };
}

const firstDemo = prepareDemo('fast-shallow');
const initialPosition = firstDemo.alertTime ?? 0;

function Reading({ label, value, unit, detail, tone = '' }) {
  return <article className={`signal-card ${tone && `signal-${tone}`}`}>
    <div className="signal-title"><h2>{label}</h2></div>
    <p className="signal-value">{value ?? '—'} {value != null && <span>{unit}</span>}</p>
    <p className="signal-detail">{detail}</p>
  </article>;
}

function downloadCsv(filename, header, rows) {
  const csv = [header, ...rows.map((row) => row.map((value) => (
    Number.isFinite(value) ? Number(value.toFixed(3)) : ''
  )).join(','))].join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportBreaths(rows) {
  downloadCsv('pulseview-breath-features.csv',
    't_ms,rr_breaths_min,tidal_volume_ml,residual_flow_lpm,peak_pressure_cmh2o,rule_score,model_score',
    rows.filter((row) => !row.gap).map((row) => [row.time, row.rate, row.volume, row.residual, row.peakPressure, row.rule, row.ml]));
}

export default function VentilationLab() {
  const [scenario, setScenario] = useState('fast-shallow');
  const [position, setPosition] = useState(initialPosition);
  const [playback, setPlayback] = useState(null);
  const [speed, setSpeed] = useState(1);
  const [chart, setChart] = useState('flow');
  const [imported, setImported] = useState(null);
  const [fileError, setFileError] = useState('');
  const fileInput = useRef(null);
  const fileVersion = useRef(0);
  const demo = useMemo(() => scenario === 'fast-shallow' ? firstDemo : prepareDemo(scenario), [scenario]);
  const samples = imported?.samples ?? demo.samples;
  const start = samples[0].time;
  const end = samples.at(-1).time;
  const breaths = imported?.breaths ?? demo.breaths;
  const visible = breaths.filter((row) => row.time <= position);
  const latestSample = samples.findLast((sample) => sample.time <= position);
  const signalValid = Number.isFinite(latestSample?.flow) && position - latestSample.time < 300;
  const lastBreath = visible.at(-1);
  const latest = signalValid && lastBreath && !lastBreath.gap && position - lastBreath.time < 12000 ? lastBreath : null;
  const latestScore = latest?.ml;
  const scoreAbove = latestScore >= alertThreshold;
  const visibleAlert = imported ? undefined : firstAlert(visible, 'ml');
  const oxygenDrop = imported ? undefined : samples.find(({ oxygen }) => oxygen < samples[0].oxygen);
  const lead = !visibleAlert || !oxygenDrop ? null : Math.round((oxygenDrop.time - visibleAlert.time) / 1000);
  const chartOption = options.find(({ id }) => id === chart);
  const trendPoints = useMemo(() => samples.map((sample) => ({ time: sample.time, value: sample[chart] })), [samples, chart]);
  const scorePoints = useMemo(() => [{ time: start, value: null }, ...breaths.map(({ time, ml }) => ({ time, value: ml ?? null })), { time: end, value: null }], [breaths, start, end]);
  const criteriaSeries = useMemo(() => ({
    flow: samples.map((s) => ({ time: s.time, value: s.flow })),
    pressure: samples.map((s) => ({ time: s.time, value: s.pressure })),
    volume: [{ time: start, value: null }, ...breaths.map((b) => ({ time: b.time, value: b.volume ?? null })), { time: end, value: null }],
    rate: [{ time: start, value: null }, ...breaths.map((b) => ({ time: b.time, value: b.rate ?? null })), { time: end, value: null }],
    oxygen: samples.map((s) => ({ time: s.time, value: s.oxygen })),
  }), [samples, breaths, start, end]);
  const alertMarkers = useMemo(() => visibleAlert ? [visibleAlert.time] : [], [visibleAlert]);

  useEffect(() => {
    if (!playback) return;
    const timer = window.setInterval(() => {
      const next = Math.min(Math.round(playback.position + (performance.now() - playback.start) * playback.speed), end);
      setPosition(next);
      if (next >= end) setPlayback(null);
    }, 90);
    return () => window.clearInterval(timer);
  }, [playback, end]);

  function chooseScenario(id) {
    fileVersion.current += 1;
    setScenario(id);
    setImported(null);
    setPosition(0);
    setPlayback(null);
    setChart('flow');
    setFileError('');
  }

  function togglePlayback() {
    if (playback) {
      setPlayback(null);
      return;
    }
    const next = position >= end ? start : position;
    setPosition(next);
    setPlayback({ position: next, start: performance.now(), speed });
  }

  async function openFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const version = ++fileVersion.current;
    try {
      if (file.size > 3_000_000) throw new Error('Choose a CSV waveform clip under 3 MB.');
      const rows = parseWaveformCsv(await file.text());
      if (version !== fileVersion.current) return;
      setImported({ name: file.name, samples: rows, breaths: extractBreaths(rows) });
      setPlayback(null);
      setPosition(rows.at(-1).time);
      setChart('flow');
      setFileError('');
    } catch (error) {
      if (version === fileVersion.current) setFileError(error.message);
    }
  }

  const scoreLabel = imported ? 'Scoring disabled for imported recordings'
    : !signalValid ? 'Flow signal unavailable'
      : latestScore == null ? 'Establishing a starting baseline'
        : scoreAbove ? 'Above demo alert threshold' : 'Below demo alert threshold';

  const benchLevel = scoreAbove ? 'red' : (visibleAlert ? 'amber' : 'green');
  const alertEngine = useAlertEngine(benchLevel, `bench-${scenario}-${benchLevel}`);

  return (
    <main className="workspace ventilation-workspace" id="ventilation">
      <div className="page-heading">
        <div>
          <p className="source-label"><span className="status-dot" />{imported ? 'Imported recording' : 'Simulated test lung'}</p>
          <h1>Ventilation trends</h1>
          <p>See how breath patterns change alongside oxygen saturation.</p>
        </div>
        <div className="lab-file">
          <input type="file" accept=".csv,text/csv" onChange={openFile} ref={fileInput} hidden />
          <button className="outline-button" onClick={() => fileInput.current.click()}>Import waveform CSV</button>
        </div>
      </div>
      <AlertBanner
        title={scoreAbove ? `BENCH DEMO · Score ${latestScore?.toFixed(2)} above threshold` : 'Simulated pattern change'}
        detail={lead != null ? `Flagged ${lead}s before the scripted SpO₂ drop` : 'Airflow and tidal volume in the simulation'}
        engine={alertEngine}
      />
      {fileError && <p className="file-error" role="alert">{fileError}</p>}
      <section className="panel lab-controls" aria-label="Waveform replay controls">
        <label>{imported ? 'Recording' : 'Scenario'}
          <select aria-label={imported ? 'Recording' : 'Scenario'} value={imported ? '' : scenario}
            onChange={(event) => chooseScenario(event.target.value)}>
            {imported && <option value="" disabled>{imported.name}</option>}
            {demoScenarios.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <div className="lab-play-buttons">
          <button className="outline-button" onClick={() => { setPlayback(null); setPosition(start); }}>Restart</button>
          <button className="play-button" onClick={togglePlayback}>{playback ? 'Pause' : position >= end ? 'Replay' : 'Play'}</button>
        </div>
        <label className="lab-progress"><span className="sr-only">Ventilation replay position</span>
          <input type="range" min={start} max={end} step="any" value={position} aria-valuetext={formatTime(position - start)}
            onChange={(event) => { setPlayback(null); setPosition(Number(event.target.value)); }} />
          <span>{formatTime(position - start)} / {formatTime(end - start)}</span>
        </label>
        <label>Speed
          <select aria-label="Playback speed" value={speed} onChange={(event) => {
            const next = Number(event.target.value);
            setSpeed(next);
            if (playback) setPlayback({ position, start: performance.now(), speed: next });
          }}>
            <option value="1">1× (Real-time)</option><option value="2">2×</option><option value="4">4×</option><option value="8">8×</option>
          </select>
        </label>
      </section>

      <section className="signal-grid" aria-label="Ventilation readings">
        <Reading label="Ventilation Trend Score" value={latestScore == null ? null : Math.round(latestScore)} unit="/ 100"
          detail={scoreLabel} tone={scoreAbove ? 'attention' : ''} />
        <Reading label="Tidal volume" value={latest?.volume == null ? null : Math.round(latest.volume)} unit="mL"
          detail="Estimated from inspiratory flow" />
        <Reading label="Breathing rate" value={latest?.rate == null ? null : Math.round(latest.rate)} unit="breaths/min"
          detail="From completed flow cycles" />
        <Reading label="Estimated SpO₂" value={latestSample?.oxygen} unit="%"
          detail={imported ? 'From the imported recording' : 'Simulated · excluded from score'} />
      </section>

      <div className="detail-grid lab-grid">
        <section className="panel trend-panel" aria-labelledby="waveform-heading">
          <div className="panel-heading trend-heading">
            <div><h2 id="waveform-heading">Waveform replay</h2><p>{imported ? imported.name : 'Synthetic waveform · 20 samples per second'}</p></div>
            <div className="segment chart-switch" aria-label="Waveform signal">
              {options.map((option) => <button key={option.id} aria-pressed={option.id === chart}
                onClick={() => setChart(option.id)}>{option.name}</button>)}
            </div>
          </div>
          <div className="chart-label"><span className="legend-dot" style={{ backgroundColor: chartOption.color }} />
            {chartOption.title} <span className="chart-unit">({chartOption.unit})</span>
          </div>
          <TrendChart points={trendPoints} color={chartOption.color} title={chartOption.title} unit={chartOption.unit}
            playbackTime={position} events={alertMarkers} />
          {!imported && <div className="lab-score-trend">
            <div className="chart-label"><span className="legend-dot" style={{ backgroundColor: '#4769a6' }} />Model score
              <span className="chart-unit">Demo threshold {alertThreshold}/100</span>
            </div>
            <TrendChart points={scorePoints} color="#4769a6" title="Ventilation Trend Score" unit="points"
              playbackTime={position} events={alertMarkers} bounds={[0, 100]} threshold={alertThreshold} />
          </div>}
        </section>

        <section className="panel lab-evidence" aria-labelledby="model-heading">
          <div className="panel-heading">
            <div><h2 id="model-heading">Model and alerts</h2><p>{imported ? 'Recorded waveform inspection' : 'Synthetic test-lung evaluation'}</p></div>
          </div>
          {imported ? <div className="alert-empty"><strong>Breath extraction only</strong>
            <p>The model was trained on simulated runs. Imported recordings can be explored and exported.</p></div>
            : <div className="alert-list">
              {!signalValid ? <div className="alert-card alert-signal"><div className="alert-meta">Signal issue</div>
                <h3>Flow signal unavailable</h3><p>Current estimates are paused until valid flow cycles return.</p></div>
                : visibleAlert ? <div className="alert-card"><div className="alert-meta"><span>Demo alert</span><time>{formatTime(visibleAlert.time)}</time></div>
                  <h3>Ventilation pattern changed</h3><p>{observedChange(visibleAlert.features)}</p>
                  {lead > 0 && <p className="lead-time"><strong>{lead} s</strong> before the scripted SpO₂ drop</p>}</div>
                  : <div className="alert-empty"><strong>No model alert yet</strong><p>Alerts require two consecutive breaths above the demo threshold.</p></div>}
              <dl className="model-scores">
                <div><dt>Gradient boosting</dt><dd>{latestScore == null ? '—' : Math.round(latestScore)}</dd></div>
                <div><dt>Rule baseline</dt><dd>{latest?.rule ?? '—'}</dd></div>
              </dl>
              <div className="evaluation">
                <h3>Held-out results</h3>
                <p>Trained on {model.trainingRuns} simulated runs. Tested on {model.holdoutRuns} separate simulated runs.</p>
                <table>
                  <thead><tr><th scope="col">Method</th><th scope="col">Detected</th><th scope="col">False alerts</th><th scope="col">Median delay</th></tr></thead>
                  <tbody>{Object.entries(model.metrics).map(([key, metric]) => <tr key={key}>
                    <th scope="row">{key === 'ml' ? 'ML' : 'Rule'}</th>
                    <td>{metric.detected}/{metric.changedRuns}</td><td>{metric.falseAlerts}/{metric.steadyRuns}</td>
                    <td>{metric.medianDelaySeconds == null ? '—' : `${metric.medianDelaySeconds} s`}</td>
                  </tr>)}</tbody>
                </table>
              </div>
            </div>}
        </section>
      </div>
      <section className="panel criteria-board" aria-labelledby="five-criteria-heading">
        <div className="panel-heading criteria-board-heading">
          <div>
            <h2 id="five-criteria-heading">All 5 Criteria · Synchronized Real-Time Timeline</h2>
            <p>Continuous second-by-second progression ({formatTime(start)} → {formatTime(end)}) · Current timestamp: <strong>{formatTime(position - start)}</strong></p>
          </div>
          <span className="pill pill-neutral">{playback ? `Playing ${speed}×` : 'Paused'} · {formatTime(position - start)}</span>
        </div>
        <div className="criteria-grid">
          {fiveCriteria.map((item) => {
            const liveVal = item.id === 'flow' ? latestSample?.flow
              : item.id === 'pressure' ? latestSample?.pressure
                : item.id === 'volume' ? latest?.volume
                  : item.id === 'rate' ? latest?.rate
                    : latestSample?.oxygen;
            return (
              <article className="criteria-card" key={item.id}>
                <div className="criteria-card-top">
                  <div className="chart-label">
                    <span className="legend-dot" style={{ backgroundColor: item.color }} />
                    <span>{item.title}</span>
                    <span className="chart-unit">({item.unit})</span>
                  </div>
                  <strong className="criteria-live-val">
                    {Number.isFinite(liveVal) ? (item.id === 'flow' || item.id === 'pressure' ? liveVal.toFixed(1) : Math.round(liveVal)) : '—'}
                  </strong>
                </div>
                <TrendChart
                  points={criteriaSeries[item.id]}
                  color={item.color}
                  title={item.title}
                  unit={item.unit}
                  playbackTime={position}
                  events={alertMarkers}
                />
              </article>
            );
          })}
        </div>
      </section>

      <div className="lab-footer">
        <span>{visible.filter((row) => !row.gap).length} completed breaths</span>
        <div className="lab-downloads">
          {!imported && <button className="text-button" onClick={() => downloadCsv('pulseview-synthetic-waveform.csv',
            't_ms,flow_lpm,pressure_cmh2o,spo2_pct', samples.map(({ time, flow, pressure, oxygen }) => [time, flow, pressure, oxygen]))}>
            Download synthetic waveform
          </button>}
          <button className="text-button" disabled={!visible.some((row) => !row.gap)} onClick={() => exportBreaths(visible)}>Download breath features CSV</button>
        </div>
      </div>
      <footer className="footer"><span>Pulseview · Hackathon prototype</span><span>{imported ? 'Recorded waveform review' : 'Synthetic data · Demo score'}</span></footer>
    </main>
  );
}
