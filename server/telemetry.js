const { timingSafeEqual } = require('node:crypto');

const channels = {
  imu: ['ax_g', 'ay_g', 'az_g', 'gx_dps', 'gy_dps', 'gz_dps', 'motion_g', 'rr_breaths_min'],
  pulse_ox: ['pulse_bpm', 'spo2_pct', 'red_counts', 'ir_counts'],
  environment: ['ambient_pressure_hpa', 'sensor_temp_c'],
  pressure: ['pressure_cmh2o', 'raw_adc'],
  flow: ['flow_lpm'],
  // Numerics read from the ventilator data port (MEDIBUS / Hamilton / Philips) or an inline sensor.
  vent: ['rr_breaths_min', 'vt_ml', 'mv_lpm', 'pip_cmh2o', 'pplat_cmh2o', 'peep_cmh2o', 'etco2_mmhg'],
  // Sidestream capnography module.
  capno: ['etco2_mmhg', 'co2_mmhg'],
};
const maximumSamples = 2000;
const maximumDevices = 16;

function validId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

function parseSample(sample) {
  if (!sample || !Object.hasOwn(channels, sample.sensor)
    || !Number.isSafeInteger(sample.t_ms) || sample.t_ms < 0
    || (sample.valid !== undefined && typeof sample.valid !== 'boolean')) return null;

  const fields = channels[sample.sensor].filter((field) => Object.hasOwn(sample, field));
  if ((!fields.length && sample.valid !== false)
    || fields.some((field) => sample[field] !== null && !Number.isFinite(sample[field]))) return null;
  if (sample.spo2_pct != null && (sample.spo2_pct < 0 || sample.spo2_pct > 100)) return null;
  if (sample.pulse_bpm < 0 || sample.rr_breaths_min < 0) return null;

  return {
    t_ms: sample.t_ms,
    sensor: sample.sensor,
    valid: sample.valid ?? true,
    ...Object.fromEntries(fields.map((field) => [field, sample[field]])),
  };
}

module.exports = function mountTelemetry(app, { onSamples } = {}) {
  const key = Buffer.from(process.env.BENCH_TELEMETRY_KEY || '');
  if (!key.length) throw new Error('Set BENCH_TELEMETRY_KEY to enable bench telemetry.');
  const devices = new Map();

  app.post('/readings', (request, response) => {
    const suppliedKey = Buffer.from(request.get('x-telemetry-key') || '');
    if (suppliedKey.length !== key.length || !timingSafeEqual(suppliedKey, key)) {
      return response.status(401).json({ error: 'Invalid telemetry key.' });
    }

    const { device_id, session_id, sequence, samples } = request.body || {};
    if (!validId(device_id) || !validId(session_id) || !Number.isSafeInteger(sequence)
      || sequence < 0 || !Array.isArray(samples) || samples.length < 1 || samples.length > 256) {
      return response.status(400).json({ error: 'Use a device ID, session ID, sequence, and 1–256 samples.' });
    }

    const parsed = samples.map(parseSample);
    if (parsed.includes(null)) return response.status(400).json({ error: 'Invalid sensor sample.' });

    const previous = devices.get(device_id);
    if (previous?.sessionId === session_id && sequence <= previous.sequence) {
      return response.json({ accepted: 0, latest_sequence: previous.sequence });
    }
    if (previous?.retiredSessions.has(session_id)) {
      return response.status(409).json({ error: 'This device has started a newer session.' });
    }
    if (!previous && devices.size >= maximumDevices) {
      return response.status(429).json({ error: 'Bench receiver has reached its device limit.' });
    }

    const sameSession = previous?.sessionId === session_id;
    const retiredSessions = new Set(previous?.retiredSessions);
    if (previous && !sameSession) retiredSessions.add(previous.sessionId);
    if (retiredSessions.size > 32) retiredSessions.delete(retiredSessions.values().next().value);
    const receivedAt = Date.now();
    const incomingChannels = new Set(parsed.map(({ sensor }) => sensor));
    const channelUpdates = sameSession ? { ...previous.channelUpdates } : {};
    for (const sensor of incomingChannels) channelUpdates[sensor] = receivedAt;
    const history = [...(sameSession ? previous.samples : []), ...parsed]
      .sort((first, second) => first.t_ms - second.t_ms);

    devices.set(device_id, {
      sessionId: session_id,
      sequence,
      receivedAt,
      retiredSessions,
      channelUpdates,
      samples: history.slice(-maximumSamples),
    });
    onSamples?.(device_id, session_id, parsed);
    return response.status(202).json({ accepted: parsed.length, latest_sequence: sequence });
  });

  app.get('/readings', (request, response) => {
    response.set('Cache-Control', 'no-store');
    const requestedDevice = request.query.device_id;
    const deviceList = [...devices.keys()];
    const deviceId = typeof requestedDevice === 'string' && devices.has(requestedDevice)
      ? requestedDevice
      : deviceList[0];
    const device = devices.get(deviceId);
    return response.json({
      devices: deviceList,
      device_id: deviceId ?? null,
      session_id: device?.sessionId ?? null,
      sequence: device?.sequence ?? null,
      age_ms: device ? Date.now() - device.receivedAt : null,
      channel_age_ms: Object.fromEntries(Object.entries(device?.channelUpdates ?? {})
        .map(([sensor, receivedAt]) => [sensor, Date.now() - receivedAt])),
      samples: device?.samples ?? [],
    });
  });
};
