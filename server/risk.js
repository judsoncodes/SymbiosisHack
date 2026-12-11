// Archived VitalDB research scorer for the optional ESP32 bench receiver.
// Aggregates incoming samples into per-minute medians and scores them with the
// exported model. GET /risk returns green/amber/red so the ESP32 can drive an LED/buzzer.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const clientSource = path.join(__dirname, '..', 'client', 'src');
const modelPath = process.env.RISK_MODEL_PATH
  || path.join(clientSource, 'generated', 'risk-model.json');
const FLOW_BUFFER_MS = 20000;

module.exports = async function createRisk() {
  const shared = await import(pathToFileURL(path.join(clientSource, 'riskFeatures.js')).href);
  const { extractBreaths } = await import(pathToFileURL(path.join(clientSource, 'ventilation.js')).href);
  let model = null;
  try {
    model = JSON.parse(fs.readFileSync(modelPath, 'utf8'));
    console.log(`Risk model loaded: ${model.trees.length} trees from ${modelPath}`);
  } catch (error) {
    console.warn(`Risk model unavailable (${error.message}). Train it with client/scripts/riskmodel/train_risk.py.`);
  }
  const devices = new Map();

  function state(deviceId, sessionId) {
    let device = devices.get(deviceId);
    if (!device || device.sessionId !== sessionId) {
      device = { sessionId, minutes: new shared.MinuteAggregator(), flow: [], pressure: new Map(), lastBreath: -1 };
      devices.set(deviceId, device);
    }
    return device;
  }

  function ingest(deviceId, sessionId, samples) {
    const device = state(deviceId, sessionId);
    const add = (signal, t, value) => device.minutes.add(signal, t, value);
    for (const sample of samples) {
      if (sample.valid === false) continue;
      const t = sample.t_ms;
      switch (sample.sensor) {
        case 'vent': // numerics read from the ventilator's data port (e.g. MEDIBUS)
          add('rr', t, sample.rr_breaths_min);
          add('vt', t, sample.vt_ml);
          add('mv', t, sample.mv_lpm);
          add('pip', t, sample.pip_cmh2o);
          add('pplat', t, sample.pplat_cmh2o);
          add('peep', t, sample.peep_cmh2o);
          add('etco2', t, sample.etco2_mmhg);
          break;
        case 'capno':
          add('etco2', t, sample.etco2_mmhg);
          break;
        case 'pulse_ox':
          add('spo2', t, sample.spo2_pct);
          add('hr', t, sample.pulse_bpm);
          break;
        case 'pressure':
          if (Number.isFinite(sample.pressure_cmh2o)) device.pressure.set(t, sample.pressure_cmh2o);
          break;
        case 'flow':
          if (Number.isFinite(sample.flow_lpm)) device.flow.push({ time: t, flow: sample.flow_lpm });
          break;
        default:
      }
    }
    if (device.flow.length) breathsFromFlow(device, add);
  }

  // Inline flow sensor: derive breath-by-breath RR, Vt, minute ventilation and peak pressure.
  function breathsFromFlow(device, add) {
    device.flow.sort((a, b) => a.time - b.time);
    const newest = device.flow.at(-1).time;
    device.flow = device.flow.filter(({ time }) => time >= newest - FLOW_BUFFER_MS);
    for (const time of device.pressure.keys()) if (time < newest - FLOW_BUFFER_MS) device.pressure.delete(time);
    // Pair each flow sample with the nearest pressure sample within 15 ms.
    const pressures = [...device.pressure].sort((a, b) => a[0] - b[0]);
    let cursor = 0;
    const samples = device.flow.map((sample) => {
      while (cursor + 1 < pressures.length && Math.abs(pressures[cursor + 1][0] - sample.time) <= Math.abs(pressures[cursor][0] - sample.time)) cursor += 1;
      const match = pressures[cursor];
      return { ...sample, pressure: match && Math.abs(match[0] - sample.time) <= 15 ? match[1] : null };
    });
    for (const breath of extractBreaths(samples)) {
      if (breath.gap || breath.time <= device.lastBreath) continue;
      device.lastBreath = breath.time;
      add('rr', breath.time, breath.rate);
      add('vt', breath.time, breath.volume);
      add('mv', breath.time, (breath.rate * breath.volume) / 1000);
      if (Number.isFinite(breath.peakPressure)) add('pip', breath.time, breath.peakPressure);
    }
  }

  function assessDevice(deviceId, historyMinutes = 60) {
    const device = devices.get(deviceId);
    if (!device || !model) return null;
    const latest = device.minutes.latestMinute();
    if (latest == null) return null;
    const minutes = device.minutes.minutes();
    const current = shared.assess(model, minutes, latest);
    const history = [];
    for (let minute = Math.max(Math.min(...minutes.keys()), latest - historyMinutes + 1); minute <= latest; minute += 1) {
      const point = shared.assess(model, minutes, minute);
      history.push({ minute, score: Math.round(point.score * 10) / 10, rule: Math.round(point.rule) });
    }
    const row = minutes.get(latest);
    return {
      device_id: deviceId,
      session_id: device.sessionId,
      minute: latest,
      monitored_minutes: minutes.size,
      score: Math.round(current.score * 10) / 10,
      rule_score: Math.round(current.rule),
      level: current.level,
      factors: current.factors.map(({ label }) => label),
      available_signals: current.available,
      latest: Object.fromEntries(Object.keys(shared.SIGNALS).map((signal) => [signal, row?.[signal] ?? null])),
      thresholds: model.thresholds,
      history,
    };
  }

  return {
    ingest,
    mount(app) {
      app.get('/risk', (request, response) => {
        response.set('Cache-Control', 'no-store');
        if (!model) return response.status(503).json({ error: 'Archived bench scorer unavailable.' });
        const requested = typeof request.query.device_id === 'string' ? request.query.device_id : null;
        const deviceId = requested && devices.has(requested) ? requested : [...devices.keys()][0];
        const result = deviceId ? assessDevice(deviceId) : null;
        // ?compact=1 gives a tiny payload for the ESP32: {"level":"amber","score":42.1}
        if (request.query.compact) return response.json(result ? { level: result.level, score: result.score } : { level: 'unknown', score: null });
        return response.json(result ?? { device_id: null, level: 'unknown', score: null, history: [] });
      });
    },
  };
};
