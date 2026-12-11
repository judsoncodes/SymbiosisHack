import { useEffect, useRef, useState } from 'react';
import TrendChart from './TrendChart';
import { modelBRequest } from './modelBApi';
import './modelBReplay.css';

const featureLabels = {
  previous_10min_dt_count: 'Prior double-trigger count',
  previous_10min_dt_fraction: 'Prior double-trigger fraction',
  previous_10min_breath_count: 'Prior annotated breath count',
  previous_10min_breath_coverage_proxy: 'Prior breath coverage proxy',
};
const reasons = {
  missing_source_bin: 'One RAMIC-I source table has no matching observation.',
  recording_gap: 'The next ten-minute interval is missing.',
  discontinuous_source_segment: 'This interval crosses a recording continuity boundary.',
  invalid_annotation_or_breath_denominator: 'Breath counts disagree or the annotation is invalid.',
  insufficient_previous_breath_coverage: 'Prior bin did not meet the breath coverage requirement.',
  no_eligible_contiguous_prior: 'The prior contiguous bin was unavailable or ineligible.',
  no_contiguous_end_bracket: 'The target observation has no contiguous end bracket.',
  insufficient_target_breath_proxy: 'The historical target bin had incomplete observation coverage.',
  missing_training_features: 'One or more required training features are missing.',
  censored_target_bin: 'The historical target bin was censored.',
};

const percent = (value) => Number.isFinite(value) ? (value * 100).toFixed(2) + '%' : 'Unavailable';
const number = (value, decimals = 2) => Number.isFinite(value)
  ? value.toLocaleString('en', { maximumFractionDigits: decimals }) : 'Unavailable';
const stamp = (value) => value ? value.slice(0, 16).replace('T', ' ') + ' UTC' : '—';
const decisionLabel = (row) => row?.status === 'scored'
  ? (row.alert ? 'Replay alert' : 'Below threshold') : 'Insufficient data';

function Contributions({ row }) {
  const attribution = row?.contributions;
  return <div className="model-b-attribution">
    <h3>Model feature contributions — non-causal</h3>
    {attribution?.status !== 'available' ? <p>Contributions unavailable for this interval.</p> : <>
      <p>Log-odds before calibration. Base {number(attribution.base_value, 6)} plus contributions equals raw output {number(attribution.raw_output, 6)}.</p>
      <div className="model-b-table-scroll"><table className="model-b-table">
        <thead><tr><th>Feature</th><th>Input value</th><th>Contribution</th></tr></thead>
        <tbody>{Object.entries(featureLabels).map(([key, label]) => <tr key={key}>
          <th scope="row">{label}</th><td>{number(row.features[key], 6)}</td>
          <td>{number(attribution.values[key], 6)}</td>
        </tr>)}</tbody>
      </table></div>
    </>}
  </div>;
}

function History({ rows, threshold }) {
  const origin = rows[0] ? Date.parse(rows[0].timestamp) : 0;
  const points = rows.flatMap((row) => {
    const time = Date.parse(row.timestamp) - origin;
    const point = { time, value: row.status === 'scored' ? row.probability * 100 : null };
    return row.recording_gap_seconds > 0 ? [{ time: time - 600000, value: null }, point] : [point];
  });
  return <div className="model-b-history">
    <h3>Prediction history</h3>
    <TrendChart points={points} title="Double-trigger probability" unit="%" color="#087c72"
      bounds={[0, 100]} threshold={threshold * 100} />
    <div className="model-b-table-scroll model-b-history-scroll"><table className="model-b-table">
      <thead><tr><th>Decision time</th><th>Probability</th><th>Threshold</th><th>Replay status</th><th>Data status</th></tr></thead>
      <tbody>{[...rows].reverse().map((row) => <tr key={row.timestamp}>
        <th scope="row">{stamp(row.timestamp)}</th>
        <td>{row.status === 'scored' ? percent(row.probability) : '—'}</td>
        <td>{row.status === 'scored' ? percent(row.threshold) : '—'}</td>
        <td>{decisionLabel(row)}</td>
        <td>{row.reason ? reasons[row.reason] ?? row.reason : 'Eligible'}
          {row.recording_gap_seconds > 0 && ' · Gap before this observation'}</td>
      </tr>)}</tbody>
    </table></div>
  </div>;
}

