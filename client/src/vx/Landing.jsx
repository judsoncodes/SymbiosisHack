import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ButtonLink, RiskChip } from '../design/ui.jsx';
import Waveform from './Waveform.jsx';
import Gauge, { Spark } from './Gauge.jsx';
import { fmt, leadTime, metrics, model, scoredCase, SHOWCASE, SIGNAL_PLAIN, split, thresholds, clock, WARMUP } from './data.js';
import { TrendOne } from './parts.jsx';
import { TEAM } from './team.js';
import VxPage from './VxPage.jsx';

const LungsViz = lazy(() => import('../LungsViz'));
const hero = SHOWCASE[0].replay;
const trendRows = scoredCase(hero).filter((r) => r.minute >= WARMUP);
const trendLead = leadTime(hero);
const TREND_CURVES = [
  { id: 'score', label: 'Risk score', color: '#2dd4bf' },
  { id: 'spo2', label: 'SpO₂', color: '#6cb6ff', range: [85, 100] },
  { id: 'etco2', label: 'EtCO₂', color: '#a78bfa', range: [20, 60] },
  { id: 'vt', label: 'Tidal volume', color: '#f472b6', range: [150, 700] },
  { id: 'rr', label: 'Breathing rate', color: '#fbbf24', range: [6, 36] },
];

/** Steps through a recorded case on a loop so the hero shows real model output. */
function useLoop(length, intervalMs, start = 20) {
  const [i, setI] = useState(start);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setI(Math.min(length - 1, 66)); return undefined; }
    const t = window.setInterval(() => setI((v) => (v + 1 >= length ? start : v + 1)), intervalMs);
    return () => window.clearInterval(t);
  }, [length, intervalMs, start]);
  return i;
}

function Hero() {
  const rows = scoredCase(hero);
  const i = useLoop(rows.length, 350);
  const row = rows[i];
  const params = { rr: row.rr, vt: row.vt, pip: row.pip ?? 18, peep: row.peep ?? 5 };
  return (
    <header className="lx-hero">
      <div className="lx-hero-copy">
        <p className="vy-eyebrow lx-rise" style={{ '--i': 0 }}>Ventilator Yield &amp; Risk Alert-System</p>
        <h1 className="lx-rise" style={{ '--i': 1 }}>Early warning for <em>ventilatory failure</em>.</h1>
        <p className="lx-lede lx-rise" style={{ '--i': 2 }}>
          VYRA scores every ventilated bed each minute and flags deterioration before the event, with about a third of the false alarms of a rule-based score.
        </p>
        <div className="lx-cta lx-rise" style={{ '--i': 3 }}>
          <ButtonLink variant="primary" size="lg" href="/#replay">Launch demo</ButtonLink>
          <ButtonLink variant="ghost" size="lg" href="/#about">Read the model card</ButtonLink>
        </div>
      </div>
      <aside className="lx-live lx-rise" style={{ '--i': 4 }} aria-label="Live replay of a recorded case">
        <div className="lx-live-head">
          <span className="vy-eyebrow">Recorded case · VitalDB 116</span>
          <span className="vy-num lx-clock">{clock(row.minute)}</span>
        </div>
        <div className="lx-live-body">
          <Gauge score={row.score} amber={thresholds.amber} red={thresholds.red} level={row.level} size={168} />
          <div className="lx-live-side">
            <RiskChip level={row.level} />
            <p>{row.factors.length ? row.factors.map((f) => f.label).join(' + ') : 'No leading signal change'}</p>
            <dl className="lx-mini">
              <div><dt>SpO₂</dt><dd className="vy-num">{fmt(row.spo2)}</dd></div>
              <div><dt>EtCO₂</dt><dd className="vy-num">{fmt(row.etco2)}</dd></div>
              <div><dt>RR</dt><dd className="vy-num">{fmt(row.rr)}</dd></div>
            </dl>
          </div>
        </div>
        <Waveform kind="pressure" params={params} color="var(--vy-wave-pressure)" height={70} label="Airway pressure" className="lx-live-wave" />
        <p className="lx-live-note">Scores are real model output on a held-out recording. Waveform shape is illustrative.</p>
      </aside>
    </header>
  );
}

