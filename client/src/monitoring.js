import replayCsv from '../../respiratory-demo-replay.csv?raw';

export const phases = [
  { id: 'acute', name: 'Acute', rates: 'Pulse 100–130 bpm · Breathing 20–30/min' },
  { id: 'stabilization', name: 'Stabilization', rates: 'Pulse 60–100 bpm · Breathing 12–20/min' },
  { id: 'weaning', name: 'Weaning', rates: 'Pulse trend · Breathing 12–20/min' },
  { id: 'recovery', name: 'Recovery', rates: 'Pulse 60–100 bpm · Breathing 12–20/min' },
];

export const eventDetails = {
  chest_motion_changed: ['Chest motion changed', 'Rapid, irregular movement obscured the breathing cycles.', 'review'],
  spo2_below_demo_range: ['SpO₂ below demo range', 'Estimated saturation stayed below the replay limit.', 'attention'],
  rr_above_demo_range: ['Breathing rate above demo range', 'The replay shows faster, smaller chest-motion cycles.', 'attention'],
  sustained_low_motion: ['Sustained low chest motion', 'The chest trace stayed near flat. Check sensor placement.', 'review'],
  ppg_signal_unavailable: ['Pulse ox signal unavailable', 'Pulse and estimated SpO₂ are unavailable for this sample.', 'signal'],
  pulse_above_demo_range: ['Pulse above demo range', 'Pulse stayed above the replay limit.', 'review'],
  pulse_below_demo_range: ['Pulse below demo range', 'Pulse stayed below the replay limit.', 'review'],
};

const scenarioNames = {
  acute_regular: 'Regular low-amplitude motion',
  acute_motion: 'Rapid chest movement',
  stabilization_regular: 'Stable readings',
  stabilization_low_spo2: 'Falling oxygen saturation',
  stabilization_high_pulse: 'Rising pulse',
  weaning_regular: 'Stable readings',
  weaning_fast_shallow: 'Fast, smaller chest cycles',
  recovery_regular: 'Stable readings',
  recovery_low_motion: 'Sustained low motion',
  recovery_sensor_loss: 'Pulse ox signal loss',
  recovery_low_pulse: 'Falling pulse',
};

const [, ...replayLines] = replayCsv.trim().split(/\r?\n/);
const grouped = new Map();
for (const line of replayLines) {
  const [id, phase, time, , pulse, rate, oxygen, motion, imu, ppg, event] = line.split(',');
  if (!grouped.has(id)) grouped.set(id, { id, phase, name: scenarioNames[id], rows: [] });
  grouped.get(id).rows.push({
    time: Number(time),
    pulse: pulse === '' ? null : Number(pulse),
    rate: rate === '' ? null : Number(rate),
    oxygen: oxygen === '' ? null : Number(oxygen),
    motion,
    imu: imu === 'true',
    ppg: ppg === 'true',
    event,
  });
}
export const scenarios = [...grouped.values()];

export function formatTime(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export function illustrativeMotion(rows) {
  const points = [];
  const end = rows.at(-1)?.time ?? 0;
  let rowIndex = 0;
  let phase = 0;
  for (let time = 0; time <= end; time += 50) {
    if (rows[rowIndex + 1]?.time <= time) rowIndex += 1;
    const row = rows[rowIndex];
    phase += (row.rate ?? 18) / 60 * 0.05 * 2 * Math.PI;
    let amplitude = 0.7;
    if (row.motion.includes('small')) amplitude = 0.36;
    if (row.motion === 'near_flat_motion') amplitude = 0.025;
    const wave = Math.sin(phase) + 0.16 * Math.sin(2 * phase);
    const irregular = Math.sin(time / 95) * Math.sin(time / 360);
    const value = row.motion === 'rapid_irregular_movement' ? irregular : amplitude * wave;
    points.push({ time, value: row.imu ? value : null });
  }
  return points;
}

export function liveSnapshot(feed) {
  const samples = feed?.samples ?? [];
  const fresh = (sensor) => feed?.channel_age_ms?.[sensor] < 6000;
  const ppg = samples.findLast((sample) => sample.sensor === 'pulse_ox');
  const imu = samples.findLast((sample) => sample.sensor === 'imu');
  const environment = samples.findLast((sample) => sample.sensor === 'environment');
  const pressure = samples.findLast((sample) => sample.sensor === 'pressure');
  const rate = samples.findLast((sample) => sample.sensor === 'imu'
    && Object.hasOwn(sample, 'rr_breaths_min'));
  const ppgUsable = fresh('pulse_ox') && ppg?.valid;
  const imuUsable = fresh('imu') && imu?.valid;
  return {
    pulse: ppgUsable ? ppg.pulse_bpm ?? null : null,
    oxygen: ppgUsable ? ppg.spo2_pct ?? null : null,
    rate: imuUsable && rate?.valid && imu.t_ms - rate.t_ms < 6000 ? rate.rr_breaths_min ?? null : null,
    ppg: Boolean(ppgUsable),
    imu: Boolean(imuUsable),
    environment: fresh('environment') && environment?.valid ? environment : null,
    pressure: fresh('pressure') && pressure?.valid ? pressure : null,
  };
}

export function liveSeries(samples, chart, gyroAxis) {
  if (chart === 'flow' || chart === 'pressure') {
    const flow = chart === 'flow';
    const field = flow ? 'flow_lpm' : 'pressure_cmh2o';
    return {
      points: samples.filter(({ sensor }) => sensor === chart)
        .map((sample) => ({ time: sample.t_ms, value: sample.valid ? sample[field] ?? null : null })),
      title: flow ? 'Airflow' : 'Bench pressure',
      unit: flow ? 'L/min' : 'cmH₂O',
    };
  }
  if (chart === 'motion') {
    const hasMotion = samples.some((sample) => Number.isFinite(sample.motion_g));
    const field = hasMotion ? 'motion_g' : gyroAxis;
    return {
      points: samples.filter(({ sensor }) => sensor === 'imu')
        .map((sample) => ({ time: sample.t_ms, value: sample.valid ? sample[field] ?? null : null })),
      title: hasMotion ? 'Chest motion' : `Gyroscope ${gyroAxis[1].toUpperCase()}`,
      unit: hasMotion ? 'g' : '°/s',
    };
  }
  const field = chart === 'pulse' ? 'pulse_bpm' : 'spo2_pct';
  return {
    points: samples.filter(({ sensor }) => sensor === 'pulse_ox')
      .map((sample) => ({ time: sample.t_ms, value: sample.valid ? sample[field] ?? null : null })),
    title: chart === 'pulse' ? 'Pulse rate' : 'Estimated SpO₂',
    unit: chart === 'pulse' ? 'bpm' : '%',
  };
}
