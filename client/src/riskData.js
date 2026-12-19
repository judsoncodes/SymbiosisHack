import { assess } from './riskFeatures';
import model from './generated/risk-model.json';

export const fixed = (value, digits = 0) => (Number.isFinite(value) ? value.toFixed(digits) : '—');
export const percent = (value) => (value == null ? '—' : `${Math.round(value * 100)}%`);
export const openingPosition = (replay) => Math.min(30, replay.rows.length - 1);

export function formatClock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** Score every minute of a recorded case exactly as the live pipeline would. */
export function scoreReplay(replay) {
  const minutes = new Map(replay.rows.map((row) => [row.minute, row]));
  return replay.rows.map((row) => {
    const result = assess(model, minutes, row.minute);
    const ratio = row.rr / (row.vt / 1000);
    return { ...row, ...result, rsbi: Number.isFinite(ratio) ? ratio : null };
  });
}