function Stats() {
  const m = metrics.model; const r = metrics.rule;
  const items = [
    [fmt(m.medianLeadMinutes), 'min', 'median lead time before the event', 'Held-out VitalDB cases'],
    [`${m.eventsWarned}/${m.events}`, '', 'events warned in advance', `${fmt(m.eventSensitivity * 100)}% of events`],
    [fmt(m.falseAlertsPerPatientDay, 1), '/day', 'false alerts per patient-day', `Rule-based score: ${fmt(r.falseAlertsPerPatientDay, 1)}`],
    [split.test.cases.toLocaleString('en'), '', 'held-out patients', `${fmt(m.monitoredPatientDays, 1)} monitored patient-days`],
  ];
  return (
    <section className="lx-stats" aria-label="Headline results on held-out data">
      {items.map(([v, u, l, s]) => (
        <div key={l}><b className="vy-num">{v}<small>{u}</small></b><span>{l}</span><em>{s}</em></div>
      ))}
    </section>
  );
}

const signals = Object.keys(model.signals);
const importance = (() => {
  const by = {};
  for (const { feature, gain } of model.importance) { const s = feature.slice(0, feature.lastIndexOf('_')); by[s] = (by[s] ?? 0) + gain; }
  const top = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const max = top[0][1];
  return top.map(([s, g]) => ({ s, w: g / max }));
})();

