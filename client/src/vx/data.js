import model from '../generated/risk-model.json';
import replays from '../generated/risk-replay.json';
import { scoreReplay } from '../riskData';

export { model };
export const thresholds = model.thresholds;
export const metrics = model.metrics;
export const split = model.split;

const byId = (id) => replays.cases.find((c) => c.id === id);
/** Three showcase recordings: two with a ventilatory event, one control with none. */
export const SHOWCASE = [
  { id: 'vitaldb-116', name: 'Early catch', blurb: 'The score crosses the alert lines ahead of the recorded event at minute 67.' },
  { id: 'vitaldb-146', name: 'Late event', blurb: 'A long quiet stretch, then an event at minute 120. Step through and see whether it was warned.' },
  { id: 'vitaldb-7', name: 'Control', blurb: 'No event in the whole recording. Shows what quiet looks like and any false alarms.' },
].map((s) => ({ ...s, replay: byId(s.id) }));

const cache = new Map();
export function scoredCase(replay) {
  if (!cache.has(replay.id)) cache.set(replay.id, scoreReplay(replay));
  return cache.get(replay.id);
}

/** Features need a 30-minute baseline, so scores before this minute are warm-up and are not treated as alerts. */
export const WARMUP = model.windows.baselineMinutes;
const rank = { green: 0, amber: 1, red: 2 };
/** Level transitions plus the event, in order. Used by the timeline and "jump to next event". */
export function caseEvents(replay) {
  const rows = scoredCase(replay);
  const list = [];
  for (let i = 1; i < rows.length; i += 1) {
    if (rows[i - 1].minute >= WARMUP && rank[rows[i].level] > rank[rows[i - 1].level]) {
      list.push({ index: i, minute: rows[i].minute, kind: rows[i].level, score: rows[i].score, factors: rows[i].factors.map((f) => f.label) });
    }
  }
  if (replay.eventMinute != null) {
    const index = rows.findIndex((r) => r.minute >= replay.eventMinute);
    if (index >= 0) list.push({ index, minute: replay.eventMinute, kind: 'event', score: rows[index].score, factors: [] });
  }
  return list.sort((a, b) => a.index - b.index);
}

export function leadTime(replay) {
  if (replay.eventMinute == null) return null;
  const rows = scoredCase(replay);
  const pre = rows.filter((r) => r.minute >= WARMUP && r.minute < replay.eventMinute);
  const hit = pre.find((r) => r.level === 'red') ?? pre.find((r) => r.level !== 'green');
  return hit ? { minute: hit.minute, level: hit.level, lead: replay.eventMinute - hit.minute } : null;
}

export const startIndex = (replay) => Math.max(0, scoredCase(replay).findIndex((r) => r.minute >= WARMUP));
export const fmt = (v, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : '—');
export const clock = (minute) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** Plain-clinical one-liners for each signal's contribution. */
export const SIGNAL_PLAIN = {
  rr: 'breathing rate', vt: 'breath size (tidal volume)', mv: 'minute ventilation', etco2: 'exhaled CO₂',
  pip: 'peak airway pressure', pplat: 'plateau pressure', peep: 'PEEP', spo2: 'blood oxygen (SpO₂)', hr: 'heart rate',
  rsbi: 'rapid shallow breathing (RSBI)', cdyn: 'lung compliance', dp: 'driving pressure',
};
