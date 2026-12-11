// Confirms the browser/API scorer matches the Python model on the exported replays.
// Usage (from repo root): node client/scripts/riskmodel/check_parity.mjs
import { readFileSync } from 'node:fs';
import { assess } from '../../src/riskFeatures.js';

const generated = new URL('../../src/generated/', import.meta.url);
const model = JSON.parse(readFileSync(new URL('risk-model.json', generated), 'utf8'));
const replay = JSON.parse(readFileSync(new URL('risk-replay.json', generated), 'utf8'));

let worst = 0;
let compared = 0;
for (const item of replay.cases) {
  const minutes = new Map(item.rows.map((row) => [row.minute, row]));
  item.rows.forEach((row, index) => {
    const js = assess(model, minutes, row.minute).score;
    const py = item.pythonScores[index];
    worst = Math.max(worst, Math.abs(js - py));
    compared += 1;
  });
}
console.log(`Compared ${compared} minutes across ${replay.cases.length} cases. Largest |JS - Python| = ${worst.toFixed(4)} points.`);
if (worst > 0.5) {
  console.error('Parity check FAILED: features or tree evaluation differ between Python and JavaScript.');
  process.exit(1);
}
console.log('Parity check passed.');
