export function getLagosDateString(dateObj = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(dateObj);
    const y = parts.find((p) => p.type === 'year')?.value || '2026';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const d = parts.find((p) => p.type === 'day')?.value || '01';
    return `${y}-${m}-${d}`;
  } catch {
    const d = new Date(dateObj.getTime() + 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
  }
}

export function getPreviousLagosDateString(dateKey) {
  const [y, m, d] = String(dateKey || getLagosDateString())
    .split('-')
    .map((n) => parseInt(n, 10));
  const utc = Date.UTC(y || 2026, (m || 1) - 1, (d || 1) - 1, 12, 0, 0);
  return getLagosDateString(new Date(utc));
}

export function getDailyPuzzleNumber(dateKey = getLagosDateString(), launchDate = '2026-11-22') {
  const launchStr = String(launchDate || '2026-11-22').trim();
  const parseUtcDay = (str) => {
    const [y, m, d] = str.split('-').map((n) => parseInt(n, 10));
    return Date.UTC(y || 2026, (m || 1) - 1, d || 1);
  };
  const diffDays = Math.floor((parseUtcDay(dateKey) - parseUtcDay(launchStr)) / 86400000);
  return Math.max(1, diffDays + 1);
}

export function hashStringToSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createRoundId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Deterministic target/distractor partition shared by browser and server replay.
 * Uses Fisher-Yates shuffle with the caller-provided PRNG and sorts ascending.
 */
export function generateTargetAndDistractorLists(poolSize, targetCount, rng = Math.random) {
  const allNumbers = Array.from({ length: poolSize }, (_, idx) => idx + 1);
  const shuffled = [...allNumbers];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }
  const targetNumbers = shuffled.slice(0, targetCount).sort((a, b) => a - b);
  const distractorNumbers = shuffled.slice(targetCount).sort((a, b) => a - b);
  return {
    targetNumbers,
    distractorNumbers,
    distractorSet: new Set(distractorNumbers),
  };
}
