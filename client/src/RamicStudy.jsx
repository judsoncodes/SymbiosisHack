import { useEffect, useState } from 'react';
import TrendChart from './TrendChart';
import study from './generated/ramic-study.json';

const curves = [
  { id: 'volume', name: 'Tidal volume', unit: 'mL', color: '#167777' },
  { id: 'rate', name: 'Breathing rate', unit: 'breaths/min', color: '#167777' },
  { id: 'pressure', name: 'Peak airway pressure', unit: 'cmH₂O', color: '#385faa' },
];
const replay = study.replay.map((row) => {
  const [rate, volume, pressure] = row.features;
  return { ...row, rate, volume, pressure };
});
const series = Object.fromEntries(curves.map(({ id }) => [
  id, replay.map((row) => ({ time: row.minute * 60000, value: row[id] })),
]));

export default function RamicStudy() {
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [chart, setChart] = useState('volume');
  const row = replay[position];
  const end = replay.length - 1;
  const curve = curves.find(({ id }) => id === chart);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setPosition(position + 1);
      if (position + 1 === end) setPlaying(false);
    }, 850);
    return () => window.clearInterval(timer);
  }, [playing, position, end]);

  return <main className="workspace" id="icu">
    <div className="page-heading">
      <div>
        <p className="source-label"><span className="status-dot" />Recorded ICU data · RAMIC-I v3</p>
        <h1>Ventilator asynchrony</h1>
        <p>Playback of a historical ICU recording with algorithm-derived double-trigger counts.</p>
      </div>
      <a className="outline-button source-button" href={study.doi} target="_blank" rel="noreferrer">Open dataset ↗</a>
    </div>

    <section className="signal-grid" aria-label="Recorded ICU readings">
      {[
        ['Breathing rate', row.rate.toFixed(1), 'breaths/min', 'Recorded 10-minute window'],
        ['Tidal volume', Math.round(row.volume), 'mL', 'Recorded 10-minute window'],
        ['Peak airway pressure', row.pressure.toFixed(1), 'cmH₂O', 'Recorded 10-minute window'],
        ['Double triggers observed', row.observed, '', 'Events in the last completed window'],
      ].map(([label, value, unit, detail]) => <article className="signal-card" key={label}>
        <div className="signal-title"><h2>{label}</h2></div>
        <p className="signal-value">{value} <span>{unit}</span></p>
        <p className="signal-detail">{detail}</p>
      </article>)}
    </section>

    <div className="detail-grid lab-grid">
      <section className="panel trend-panel" aria-labelledby="icu-chart">
        <div className="panel-heading trend-heading">
          <div><h2 id="icu-chart">ICU recording</h2><p>Elapsed time, one data point every 10 minutes</p></div>
          <div className="segment chart-switch" aria-label="Recorded trend">
            {curves.map(({ id, name }) => <button key={id} aria-pressed={id === chart}
              onClick={() => setChart(id)}>{name}</button>)}
          </div>
        </div>
        <div className="chart-label"><span className="legend-dot" style={{ backgroundColor: curve.color }} />
          {curve.name} <span className="chart-unit">({curve.unit})</span>
        </div>
        <TrendChart points={series[chart]} color={curve.color} unit={curve.unit} title={curve.name}
          playbackTime={row.minute * 60000} />
        <div className="panel-controls lab-controls icu-controls">
          <button className="outline-button" onClick={() => { setPlaying(false); setPosition(0); }}>Restart</button>
          <button className="play-button" disabled={end === 0} onClick={() => {
            if (!playing && position === end) setPosition(0);
            setPlaying(!playing);
          }}>{playing ? 'Pause' : 'Play recording'}</button>
          <label className="lab-progress"><span className="sr-only">ICU replay position</span>
            <input type="range" min="0" max={end} value={position}
              aria-valuetext={`${row.minute} minutes elapsed`} onChange={(event) => {
                setPlaying(false);
                setPosition(Number(event.target.value));
              }} />
            <span>{row.minute} min</span>
          </label>
        </div>
      </section>

      <section className="panel lab-evidence" aria-labelledby="icu-recording-source">
        <div className="panel-heading"><div><h2 id="icu-recording-source">Recording context</h2>
          <p>Counts are derived from the published RAMIC-I annotations.</p></div></div>
        <div className="alert-list">
          <p>Open Model B replay to see the ten-minute research forecast on a separate set of historical excerpts.</p>
        </div>
      </section>
    </div>
    <footer className="footer">
      <span>Source: {study.source}. This view displays an excerpt with relative time.</span>
      <a href={study.doi} target="_blank" rel="noreferrer">Data citation</a>
    </footer>
  </main>;
}