function Story() {
  const [step, setStep] = useState(0);
  const refs = useRef([]);
  const rows = scoredCase(hero);
  const evMin = hero.eventMinute;
  const lead = leadTime(hero);
  const idx = Math.min(rows.length - 1, evMin);
  useEffect(() => {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) setStep(Number(e.target.dataset.step)); });
    }, { rootMargin: '-45% 0px -45% 0px' });
    refs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);
  const copy = [
    ['01 · Signals', 'Nine readings, three derived.', `Breathing rate, tidal volume, minute ventilation, EtCO₂, airway pressures, PEEP, SpO₂ and heart rate are averaged each minute. RSBI, compliance and driving pressure are derived from them. For each, VYRA looks at the value now, the change against the last half hour, and the recent slope.`],
    ['02 · Model', 'A tree ensemble, trained on 5,520 recorded cases.', `Gradient-boosted decision trees read ${model.featureNames.length} features and output a risk score from 0 to 100 for onset of low SpO₂ or high EtCO₂ within the next hour. Exhaled CO₂ and breath size carry the most weight.`],
    ['03 · Early alert', 'Two thresholds, one plain-language reason.', `Past ${fmt(thresholds.amber, 1)} a bed goes on watch. Past ${fmt(thresholds.red, 1)} it is high risk. Every alert names the signals that drove it, so a clinician can judge it in seconds.`],
  ];
  return (
    <section className="lx-story" aria-label="How it works">
      <div className="lx-story-visual" aria-hidden="true">
        <div className={`lx-pane ${step === 0 ? 'on' : ''}`}>
          <div className="lx-sigs">{signals.map((s) => (
            <div key={s}><span>{SIGNAL_PLAIN[s]}</span><b className="vy-num">{fmt(rows[idx - 6]?.[s], s === 'etco2' || s === 'spo2' ? 0 : 0)}<small>{model.signals[s].unit}</small></b></div>
          ))}</div>
        </div>
        <div className={`lx-pane ${step === 1 ? 'on' : ''}`}>
          <p className="vy-eyebrow">What the model leans on</p>
          <ul className="lx-bars">{importance.map(({ s, w }, k) => (
            <li key={s} style={{ '--w': w, '--d': `${k * 60}ms` }}><span>{SIGNAL_PLAIN[s]}</span><i /></li>
          ))}</ul>
        </div>
        <div className={`lx-pane ${step === 2 ? 'on' : ''}`}>
          <p className="vy-eyebrow">VitalDB 116 · minutes 0 to {rows.at(-1).minute}</p>
          <Spark series={rows} index={idx} red={thresholds.red} width={420} height={150} level="red" />
          <p className="lx-pane-note">
            {lead ? <>First {lead.level === 'red' ? 'high-risk' : 'watch'} alert at minute <b className="vy-num">{lead.minute}</b>, event at minute <b className="vy-num">{evMin}</b>: <b className="vy-num">{lead.lead} min</b> of warning.</> : 'Event at minute ' + evMin}
          </p>
        </div>
      </div>
      <div className="lx-story-steps">
        {copy.map(([k, h, p], i) => (
          <article key={k} data-step={i} ref={(el) => { refs.current[i] = el; }} className={step === i ? 'on' : ''}>
            <p className="vy-eyebrow">{k}</p><h3>{h}</h3><p>{p}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function Results() {
  const m = metrics.model; const r = metrics.rule;
  const rows = [
    ['ROC AUC', fmt(m.rocAuc, 3), fmt(r.rocAuc, 3), true],
    ['Events warned in advance', `${m.eventsWarned} of ${m.events}`, `${r.eventsWarned} of ${r.events}`, false],
    ['Median lead time', `${fmt(m.medianLeadMinutes)} min`, `${fmt(r.medianLeadMinutes)} min`, false],
    ['False alerts per patient-day', fmt(m.falseAlertsPerPatientDay, 1), fmt(r.falseAlertsPerPatientDay, 1), true],
    ['Specificity', fmt(m.specificity * 100, 1) + '%', fmt(r.specificity * 100, 1) + '%', true],
  ];
  return (
    <section className="lx-results" aria-labelledby="res-h">
      <div>
        <p className="vy-eyebrow">Results</p>
        <h2 id="res-h">Fewer false alarms. Honest about what it misses.</h2>
        <p className="lx-lede">Held-out VitalDB test set: {split.test.cases} patients, {m.events} ventilatory events. The tree model beats the transparent rule-based score on ranking and on false alarms, but it still misses most events. This is a research prototype, and these numbers say why it is not a clinical tool.</p>
      </div>
      <table className="lx-table">
        <caption className="sr-only">Tree model compared with the rule-based score on the held-out test set</caption>
        <thead><tr><th scope="col">Metric</th><th scope="col">Tree model</th><th scope="col">Rule-based</th></tr></thead>
        <tbody>{rows.map(([k, a, b, better]) => (
          <tr key={k}><th scope="row">{k}</th><td className={`vy-num ${better ? 'win' : ''}`}>{a}</td><td className="vy-num">{b}</td></tr>
        ))}</tbody>
      </table>
      <p className="lx-foot">Highlighted cells mark where the tree model is clearly ahead. Event-level sensitivity is lower than the rule-based score (36% vs 45%), so the model buys fewer false alarms at some cost in coverage. A separate double-trigger forecast on RAMIC-I (Model B) reached AUROC 0.808 on 30 held-out patients; see the model card.</p>
    </section>
  );
}

export default function Landing() {
  const level = 'green';
  const team = useMemo(() => TEAM, []);
  return (
    <VxPage>
      <div className="lx">
        <Hero />
        <Stats />
        <section className="lx-lungs" aria-label="Respiratory model">
          <div className="lx-lungs-copy">
            <p className="vy-eyebrow">Live respiratory model</p>
            <h2>See what the numbers <em>describe</em>.</h2>
            <p className="lx-lede">An anatomical lung and airway model breathes at the displayed rate and shifts colour with the bed's risk level. Rotate it, peel back layers, or open it from any bed in the ward console.</p>
          </div>
          <Suspense fallback={<div className="lx-lungs-fallback" role="status">Loading anatomical model…</div>}>
            <LungsViz level={level} rate={14} badge="Illustrative" title="Respiratory model" subtitle="Animated from a resting rate" chips={[]} />
          </Suspense>
        </section>
        <Story />
        <Results />
        <section className="lx-trends" aria-labelledby="tr-h">
          <p className="vy-eyebrow">Trends · VitalDB case 116</p>
          <h2 id="tr-h">One graph, every signal.</h2>
          <p className="lx-lede">Risk score and the vitals behind it, side by side on a shared timeline. The score climbs before the recorded event, not after.</p>
          <TrendOne animate stepMs={1000} series={trendRows} index={trendRows.length - 1} curves={TREND_CURVES} amber={thresholds.amber} red={thresholds.red}
            eventMinute={hero.eventMinute} alertMinute={trendLead?.minute} />
        </section>
        <section className="lx-team" aria-labelledby="team-h">
          <p className="vy-eyebrow">Team</p>
          <h2 id="team-h">Built for a hackathon, held to a research standard.</h2>
          <ul>{team.map((p) => <li key={p.name}><b>{p.name}</b><span>{p.role}</span></li>)}</ul>
        </section>
        <section className="lx-final">
          <h2>Watch it catch a deterioration.</h2>
          <p>Replay a recorded case, scrub through it, and see exactly why each alert fired.</p>
          <ButtonLink variant="primary" size="lg" href="/#replay">Launch demo</ButtonLink>
        </section>
      </div>
    </VxPage>
  );
}
