import { Badge, ButtonLink } from '../design/ui.jsx';
import { fmt, metrics, model, split, thresholds } from './data.js';
import VxPage from './VxPage.jsx';

const sections = [
  ['overview', 'Overview'], ['data', 'Data sources'], ['eval', 'Evaluation'], ['limits', 'Limitations'], ['use', 'Intended use'],
];

function Table({ caption, head, rows, strong }) {
  return (
    <table className="mc-table">
      <caption>{caption}</caption>
      <thead><tr>{head.map((h, i) => <th key={h} scope="col" className={i ? 'num' : ''}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r[0]}>{r.map((c, i) => (i === 0 ? <th scope="row" key={i}>{c}</th> : <td key={i} className={`vy-num num ${strong === i ? 'strong' : ''}`}>{c}</td>))}</tr>
      ))}</tbody>
    </table>
  );
}

function ModelCardInner() {
  const m = metrics.model; const r = metrics.rule;
  return (
    <div className="mc">
      <div className="mc-banner" role="note">
        <Badge tone="solid">Research prototype</Badge>
        <span>Not a medical device. Not for clinical use. It does not replace clinical judgement, certified alarms or ventilator safety systems.</span>
      </div>
      <div className="mc-layout">
        <nav className="mc-nav" aria-label="Sections">
          <p className="vy-eyebrow">Model card</p>
          {sections.map(([id, label]) => <a key={id} href={`#${id}-sec`} onClick={(e) => { e.preventDefault(); document.getElementById(`${id}-sec`)?.scrollIntoView({ behavior: 'smooth' }); }}>{label}</a>)}
        </nav>
        <article className="mc-body">
          <section id="overview-sec">
            <p className="vy-eyebrow">About</p>
            <h1>VYRA risk models</h1>
            <p className="mc-lede">VYRA (Ventilator Yield &amp; Risk Alert-System) is a retrospective research project on early warning for ventilatory deterioration. It contains two separately evaluated models and a synthetic bench demonstration.</p>
            <dl className="mc-facts">
              <div><dt>Model A · Ventilatory failure risk</dt><dd>Gradient-boosted trees, 36 features. Predicts onset within {model.windows.horizonMinutes} min of SpO₂ &lt; 90% for at least 2 min, or EtCO₂ ≥ 50 mmHg for at least 3 min. Trained {model.trainedAt}.</dd></div>
              <div><dt>Model B · Double-trigger forecast</dt><dd>LightGBM on RAMIC-I v3.0 interval summaries. Forecasts a double-trigger asynchrony in the next 10-minute interval. Absolute SpO₂ is excluded from inputs.</dd></div>
              <div><dt>Bench demo</dt><dd>Gradient-boosted stumps on synthetic flow and pressure waveforms. Demonstrates the pipeline only.</dd></div>
            </dl>
          </section>

          <section id="data-sec">
            <h2>Data sources</h2>
            <ul className="mc-list">
              <li><b>VitalDB Open Dataset</b> (Lee et al., <i>Scientific Data</i>, 2022), CC BY 4.0. Retrospective surgical recordings. {(split.train.cases + split.validation.cases + split.test.cases).toLocaleString('en')} cases split by patient: {split.train.cases.toLocaleString('en')} train, {split.validation.cases.toLocaleString('en')} validation, {split.test.cases.toLocaleString('en')} held-out test. Used for Model A and the replay cases.</li>
              <li><b>RAMIC-I v3.0</b> (Santos Pulpón et al., 2025), CC BY 4.0, <a href="https://doi.org/10.34810/DATA2509" target="_blank" rel="noreferrer">doi:10.34810/DATA2509</a>. Historical ICU ventilator summaries with algorithm-derived asynchrony annotations. Used for Model B and the ICU data page.</li>
              <li><b>Synthetic bench waveforms</b> from the project's simulator, for the bench demo only.</li>
              <li><b>Lung model:</b> Human Reference Atlas “Lung, Male” v1.3 (NIH 3D), CC BY 4.0, decimated.</li>
            </ul>
          </section>

          <section id="eval-sec">
            <h2>Evaluation</h2>
            <h3>Model A · VitalDB, held-out test set</h3>
            <p className="mc-note">{split.test.cases} patients, {fmt(m.monitoredPatientDays, 1)} monitored patient-days, {m.events} ventilatory events. Alert thresholds: watch {fmt(thresholds.amber, 2)}, high risk {fmt(thresholds.red, 2)}.</p>
            <Table caption="Model A compared with a transparent rule-based score" head={['Metric', 'Tree model', 'Rule-based']} strong={1} rows={[
              ['ROC AUC', fmt(m.rocAuc, 3), fmt(r.rocAuc, 3)],
              ['Average precision', fmt(m.averagePrecision, 3), fmt(r.averagePrecision, 3)],
              ['Event sensitivity', `${fmt(m.eventSensitivity * 100)}% (${m.eventsWarned}/${m.events})`, `${fmt(r.eventSensitivity * 100)}% (${r.eventsWarned}/${r.events})`],
              ['Window sensitivity', `${fmt(m.sensitivity * 100, 1)}%`, `${fmt(r.sensitivity * 100, 1)}%`],
              ['Specificity', `${fmt(m.specificity * 100, 1)}%`, `${fmt(r.specificity * 100, 1)}%`],
              ['Median lead time', `${fmt(m.medianLeadMinutes)} min`, `${fmt(r.medianLeadMinutes)} min`],
              ['False alerts per patient-day', fmt(m.falseAlertsPerPatientDay, 2), fmt(r.falseAlertsPerPatientDay, 2)],
            ]} />
            <h3>Model B · RAMIC-I v3.0, locked test set</h3>
            <p className="mc-note">30 evaluable held-out patients, 13,792 eligible intervals, 95.78 scored patient-days. Patient-level 95% confidence intervals from 1,000 bootstrap samples. Event-onset lead time was unavailable from interval-level labels.</p>
            <Table caption="Model B at the frozen threshold" head={['Metric', 'LightGBM', 'Logistic regression', 'Previous-interval baseline']} strong={1} rows={[
              ['AUROC', '0.808 (0.771–0.834)', '0.789 (0.752–0.815)', '0.744 (0.707–0.774)'],
              ['AUPRC', '0.677 (0.577–0.746)', '0.640 (0.539–0.712)', '0.601 (0.490–0.679)'],
              ['Sensitivity', '50.4%', '43.2%', '45.8%'],
              ['Specificity', '89.2%', '90.7%', '91.1%'],
              ['False alerts per patient-day', '10.76', '9.22', '8.83'],
            ]} />
            <h3>Bench demo · synthetic holdout</h3>
            <p className="mc-note">Detected all 12 scripted ventilation changes with a median delay of 14 s and no false alerts across six steady runs. Train and holdout runs come from the same simulator, so this shows the pipeline works, not that it generalises to patients.</p>
          </section>

          <section id="limits-sec">
            <h2>Limitations</h2>
            <ul className="mc-list">
              <li><b>Model A misses most events.</b> It warned in advance for {m.eventsWarned} of {m.events} events ({fmt(m.eventSensitivity * 100)}%), and its ROC AUC of {fmt(m.rocAuc, 3)} is modest. Its advantage over the rule-based score is fewer false alerts, not better coverage.</li>
              <li><b>False alerts are still frequent.</b> {fmt(m.falseAlertsPerPatientDay, 1)} per patient-day for Model A and 10.8 for Model B would be a heavy burden on a real ward.</li>
              <li><b>Retrospective only.</b> Nothing here has been tested prospectively or in a clinical workflow.</li>
              <li><b>Population mismatch.</b> VitalDB is intraoperative surgical data from one centre, not long-stay ICU ventilation. RAMIC-I is a single-centre ICU cohort.</li>
              <li><b>Outcome definitions are proxies.</b> Model A's outcome is a threshold rule on SpO₂ and EtCO₂. Model B's labels are algorithm-derived, with selective censoring of intervals.</li>
              <li><b>Resolution.</b> Model A uses one reading per minute. Waveform traces in the interface are modelled from those values and are illustrative.</li>
              <li><b>Explanations are not causal.</b> “Why flagged” shows which signals moved the score, not why the patient is deteriorating.</li>
              <li><b>Demo beds are replays.</b> The ward console replays recorded cases as simulated beds. No live patient data is processed.</li>
            </ul>
          </section>

          <section id="use-sec">
            <h2>Intended use</h2>
            <p className="mc-lede">Research, education and demonstration of retrospective early-warning methods. Not intended for diagnosis, treatment decisions, patient monitoring or alarm management.</p>
            <div className="mc-cta"><ButtonLink variant="primary" href="/#replay">Open the replay</ButtonLink><ButtonLink href="/#dashboard">Ward console</ButtonLink></div>
          </section>
        </article>
      </div>
    </div>
  );
}

export default function ModelCard() { return <VxPage><ModelCardInner /></VxPage>; }
