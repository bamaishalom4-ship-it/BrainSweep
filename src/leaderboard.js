import { getLagosDateString } from './rng.js';
import { STORAGE_KEYS, readStorageJson, writeStorageJson } from './storage.js';

export async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function loadLocalLeaderboardMirror(storage) {
  const rows = readStorageJson(STORAGE_KEYS.LOCAL_LB_MIRROR, [], storage);
  return Array.isArray(rows) ? rows : [];
}

export function saveLocalLeaderboardMirror(rows, storage) {
  writeStorageJson(STORAGE_KEYS.LOCAL_LB_MIRROR, rows, storage);
}

export function loadLocalRoundsMirror(storage) {
  const rounds = readStorageJson(STORAGE_KEYS.LOCAL_ROUNDS_MIRROR, [], storage);
  return Array.isArray(rounds) ? rounds : [];
}

export function saveLocalRoundsMirror(rounds, storage) {
  writeStorageJson(STORAGE_KEYS.LOCAL_ROUNDS_MIRROR, rounds.slice(-300), storage);
}

export function upsertLocalLeaderboardMirror(
  {
    username,
    email,
    difficulty,
    sessionScore,
    foundCount,
    timeTakenMs = 60000,
    isDaily = false,
    exactTotal,
  },
  storage
) {
  const rows = loadLocalLeaderboardMirror(storage);
  const normUser = username.trim().toLowerCase();
  const normEmail = email.trim().toLowerCase();
  const existing = rows.find((r) => String(r.username).trim().toLowerCase() === normUser);
  const addScore = Math.max(0, parseInt(sessionScore, 10) || 0);
  const cleanFound =
    foundCount !== undefined && foundCount !== null
      ? Math.max(0, parseInt(foundCount, 10) || 0)
      : addScore;
  const cleanTimeMs = Math.max(100, parseInt(timeTakenMs, 10) || 60000);

  const cumKey =
    difficulty === 'medium'
      ? 'mediumScore'
      : difficulty === 'hard'
        ? 'hardScore'
        : 'easyScore';
  const bestKey =
    difficulty === 'medium'
      ? 'mediumBest'
      : difficulty === 'hard'
        ? 'hardBest'
        : 'easyBest';
  const foundKey =
    difficulty === 'medium'
      ? 'mediumBestFound'
      : difficulty === 'hard'
        ? 'hardBestFound'
        : 'easyBestFound';
  const timeKey =
    difficulty === 'medium'
      ? 'mediumBestTimeMs'
      : difficulty === 'hard'
        ? 'hardBestTimeMs'
        : 'easyBestTimeMs';

  if (addScore > 0) {
    const rounds = loadLocalRoundsMirror(storage);
    rounds.push({
      ts: Date.now(),
      dateLagos: getLagosDateString(),
      username: username.trim(),
      difficulty,
      isDaily: Boolean(isDaily),
      score: addScore,
      foundCount: cleanFound,
      timeMs: cleanTimeMs,
    });
    saveLocalRoundsMirror(rounds, storage);
  }

  if (existing) {
    if (existing.email && existing.email.toLowerCase() !== normEmail) {
      return {
        status: 'error',
        code: 'USERNAME_TAKEN',
        message: 'Username already taken. Please choose another.',
      };
    }
    const prevTotal = Math.max(0, parseInt(existing[cumKey], 10) || 0);
    const newTotal =
      exactTotal !== undefined ? Math.max(0, parseInt(exactTotal, 10) || 0) : prevTotal + addScore;
    existing[cumKey] = newTotal;

    const prevBest = Math.max(0, parseInt(existing[bestKey], 10) || 0);
    const prevTime = Math.max(100, parseInt(existing[timeKey], 10) || 60000);
    if (addScore > prevBest || (addScore === prevBest && addScore > 0 && cleanTimeMs < prevTime)) {
      existing[bestKey] = addScore;
      existing[foundKey] = cleanFound;
      existing[timeKey] = cleanTimeMs;
    }
    saveLocalLeaderboardMirror(rows, storage);
    return { status: 'ok', updated: true, sessionScore: addScore, newTotal };
  }

  const initialTotal =
    exactTotal !== undefined ? Math.max(0, parseInt(exactTotal, 10) || 0) : addScore;
  rows.push({
    username: username.trim(),
    email: normEmail,
    easyScore: difficulty === 'easy' ? initialTotal : 0,
    mediumScore: difficulty === 'medium' ? initialTotal : 0,
    hardScore: difficulty === 'hard' ? initialTotal : 0,
    easyBest: difficulty === 'easy' ? addScore : 0,
    easyBestFound: difficulty === 'easy' ? cleanFound : 0,
    easyBestTimeMs: difficulty === 'easy' ? cleanTimeMs : 60000,
    mediumBest: difficulty === 'medium' ? addScore : 0,
    mediumBestFound: difficulty === 'medium' ? cleanFound : 0,
    mediumBestTimeMs: difficulty === 'medium' ? cleanTimeMs : 60000,
    hardBest: difficulty === 'hard' ? addScore : 0,
    hardBestFound: difficulty === 'hard' ? cleanFound : 0,
    hardBestTimeMs: difficulty === 'hard' ? cleanTimeMs : 60000,
  });
  saveLocalLeaderboardMirror(rows, storage);
  return { status: 'ok', created: true, sessionScore: addScore, newTotal: initialTotal };
}

