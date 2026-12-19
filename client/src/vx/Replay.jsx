import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, RiskChip, Tabs, useToast } from '../design/ui.jsx';
import Gauge from './Gauge.jsx';
import { Explain, Timeline, VitalTiles, WaveStack } from './parts.jsx';
import { caseEvents, clock, fmt, leadTime, SHOWCASE, scoredCase, startIndex, thresholds } from './data.js';
import VxPage from './VxPage.jsx';

const SPEEDS = [1, 5, 15, 30, 60];
const rank = { green: 0, amber: 1, red: 2 };

/** Score track under the scrubber: line of score, shaded past/future, markers for alerts and the event. */
function Track({ rows, pos, events, onSeek }) {
  const W = 1000; const H = 96;
  const max = Math.max(thresholds.red * 1.4, ...rows.map((r) => r.score));
  const x = (i) => (i / (rows.length - 1)) * W;
  const y = (v) => H - 6 - (Math.max(0, v) / max) * (H - 14);
  const d = rows.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(r.score).toFixed(1)}`).join('');
  const cur = Math.floor(pos);
  return (
    <svg className="rp-track" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="presentation">
      <rect x="0" width={x(cur)} y="0" height={H} className="rp-played" />
      <line x1="0" x2={W} y1={y(thresholds.red)} y2={y(thresholds.red)} className="rp-thr rp-thr-red" />
      <line x1="0" x2={W} y1={y(thresholds.amber)} y2={y(thresholds.amber)} className="rp-thr rp-thr-amber" />
      <path d={d} className="rp-line" />
      {events.map((e) => <line key={`${e.kind}${e.index}`} x1={x(e.index)} x2={x(e.index)} y1="0" y2={H} className={`rp-mark rp-mark-${e.kind}`} />)}
      <line x1={x(pos)} x2={x(pos)} y1="0" y2={H} className="rp-playhead" />
    </svg>
  );
}

function guidedSteps(replay, rows, events) {
  const first = (kind) => events.find((e) => e.kind === kind);
  const ev = events.find((e) => e.kind === 'event');
  const amber = first('amber'); const red = first('red');
  const lead = leadTime(replay);
  const steps = [{ index: startIndex(replay), title: 'A quiet start', body: 'After a 30-minute warm-up for the baseline window, the gauge sits low. The score is recomputed every minute from nine signals and their recent trends.', point: 'gauge' }];
  if (amber) steps.push({ index: amber.index, title: 'First watch alert', body: `At minute ${amber.minute} the score crosses ${fmt(thresholds.amber, 1)}. The panel on the right names the signals responsible: ${amber.factors.join(' and ') || 'a combined shift'}.`, point: 'why' });
  if (red) steps.push({ index: red.index, title: 'High-risk alert', body: `At minute ${red.minute} the score passes ${fmt(thresholds.red, 1)}. The alarm timeline records it, and a clinician can acknowledge it.`, point: 'alarms' });
  if (ev && lead) steps.push({ index: ev.index, title: 'The event', body: `The recorded event happens at minute ${ev.minute}. The first alert came ${lead.lead} minutes earlier.`, point: 'track' });
  else if (ev) steps.push({ index: ev.index, title: 'The event', body: `The recorded event happens at minute ${ev.minute}. In this case VYRA gave no earlier alert, which is a miss and part of why this is a research prototype.`, point: 'track' });
  else if (!amber) steps.push({ index: rows.length - 1, title: 'A quiet recording', body: 'No event and no alert for the whole recording, which is what a good control looks like.', point: 'track' });
  else steps.push({ index: rows.length - 1, title: 'No event followed', body: 'The recording ends without a ventilatory event. Alerts here count as false alarms, the cost the model is trying to keep low.', point: 'track' });
  return steps;
}

function ReplayInner() {
  const toast = useToast();
  const [caseId, setCaseId] = useState(SHOWCASE[0].id);
  const showcase = SHOWCASE.find((s) => s.id === caseId);
  const rows = useMemo(() => scoredCase(showcase.replay), [showcase]);
  const events = useMemo(() => caseEvents(showcase.replay), [showcase]);
  const steps = useMemo(() => guidedSteps(showcase.replay, rows, events), [showcase, rows, events]);
  const [pos, setPos] = useState(() => startIndex(SHOWCASE[0].replay));
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(15);
  const [guide, setGuide] = useState(null); // null | step index
  const prevLevel = useRef('green');
  const last = rows.length - 1;
  const idx = Math.min(last, Math.floor(pos));
  const row = rows[idx];

  useEffect(() => { setPos(startIndex(showcase.replay)); setPlaying(false); setGuide(null); prevLevel.current = 'green'; }, [caseId]);

  useEffect(() => {
    if (!playing || guide != null) return undefined;
    let t0 = performance.now();
    const t = window.setInterval(() => {
      const now = performance.now(); const dt = (now - t0) / 1000; t0 = now;
      setPos((p) => { const n = p + (dt * speed) / 60; if (n >= last) { setPlaying(false); return last; } return n; });
    }, 50);
    return () => window.clearInterval(t);
  }, [playing, speed, last, guide]);

  useEffect(() => {
    if (rank[row.level] > rank[prevLevel.current] && playing) {
      toast({ tone: row.level === 'red' ? 'error' : 'warning', title: row.level === 'red' ? 'High-risk alert' : 'Watch alert', body: row.factors.map((f) => f.label).join(' + ') || undefined });
    }
    prevLevel.current = row.level;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row.level]);

  const nextEvent = events.find((e) => e.index > idx);
  const prevEvent = [...events].reverse().find((e) => e.index < idx);
  const seen = events.filter((e) => e.index <= idx);
  const jump = (e) => { setPlaying(false); setPos(e.index); };

  // keyboard
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(e.target.tagName)) return;
      if (e.key === ' ') { e.preventDefault(); setPlaying((p) => !p); }
      else if (e.key === 'ArrowRight') setPos((p) => Math.min(last, Math.floor(p) + 1));
      else if (e.key === 'ArrowLeft') setPos((p) => Math.max(0, Math.floor(p) - 1));
      else if (e.key.toLowerCase() === 'n' && nextEvent) jump(nextEvent);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const startGuide = () => { setPlaying(false); setGuide(0); setPos(steps[0].index); };
  const goStep = (n) => {
    if (n < 0) return;
    if (n >= steps.length) { setGuide(null); return; }
    setGuide(n); setPos(steps[n].index);
  };
  const step = guide != null ? steps[guide] : null;
  const lead = leadTime(showcase.replay);
  const callout = (point) => (step && step.point === point ? 'rp-spot' : '');

  return (
    <div className="rp">
      <header className="rp-head">
        <div>
          <p className="vy-eyebrow">Replay · held-out VitalDB recordings</p>
          <h1>Watch it catch a deterioration.</h1>
        </div>
        <div className="rp-head-actions">
          <Button variant={guide != null ? 'secondary' : 'primary'} onClick={() => (guide != null ? setGuide(null) : startGuide())}>
            {guide != null ? 'Exit guided demo' : 'Start guided demo'}
          </Button>
        </div>
      </header>

      <Tabs label="Showcase cases" value={caseId} onChange={setCaseId} tabs={SHOWCASE.map((s) => ({ id: s.id, label: s.name }))} />
      <p className="rp-blurb">
        {showcase.blurb} <Badge>{showcase.replay.title.replace(/\s[^\w\s]\s/, ' · ')}</Badge>
        {lead && <> <Badge tone="info">{lead.lead} min warning</Badge></>}
      </p>

      {step && (
        <aside className="rp-guide" role="region" aria-label="Guided demo" aria-live="polite">
          <p className="vy-eyebrow">Step {guide + 1} of {steps.length}</p>
          <h2>{step.title}</h2>
          <p>{step.body}</p>
          <div className="rp-guide-actions">
            <Button size="sm" variant="ghost" onClick={() => goStep(guide - 1)} disabled={guide === 0}>Back</Button>
            <Button size="sm" variant="primary" onClick={() => goStep(guide + 1)}>{guide === steps.length - 1 ? 'Finish' : 'Next'}</Button>
          </div>
        </aside>
      )}

      <div className="rp-grid">
        <section className={`rp-main ${callout('gauge')}`} aria-label="Patient state">
          <div className="rp-now">
            <Gauge score={row.score} amber={thresholds.amber} red={thresholds.red} level={row.level} size={170} />
            <div className="rp-now-side">
              <div className="rp-clock"><span className="vy-eyebrow">Recording time</span><b className="vy-num">{clock(row.minute)}</b></div>
              <RiskChip level={row.level} />
              <VitalTiles row={row} />
            </div>
          </div>
          <WaveStack row={row} paused={!playing} />
        </section>
        <div className="rp-side">
          <div className={callout('why')}><Explain row={row} /></div>
          <section className={`rp-alarms ${callout('alarms')}`} aria-labelledby="rp-al">
            <h3 id="rp-al">Alarm timeline</h3>
            <Timeline events={seen} onJump={jump} empty="Nothing has fired yet. Press play or jump to the next event." />
          </section>
        </div>
      </div>

      <section className={`rp-transport ${callout('track')}`} aria-label="Playback">
        <Track rows={rows} pos={pos} events={events} onSeek={setPos} />
        <input className="rp-scrub" type="range" min="0" max={last} step="0.1" value={pos}
          aria-label="Scrub recording" aria-valuetext={`Minute ${row.minute}, ${row.level} risk`}
          onChange={(e) => { setPlaying(false); setPos(Number(e.target.value)); }} />
        <div className="rp-controls">
          <Button variant="primary" onClick={() => { if (pos >= last) setPos(0); setPlaying((p) => !p); }} disabled={guide != null}>{playing ? 'Pause' : pos >= last ? 'Replay' : 'Play'}</Button>
          <Button size="sm" onClick={() => prevEvent && jump(prevEvent)} disabled={!prevEvent}>◂ Previous event</Button>
          <Button size="sm" onClick={() => nextEvent && jump(nextEvent)} disabled={!nextEvent}>Next event ▸</Button>
          <div className="rp-speed" role="group" aria-label="Playback speed">
            {SPEEDS.map((s) => <button key={s} type="button" className="vy-tab" aria-pressed={speed === s} onClick={() => setSpeed(s)}>{s}×</button>)}
          </div>
          <span className="rp-keys"><kbd>Space</kbd> play · <kbd>←</kbd><kbd>→</kbd> step · <kbd>N</kbd> next event</span>
        </div>
      </section>
    </div>
  );
}

export default function Replay() { return <VxPage><ReplayInner /></VxPage>; }
