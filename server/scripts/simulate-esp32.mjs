// Streams a recorded VitalDB case to the API exactly like the ESP32 would,
// so the live risk pipeline (POST /readings -> GET /risk) can be demonstrated without hardware.
//
// Usage (server running with ENABLE_BENCH_TELEMETRY=true):
//   node server/scripts/simulate-esp32.mjs [caseIndex] [secondsPerMinute]
// Env: API_URL (default http://localhost:5000), BENCH_TELEMETRY_KEY (required)
import { readFileSync } from 'node:fs';

const apiUrl = (process.env.API_URL || 'http://localhost:5000').replace(/\/+$/, '');
const key = process.env.BENCH_TELEMETRY_KEY;
if (!key) {
  console.error('Set BENCH_TELEMETRY_KEY to the same value as server/.env');
  process.exit(1);
}
const caseIndex = Number(process.argv[2] ?? 0);
const secondsPerMinute = Number(process.argv[3] ?? 1);
const replay = JSON.parse(readFileSync(new URL('../../client/src/generated/risk-replay.json', import.meta.url), 'utf8'));
const item = replay.cases[caseIndex];
if (!item) {
  console.error(`Case index must be 0-${replay.cases.length - 1}`);
  process.exit(1);
}

const session = `sim-${Date.now().toString(36)}`;
const round = (value, digits = 1) => (value == null ? null : Number(value.toFixed(digits)));
const jitter = (value, spread) => (value == null ? null : value + (Math.random() - 0.5) * spread);
console.log(`Streaming ${item.title} as device sim-01, session ${session}, ${secondsPerMinute}s per minute`);

let sequence = 0;
for (const row of item.rows) {
  const samples = [];
  for (let k = 0; k < 6; k += 1) { // six readings per minute, like a 10 s poll of the ventilator
    const t = row.minute * 60000 + k * 10000;
    samples.push({
      sensor: 'vent', t_ms: t,
      rr_breaths_min: round(jitter(row.rr, 0.6)), vt_ml: round(jitter(row.vt, 10), 0), mv_lpm: round(jitter(row.mv, 0.1), 2),
      pip_cmh2o: round(row.pip ?? null), pplat_cmh2o: round(row.pplat ?? null), peep_cmh2o: round(row.peep ?? null),
      etco2_mmhg: round(jitter(row.etco2, 0.6)),
    });
    samples.push({ sensor: 'pulse_ox', t_ms: t, pulse_bpm: round(jitter(row.hr, 1), 0), spo2_pct: round(row.spo2 ?? null, 0), valid: row.spo2 != null });
  }
  for (const sample of samples) for (const [field, value] of Object.entries(sample)) if (value === undefined) delete sample[field];
  sequence += 1;
  const response = await fetch(`${apiUrl}/readings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Telemetry-Key': key },
    body: JSON.stringify({ device_id: 'sim-01', session_id: session, sequence, samples }),
  });
  if (!response.ok) {
    console.error(`POST failed (${response.status}): ${await response.text()}`);
    process.exit(1);
  }
  const risk = await (await fetch(`${apiUrl}/risk?device_id=sim-01&compact=1`)).json();
  const marker = item.eventMinute === row.minute ? '  <-- recorded event onset' : '';
  console.log(`minute ${String(row.minute).padStart(3)}  SpO2 ${String(row.spo2 ?? '—').padStart(5)}  EtCO2 ${String(row.etco2 ?? '—').padStart(5)}  risk ${String(risk.score ?? '—').padStart(5)} ${risk.level}${marker}`);
  await new Promise((resolve) => setTimeout(resolve, secondsPerMinute * 1000));
}