export default function ModelBReplay() {
  const [catalog, setCatalog] = useState(null);
  const [metadata, setMetadata] = useState(null);
  const [session, setSession] = useState(null);
  const [next, setNext] = useState(null);
  const [rows, setRows] = useState([]);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [error, setError] = useState('');
  const [connection, setConnection] = useState('connecting');
  const active = useRef(null);
  const request = useRef(null);

  function select(patient) {
    setPlaying(false);
    request.current?.abort();
    request.current = null;
    const previous = active.current;
    const selection = { patient_id: patient.patient_id, session_id: crypto.randomUUID() };
    active.current = selection;
    setSession(selection);
    setNext(patient.first_timestamp);
    setRows([]);
    setError('');
    if (previous) modelBRequest('/reset', { body: previous }).catch(() => {});
  }

  useEffect(() => {
    const controller = new AbortController();
    let initialized = false;
    let timer;

    async function checkConnection() {
      const options = { signal: controller.signal };
      try {
        await modelBRequest('/ready', options);
        if (!initialized) {
          const [model, cases] = await Promise.all([
            modelBRequest('/metadata', options), modelBRequest('/replay', options),
          ]);
          if (controller.signal.aborted) return;
          const patient = cases.patients.find(({ patient_id }) => patient_id === active.current?.patient_id)
            ?? cases.patients[0];
          setMetadata(model);
          setCatalog(cases);
          select(patient);
          initialized = true;
        }
        if (!controller.signal.aborted) setConnection('ready');
      } catch {
        if (controller.signal.aborted) return;
        initialized = false;
        request.current?.abort();
        request.current = null;
        setPlaying(false);
        setConnection('unavailable');
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(checkConnection, 2500);
      }
    }

    checkConnection();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      request.current?.abort();
      const previous = active.current;
      active.current = null;
      if (previous) modelBRequest('/reset', { body: previous }).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!playing || !session || !next) return undefined;
    const timer = window.setTimeout(async () => {
      if (request.current || active.current !== session) return;
      const controller = new AbortController();
      request.current = controller;
      try {
        const row = await modelBRequest('/observations', {
          body: { schema_version: 'ramic-replay.v1', ...session, timestamp: next },
          signal: controller.signal,
        });
        if (active.current !== session || controller.signal.aborted) return;
        setRows((history) => [...history, row]);
        setNext(row.next_timestamp);
        if (!row.next_timestamp) setPlaying(false);
      } catch (failure) {
        if (!controller.signal.aborted && active.current === session) {
          setError(failure.message);
          setPlaying(false);
        }
      } finally {
        if (request.current === controller) request.current = null;
      }
    }, 1300 / speed);
    return () => window.clearTimeout(timer);
  }, [next, playing, session, speed]);

  const ready = connection === 'ready';
  const unavailable = connection === 'unavailable';
  const row = ready && !error ? rows.at(-1) : null;
  const patient = catalog?.patients.find((entry) => entry.patient_id === session?.patient_id);
  const scored = row?.status === 'scored';
  return <main className="workspace main-area model-b-workspace" id="historical-replay">
    <header className="patient-strip page-heading">
      <div className="patient-strip-left">
        <h1>Historical ICU replay</h1>
        <p>{catalog?.label ?? 'Selected test-set illustrations — not independent performance evidence.'}</p>
      </div>
    </header>
    <p className="model-b-disclosure">
      This is a retrospective research prototype, not a medical device. It does not replace clinical judgement,
      certified alarms, or ventilator safety systems.
    </p>
    {unavailable && <p role="alert" className="model-b-error">
      Model B replay service unavailable. Playback has stopped. When the service returns, press Play to restart the selected recording.
    </p>}
    {ready && error && <p role="alert" className="model-b-error">{error} Reset replay to restart.</p>}
    <section className="panel model-b-deterioration" aria-labelledby="deterioration-heading">
      <div>
        <h2 id="deterioration-heading">Respiratory deterioration</h2>
        <p>The strict Model A cohort had 78 episodes, below the 100-episode research minimum. The deterioration model is unavailable for this demonstration.</p>
      </div>
      <strong>No validated model</strong>
    </section>
    <div className="model-b-grid">
      <section className="panel model-b-panel" aria-labelledby="model-b-heading">
        <h2 id="model-b-heading">Double-trigger forecast (next 10 minutes)</h2>
        <div className="model-b-controls">
          <label>Replay patient<select value={session?.patient_id ?? ''} disabled={!ready} onChange={(event) =>
            select(catalog.patients.find((entry) => entry.patient_id === event.target.value))}>
            {!catalog && <option value="">{unavailable ? 'Replay catalog unavailable' : 'Loading replay catalog'}</option>}
            {catalog?.patients.map(({ patient_id }) => <option key={patient_id}>{patient_id}</option>)}
          </select></label>
          <label>Playback speed<select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
            {[0.5, 1, 2, 4].map((value) => <option key={value} value={value}>{value}×</option>)}
          </select></label>
          <button type="button" className="model-b-play" disabled={!ready || !session || !next || Boolean(error)}
            onClick={() => setPlaying(!playing)}>{playing ? 'Pause' : rows.length ? 'Resume' : 'Play'}</button>
          <button type="button" disabled={!ready || !patient} onClick={() => select(patient)}>Reset</button>
        </div>
        <p className="model-b-position" role="status">
          {rows.length} / {patient?.observations ?? '—'} observations · {
            unavailable ? 'Waiting to reconnect' : error ? 'Playback stopped' : row ? stamp(row.timestamp)
              : ready ? 'Ready to start' : 'Connecting to replay'}
          {row && !next ? ' · Replay complete' : ''}
        </p>
        <div className="model-b-outcome">
          <div><span>Predicted probability</span><strong>{scored ? percent(row.probability) : '—'}</strong></div>
          <div><span>Frozen threshold</span><strong>{metadata ? percent(metadata.threshold) : '—'}</strong></div>
          <div><span>Decision</span><strong className={row?.alert ? 'model-b-alert' : ''}>
            {unavailable ? 'Service unavailable' : error ? 'Playback stopped' : decisionLabel(row)}
          </strong></div>
        </div>
        {row?.reason && <p className="model-b-reason">{reasons[row.reason] ?? row.reason}</p>}
        <Contributions row={row} />
        {metadata && <History rows={rows} threshold={metadata.threshold} />}
      </section>
      <section className="panel model-b-panel model-b-measurements" aria-labelledby="model-b-measurements">
        <h2 id="model-b-measurements">Raw measurements and data status</h2>
        <p>{row ? stamp(row.observation.start) + ' – ' + stamp(row.observation.end)
          : unavailable ? 'Measurements unavailable while playback is disconnected.' : 'Play to load completed observations.'}</p>
        {row && <>
          <p>Source tables: {row.observation.source_presence.replaceAll('_', ' ')} · Annotation {
            row.observation.valid_annotation ? 'consistent' : 'unavailable or inconsistent'} · Breath coverage {
            row.observation.adequate_breath_proxy ? 'adequate' : 'insufficient'}</p>
          {row.recording_gap_seconds > 0 && <p className="model-b-gap">Recording gap before this bin: {
            number(row.recording_gap_seconds / 60)} min.</p>}
          <dl>{row.observation.measurements.map(({ key, label, value, unit, provenance }) => <div key={key}>
            <dt>{label}<small>{provenance === 'algorithm_derived' ? 'Algorithm-derived count' : 'Recorded bin summary'}</small></dt>
            <dd>{value == null ? 'Unavailable' : number(value) + ' ' + unit}</dd>
          </div>)}</dl>
        </>}
        <div className="model-b-evaluation">
          <h3>Locked-test false-alert rate</h3>
          {metadata ? <>
            <strong>{number(metadata.evaluation.false_alerts_per_scored_patient_day)} false alerts per scored patient-day</strong>
            <p>{number(metadata.evaluation.false_alerts, 0)} alerted negative bins across {
              number(metadata.evaluation.scored_patient_days)} scored patient-days. Exposure is eligible ten-minute bins divided by 144. Each alerted negative bin counts once.</p>
          </> : <p>Locked-test metric unavailable.</p>}
        </div>
      </section>
    </div>
  </main>;
}
