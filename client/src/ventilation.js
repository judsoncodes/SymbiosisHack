export const alertThreshold = 65;
export const featureNames = ['Breathing rate rise', 'Tidal volume fall', 'Residual expiratory flow'];

export const demoScenarios = [
  { id: 'fast-shallow', name: 'Faster, shallower breaths' },
  { id: 'incomplete-expiration', name: 'Incomplete expiration pattern' },
  { id: 'steady', name: 'Regular ventilation' },
  { id: 'signal-loss', name: 'Flow sensor dropout' },
];

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

export function sigmoid(value) {
  return 1 / (1 + Math.exp(-value));
}

export function modelScore(model, features) {
  const logOdds = model.trees.reduce((score, tree) => (
    score + (features[tree.feature] <= tree.cut ? tree.left : tree.right)
  ), model.bias);
  return 100 * sigmoid(logOdds);
}

export function extractBreaths(samples) {
  const breaths = [];
  let previous = null;
  let breath = null;

  for (const sample of samples) {
    const valid = Number.isFinite(sample.flow);
    const gap = previous && sample.time - previous.time > 300;
    if (!valid || gap) {
      if (previous && Number.isFinite(previous.flow)) breaths.push({ time: sample.time, gap: true });
      breath = null;
      previous = valid ? sample : null;
      continue;
    }
    const startsInspiration = previous && sample.flow > 2 && previous.flow <= 2;
    if (startsInspiration) {
      if (breath?.exhaling) {
        const duration = (sample.time - breath.time) / 1000;
        if (duration >= 0.8 && duration <= 12 && breath.volume > 30) {
          breaths.push({
            time: sample.time,
            rate: 60 / duration,
            volume: breath.volume,
            residual: median(breath.expiratoryTail.slice(-4)),
            peakPressure: breath.peakPressure,
          });
        }
      }
      breath = { time: sample.time, volume: 0, exhaling: false, expiratoryTail: [], peakPressure: null };
    }
    if (breath) {
      if (Number.isFinite(sample.pressure)) breath.peakPressure = Math.max(breath.peakPressure ?? -Infinity, sample.pressure);
      if (sample.flow < -2) breath.exhaling = true;
      if (breath.exhaling) {
        breath.expiratoryTail.push(Math.max(0, -sample.flow));
      } else if (previous && !startsInspiration) {
        const seconds = (sample.time - previous.time) / 1000;
        breath.volume += (Math.max(previous.flow, 0) + Math.max(sample.flow, 0)) / 2 * seconds * 1000 / 60;
      }
    }
    previous = sample;
  }
  return breaths;
}

export function breathFeatures(breaths) {
  const baseline = [];
  let recent = [];
  return breaths.map((breath) => {
    if (breath.gap) {
      recent = [];
      return breath;
    }
    if (baseline.length < 4) baseline.push(breath);
    recent = [...recent.slice(-2), breath];
    if (baseline.length < 4 || recent.length < 3) return breath;
    const rateRise = median(recent.map(({ rate }) => rate)) / median(baseline.map(({ rate }) => rate)) - 1;
    const volumeFall = 1 - median(recent.map(({ volume }) => volume)) / median(baseline.map(({ volume }) => volume));
    const residualRise = median(recent.map(({ residual }) => residual)) - median(baseline.map(({ residual }) => residual));
    return { ...breath, features: [rateRise, volumeFall, residualRise] };
  });
}

function ruleScore([rateRise, volumeFall, residualRise]) {
  const rapidShallow = Math.min(Math.max(rateRise, 0) / 0.36, Math.max(volumeFall, 0) / 0.26);
  return Math.round(Math.min(100, 100 * Math.max(rapidShallow, residualRise / 8)));
}

export function scoreBreaths(rows, model) {
  return rows.map((row) => row.features ? {
    ...row, rule: ruleScore(row.features), ml: modelScore(model, row.features),
  } : row);
}

export function firstAlert(rows, key) {
  let high = 0;
  return rows.find((row) => {
    high = row[key] >= alertThreshold ? high + 1 : 0;
    return high >= 2;
  });
}

