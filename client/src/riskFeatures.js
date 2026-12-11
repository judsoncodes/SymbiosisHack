// Archived VitalDB research score for the legacy bench receiver.
// Mirrors client/scripts/riskmodel/features.py; keep signal limits and windows in sync.
// Used by the dashboard and by the API (server/risk.js) so the ESP32 can poll a score.

export const SIGNALS = {
  rr: ['breaths/min', 4, 60],
  vt: ['mL', 50, 1500],
  mv: ['L/min', 0.5, 30],
  etco2: ['mmHg', 10, 100],
  pip: ['cmH₂O', 3, 80],
  pplat: ['cmH₂O', 3, 70],
  peep: ['cmH₂O', 0, 30],
  spo2: ['%', 50, 100],
  hr: ['bpm', 25, 220],
};
export const DERIVED = ['rsbi', 'cdyn', 'dp'];
export const ALL_SIGNALS = [...Object.keys(SIGNALS), ...DERIVED];
export const SIGNAL_LABELS = {
  rr: 'Respiratory rate', vt: 'Tidal volume', mv: 'Minute ventilation', etco2: 'EtCO₂',
  pip: 'Peak pressure', pplat: 'Plateau pressure', peep: 'PEEP', spo2: 'SpO₂', hr: 'Heart rate',
  rsbi: 'Rapid shallow breathing index', cdyn: 'Compliance', dp: 'Driving pressure',
};
export const CURRENT_MINUTES = 5;
export const BASELINE_MINUTES = 30;
export const SLOPE_MINUTES = 15;
const MIN_POINTS = 3;

export const FEATURE_NAMES = ALL_SIGNALS.flatMap((signal) => ['now', 'delta', 'slope'].map((kind) => `${signal}_${kind}`));

const finite = Number.isFinite;