export function getLocalTop50ForBoard(board, difficulty, difficultiesMap, storage) {
  if (board === 'today' || board === 'week') {
    const rounds = loadLocalRoundsMirror(storage);
    const todayKey = getLagosDateString();
    const weekCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const bestByUser = {};

    rounds.forEach((r) => {
      if (!r || !r.username || r.difficulty !== difficulty || (Number(r.score) || 0) <= 0) return;
      if (board === 'today' && (!r.isDaily || r.dateLagos !== todayKey)) return;
      if (board === 'week' && (r.isDaily || Number(r.ts) < weekCutoff)) return;

      const key = String(r.username).trim().toLowerCase();
      const prev = bestByUser[key];
      const score = Number(r.score) || 0;
      const foundCount = r.foundCount !== undefined ? Number(r.foundCount) : null;
      const timeMs = Number(r.timeMs) || 60000;
      if (!prev || score > prev.score || (score === prev.score && timeMs < prev.timeMs)) {
        bestByUser[key] = { username: r.username, score, foundCount, timeMs };
      }
    });

    return Object.values(bestByUser)
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.timeMs - b.timeMs))
      .slice(0, 50)
      .map((r, idx) => ({
        position: idx + 1,
        username: r.username,
        score: r.score,
        foundCount: r.foundCount,
        timeMs: r.timeMs,
      }));
  }

  const rows = loadLocalLeaderboardMirror(storage);
  const cumKey =
    difficulty === 'medium'
      ? 'mediumScore'
      : difficulty === 'hard'
        ? 'hardScore'
        : 'easyScore';
  const bestKey =
    difficulty === 'medium'
      ? 'mediumBest'
      : difficulty === 'hard'
        ? 'hardBest'
        : 'easyBest';
  const foundKey =
    difficulty === 'medium'
      ? 'mediumBestFound'
      : difficulty === 'hard'
        ? 'hardBestFound'
        : 'easyBestFound';
  const timeKey =
    difficulty === 'medium'
      ? 'mediumBestTimeMs'
      : difficulty === 'hard'
        ? 'hardBestTimeMs'
        : 'easyBestTimeMs';

  return rows
    .map((r) => {
      const best = Number(r[bestKey]) || Number(r[cumKey]) || 0;
      const foundCount = r[foundKey] !== undefined ? Number(r[foundKey]) : null;
      const timeMs = Number(r[timeKey]) || 60000;
      return { username: r.username, score: best, foundCount, timeMs };
    })
    .filter((r) => r.username && r.score > 0)
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.timeMs - b.timeMs))
    .slice(0, 50)
    .map((r, idx) => ({
      position: idx + 1,
      username: r.username,
      score: r.score,
      foundCount: r.foundCount,
      timeMs: r.timeMs,
    }));
}