export function observedChange([rateRise, volumeFall, residualRise]) {
  if (residualRise >= 4) return 'More expiratory flow remains before the next breath.';
  if (rateRise >= 0.12 && volumeFall >= 0.12) return 'Breaths are getting faster while tidal volume falls.';
  if (volumeFall >= 0.12) return 'Tidal volume is below the starting baseline.';
  if (rateRise >= 0.12) return 'Breathing rate is above the starting baseline.';
  return 'Review the flow waveform against the starting baseline.';
}

function randomGenerator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function simulateRun(scenario, seed) {
  const random = randomGenerator(seed);
  const baseRate = 12 + random() * 9;
  const baseVolume = 340 + random() * 220;
  const strength = 0.8 + random() * 0.4;
  const onset = 31000 + random() * 6500;
  const oxygenDrop = 75000 + random() * 3000;
  const samples = [];
  let nextBreath = 0;
  let start = 0;
  let duration = 0;
  let volume = 0;
  let residual = 0;
  let progress = 0;

  for (let time = 0; time <= 95000; time += 50) {
    if (time >= nextBreath) {
      start = time;
      progress = Math.min(1, Math.max(0, (time - onset) / 21000));
      const drift = Math.sin(time / 17000 + seed) * 0.07;
      const fast = scenario === 'fast-shallow' ? strength * progress : 0;
      const obstructed = scenario === 'incomplete-expiration' ? strength * progress : 0;
      const rate = baseRate * (1 + drift + fast * 0.68 + obstructed * 0.17 + (random() - 0.5) * 0.08);
      duration = 60000 / rate;
      nextBreath = start + duration;
      volume = baseVolume * (1 - drift * 0.5 - fast * 0.49 + (random() - 0.5) * 0.1);
      residual = obstructed * 12;
    }
    const fraction = (time - start) / duration;
    const inspiration = 0.34;
    const flow = fraction < inspiration
      ? Math.sin(Math.PI * fraction / inspiration) * volume * 60 / 1000 / (duration / 1000 * inspiration) * Math.PI / 2
      : -Math.sin(Math.PI * (fraction - inspiration) / (1 - inspiration)) * 22 - residual;
    const hasDropout = scenario === 'signal-loss' && time >= 42000 && time < 55000;
    const deteriorating = scenario === 'fast-shallow' || scenario === 'incomplete-expiration';
    samples.push({
      time,
      flow: hasDropout ? null : flow + (random() - 0.5) * 0.65,
      pressure: hasDropout ? null : 5 + Math.max(0, flow) * 0.22 + residual * 0.65,
      oxygen: 97 - (deteriorating ? Math.min(8, Math.max(0, Math.floor((time - oxygenDrop) / 2000))) : 0),
    });
  }
  return { samples, onset: Math.round(onset), oxygenDrop: Math.round(oxygenDrop) };
}

export function parseWaveformCsv(text) {
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const names = header?.replace(/^\uFEFF/, '').split(',').map((field) => field.trim());
  if (!names?.includes('t_ms') || !names.includes('flow_lpm')) {
    throw new Error('CSV needs t_ms and flow_lpm columns. pressure_cmh2o and spo2_pct are optional.');
  }
  if (lines.length < 2 || lines.length > 30000) throw new Error('Use a waveform clip with 2 to 30,000 samples.');
  const indexes = ['t_ms', 'flow_lpm', 'pressure_cmh2o', 'spo2_pct'].map((name) => names.indexOf(name));
  let previous = -1;
  return lines.map((line, index) => {
    const fields = line.split(',');
    const [time, flow, pressure, oxygen] = indexes.map((column) => {
      const value = fields[column]?.trim();
      return value ? Number(value) : null;
    });
    if (!Number.isFinite(time) || time <= previous || time < 0
      || [flow, pressure, oxygen].some((value) => value !== null && !Number.isFinite(value))
      || (oxygen != null && (oxygen < 0 || oxygen > 100))) {
      throw new Error(`Check timestamps and numeric values on CSV line ${index + 2}.`);
    }
    previous = time;
    return { time, flow, pressure, oxygen };
  });
}