function median(values) {
  const sorted = values.filter(finite).sort((a, b) => a - b);
  if (!sorted.length) return NaN;
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Plausibility filter + derived signals for one minute row. */
export function cleanMinute(row) {
  const out = {};
  for (const [name, [, low, high]] of Object.entries(SIGNALS)) {
    const value = row?.[name];
    out[name] = finite(value) && value >= low && value <= high ? value : NaN;
  }
  out.rsbi = out.rr / (out.vt / 1000);
  const dp = out.pplat - out.peep;
  out.dp = dp > 0 && dp < 60 ? dp : NaN;
  const cdyn = out.vt / out.dp;
  out.cdyn = cdyn > 3 && cdyn < 200 ? cdyn : NaN;
  return out;
}

function slope(points) {
  let n = 0; let sx = 0; let sy = 0; let sxx = 0; let sxy = 0;
  for (const [x, y] of points) {
    if (!finite(y)) continue;
    n += 1; sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  const denominator = n * sxx - sx * sx;
  return n < MIN_POINTS || denominator <= 0 ? NaN : (n * sxy - sx * sy) / denominator;
}

/**
 * Features for the latest minute.
 * @param {Map<number, object>|Array<{minute:number}>} minutes per-minute medians keyed by minute index
 * @returns {number[]} values ordered as FEATURE_NAMES (NaN = unavailable)
 */
export function computeFeatures(minutes, at) {
  const byMinute = minutes instanceof Map ? minutes : new Map(minutes.map((row) => [row.minute, row]));
  const latest = at ?? Math.max(...byMinute.keys());
  const cleaned = new Map();
  const get = (minute) => {
    if (!cleaned.has(minute)) cleaned.set(minute, cleanMinute(byMinute.get(minute)));
    return cleaned.get(minute);
  };
  const features = [];
  for (const signal of ALL_SIGNALS) {
    const range = (from, count) => Array.from({ length: count }, (_, i) => get(from + i)[signal]);
    const recent = range(latest - CURRENT_MINUTES + 1, CURRENT_MINUTES);
    const now = recent.filter(finite).length >= 2 ? median(recent) : NaN;
    const base = range(latest - CURRENT_MINUTES - BASELINE_MINUTES + 1, BASELINE_MINUTES);
    const baseline = base.filter(finite).length >= MIN_POINTS * 2 ? median(base) : NaN;
    const trend = slope(Array.from({ length: SLOPE_MINUTES }, (_, i) => {
      const minute = latest - SLOPE_MINUTES + 1 + i;
      return [minute, get(minute)[signal]];
    }));
    features.push(now, now - baseline, trend);
  }
  return features;
}

function walk(tree, features, contributions) {
  let node = 0;
  while (tree.f[node] !== -1) {
    const feature = tree.f[node];
    let value = features[feature];
    let left;
    if (!finite(value)) {
      if (tree.d[node] === 2) { value = 0; left = value <= tree.t[node]; } else left = tree.d[node] === 1;
    } else left = value <= tree.t[node];
    const next = left ? tree.l[node] : tree.r[node];
    if (contributions) contributions[feature] += tree.v[next] - tree.v[node];
    node = next;
  }
  return tree.v[node];
}

/** Model probability (0-100) plus per-signal contributions (log-odds, Saabas attribution). */
export function scoreFeatures(model, features) {
  const contributions = new Array(features.length).fill(0);
  let logOdds = model.bias ?? 0;
  for (const tree of model.trees) logOdds += walk(tree, features, contributions);
  const bySignal = {};
  model.featureNames.forEach((name, index) => {
    const signal = name.slice(0, name.lastIndexOf('_'));
    bySignal[signal] = (bySignal[signal] ?? 0) + contributions[index];
  });
  return { score: 100 / (1 + Math.exp(-logOdds)), logOdds, contributions: bySignal };
}

/** Transparent early-warning points, mirrored from train_risk.py rule_score. */
export function ruleScore(features) {
  const f = Object.fromEntries(FEATURE_NAMES.map((name, i) => [name, features[i]]));
  const between = (v, a, b) => v >= a && v <= b;
  let points = 0;
  points += 2 * (f.rsbi_now > 105) + (between(f.rsbi_now, 80, 105) ? 1 : 0);
  points += 2 * (f.rr_now > 30) + (between(f.rr_now, 24, 30) ? 1 : 0);
  points += 2 * (f.etco2_now >= 45) + (f.etco2_delta >= 5);
  points += (f.etco2_slope > 0.3);
  points += 2 * (f.spo2_slope < -0.3) + (f.spo2_now < 94);
  points += (f.cdyn_delta < -8) + (f.pip_delta > 5);
  points += (f.vt_delta < -80) + (f.mv_delta < -1.5);
  return Math.min(100, (points / 12) * 100);
}

const describe = {
  rr: ['respiratory rate rising', 'respiratory rate falling'],
  vt: ['tidal volume rising', 'tidal volume falling'],
  mv: ['minute ventilation rising', 'minute ventilation falling'],
  etco2: ['EtCO₂ rising', 'EtCO₂ falling'],
  pip: ['peak pressure rising', 'peak pressure falling'],
  pplat: ['plateau pressure rising', 'plateau pressure falling'],
  peep: ['PEEP rising', 'PEEP falling'],
  spo2: ['SpO₂ trend rising', 'SpO₂ trending down'],
  hr: ['heart rate rising', 'heart rate falling'],
  rsbi: ['rapid shallow breathing', 'RSBI improving'],
  cdyn: ['compliance rising', 'compliance falling'],
  dp: ['driving pressure rising', 'driving pressure falling'],
};

/** Human-readable top factors, e.g. "EtCO₂ rising + tidal volume falling". */
export function topFactors(result, features, count = 2) {
  const index = (name) => FEATURE_NAMES.indexOf(name);
  return Object.entries(result.contributions)
    .filter(([, value]) => value > 0.02)
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([signal, value]) => {
      const delta = features[index(`${signal}_delta`)];
      const trend = features[index(`${signal}_slope`)];
      const direction = finite(delta) ? delta : trend;
      const [up, down] = describe[signal] ?? [signal, signal];
      return { signal, label: finite(direction) && direction < 0 ? down : up, weight: value };
    });
}

export function riskLevel(model, score) {
  if (score >= model.thresholds.red) return 'red';
  if (score >= model.thresholds.amber) return 'amber';
  return 'green';
}

/** Full assessment for the latest minute of a per-minute series. */
export function assess(model, minutes, at) {
  const features = computeFeatures(minutes, at);
  const available = Object.keys(SIGNALS).filter((signal) => finite(features[FEATURE_NAMES.indexOf(`${signal}_now`)]));
  const result = scoreFeatures(model, features);
  return {
    score: result.score,
    rule: ruleScore(features),
    level: riskLevel(model, result.score),
    factors: topFactors(result, features),
    available,
    features,
  };
}

// ----------------------------------------------------------- live aggregation

/**
 * Collects live readings into per-minute medians.
 * add(signal, t_ms, value) for any SIGNALS key; minutes() returns Map(minute -> row).
 */
export class MinuteAggregator {
  constructor(keepMinutes = 240) {
    this.keep = keepMinutes;
    this.buckets = new Map(); // minute -> {signal: number[]}
  }

  add(signal, tMs, value) {
    if (!Object.hasOwn(SIGNALS, signal) || !finite(value) || !finite(tMs)) return;
    const minute = Math.floor(tMs / 60000);
    let bucket = this.buckets.get(minute);
    if (!bucket) {
      bucket = {};
      this.buckets.set(minute, bucket);
      const oldest = minute - this.keep;
      for (const key of this.buckets.keys()) if (key < oldest) this.buckets.delete(key);
    }
    (bucket[signal] ??= []).push(value);
  }

  minutes() {
    const rows = new Map();
    for (const [minute, bucket] of this.buckets) {
      const row = { minute };
      for (const [signal, values] of Object.entries(bucket)) row[signal] = median(values);
      rows.set(minute, row);
    }
    return rows;
  }

  latestMinute() {
    return this.buckets.size ? Math.max(...this.buckets.keys()) : null;
  }
}
