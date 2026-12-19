import { useSyncExternalStore } from 'react';
import replays from './generated/risk-replay.json';
import { openingPosition, scoreReplay } from './riskData';
import { ROOMS } from './operatorStore';

const caseFor = (room) => replays.cases[Math.min(room.caseIndex, replays.cases.length - 1)];
const cache = new Map();
/** Scored minutes for a bed, computed once and shared by every view. */
export function scoredBed(room) {
  if (!cache.has(room.id)) cache.set(room.id, scoreReplay(caseFor(room)));
  return cache.get(room.id);
}

function fromIndexes(indexOf) {
  return ROOMS.map((room) => {
    const scored = scoredBed(room);
    const row = scored[Math.min(indexOf(room), scored.length - 1)];
    return { id: room.id, label: room.label, level: row.level, score: row.score };
  });
}

// Until a live view publishes, show each bed at the replay's opening position.
let beds = fromIndexes((room) => openingPosition(caseFor(room)));
const listeners = new Set();

export function publishWardStatus(next) {
  const sig = (list) => list.map((b) => `${b.id}:${b.level}:${b.score?.toFixed(1)}`).join('|');
  if (sig(next) === sig(beds)) return;
  beds = next;
  listeners.forEach((fn) => fn());
}

export function useWardStatus() {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => beds);
}
