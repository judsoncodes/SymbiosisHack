import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import {
  alertThreshold, breathFeatures, demoScenarios, extractBreaths, parseWaveformCsv, simulateRun,
} from '../src/ventilation.js';

function prepareSimulation(split, seed, count) {
  return Array.from({ length: count }, (_, index) => {
    const scenario = demoScenarios[index % 3].id;
    const { samples, onset } = simulateRun(scenario, seed + index * 7919);
    return {
      id: `${split}-${index + 1}`,
      split,
      onset: scenario === 'steady' ? null : onset,
      rows: breathFeatures(extractBreaths(samples)),
    };
  });
}

async function prepareBenchRuns(manifest) {
  const entries = JSON.parse(await readFile(manifest, 'utf8'));
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('Expected a JSON array of bench runs.');

  const files = new Set();
  const waveforms = new Set();
  const ids = new Set();
  const runs = [];
  for (const entry of entries) {
    if (!entry || typeof entry.id !== 'string' || !entry.id.trim() || ids.has(entry.id)
      || typeof entry.file !== 'string' || !entry.file.trim()
      || !['train', 'holdout'].includes(entry.split)
      || (entry.change_ms !== null && (!Number.isFinite(entry.change_ms) || entry.change_ms < 0))) {
      throw new Error('Each run needs a unique id, file, split (train or holdout), and change_ms (number or null).');
    }
    const file = resolve(dirname(manifest), entry.file);
    if (files.has(file)) throw new Error(`Waveform file appears more than once: ${entry.file}`);
    const contents = await readFile(file, 'utf8');
    const samples = parseWaveformCsv(contents);
    const flowFingerprint = createHash('sha256')
      .update(JSON.stringify(samples.map(({ time, flow }) => [time - samples[0].time, flow])))
      .digest('hex');
    if (waveforms.has(flowFingerprint)) throw new Error(`Flow recording appears more than once: ${entry.file}`);
    const rows = breathFeatures(extractBreaths(samples));
    if (!rows.some((row) => row.features && (entry.change_ms === null || row.time < entry.change_ms))) {
      throw new Error(`${entry.id}: capture at least four clean baseline breaths before the change.`);
    }
    if (entry.change_ms !== null && !rows.some((row) => row.features && row.time >= entry.change_ms + 10000)) {
      throw new Error(`${entry.id}: record enough usable breaths at least ten seconds after the change.`);
    }
    files.add(file);
    waveforms.add(flowFingerprint);
    ids.add(entry.id);
    runs.push({ id: entry.id, split: entry.split, onset: entry.change_ms, rows });
  }
  return runs;
}

try {
  const manifest = process.argv[2];
  const runs = manifest ? await prepareBenchRuns(manifest) : [
    ...prepareSimulation('train', 101, 60),
    ...prepareSimulation('holdout', 550009, 18),
  ];
  process.stdout.write(JSON.stringify({ runs, alertThreshold }));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
