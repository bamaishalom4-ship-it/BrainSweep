import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { computeHeadlineScore, computeMaxPlausibleHeadlineScore } from '../src/score.js';
import {
  mulberry32,
  hashStringToSeed,
  generateTargetAndDistractorLists,
} from '../src/rng.js';

export { computeHeadlineScore, computeMaxPlausibleHeadlineScore };

// Central server-authoritative score validation & replay constants
export const SCORE_VALIDATION_CONFIG = {
  DIFFICULTY_POOLS: {
    easy: 20,
    medium: 36,
    hard: 50,
  },
  DIFFICULTY_TARGETS: {
    easy: 12,
    medium: 20,
    hard: 25,
  },
  DIFFICULTY_DECOY_PENALTY_MS: {
    easy: 1000,
    medium: 1500,
    hard: 2000,
  },
  // Minimum plausible human gap between two consecutive extractions (ms)
  MIN_EXTRACTION_GAP_MS: 120,
  MIN_MS_PER_TARGET: 250,
  ROUND_DURATION_MS: 60000,
  TIMESTAMP_TOLERANCE_MS: 2500,
  SERVER_ELAPSED_SLOP_MS: 4000,
  ELAPSED_GRACE_MS: 10000, // 60s + 10s grace for network latency (70s max)
  ELAPSED_SLOP_MS: 1500,
  PENALTY_TOLERANCE_MS: 50,
  MAX_LOG_EVENTS: 250,
  MAX_STARTS_PER_HOUR: 30,
  // Stricter points caps for older cached clients submitting without an event log
  LEGACY_CLIENT_MAX_POINTS: {
    easy: 1100,
    medium: 1450,
    hard: 1750,
  },
  // Cutoff date (30 days from 2026-12-09) after which legacy no-log clients are rejected
  LEGACY_CLIENT_CUTOFF_ISO: '2027-01-08T00:00:00.000Z',
};

let cachedBlocklist = null;

export function loadUsernameBlocklist() {
  if (cachedBlocklist) return cachedBlocklist;
  try {
    const p = path.join(process.cwd(), 'api', '_blocklist.json');
    const list = JSON.parse(fs.readFileSync(p, 'utf8'));
    cachedBlocklist = Array.isArray(list) ? list.map((w) => String(w).toLowerCase()) : [];
  } catch {
    cachedBlocklist = [];
  }
  return cachedBlocklist;
}

export function getLagosDateKeyServer(dateObj = new Date()) {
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

export function isValidDifficulty(difficulty) {
  return Object.prototype.hasOwnProperty.call(
    SCORE_VALIDATION_CONFIG.DIFFICULTY_TARGETS,
    String(difficulty || '').toLowerCase()
  );
}

/**
 * Legacy v1 token signer (kept for backwards compatibility with cached clients & existing tests).
 */
export function signRoundToken(roundId, startedAtMs, secret) {
  if (!secret) throw new Error('ROUND_SIGNING_SECRET is required');
  return crypto
    .createHmac('sha256', secret)
    .update(`${roundId}:${startedAtMs}`)
    .digest('base64url');
}

/**
 * Bound v2 round token binding roundId, difficulty, targetCount, seed, and server startedAtMs.
 * Format: v2.<seed>.<hmac_base64url>
 */
export function signBoundRoundToken(
  { roundId, difficulty, targetCount, seed, startedAtMs },
  secret
) {
  if (!secret) throw new Error('ROUND_SIGNING_SECRET is required');
  const cleanDiff = String(difficulty || '').toLowerCase();
  const cleanTargets = Number(targetCount) || 0;
  const cleanSeed = seed === null || seed === undefined ? 'seq' : String(seed);
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`v2:${roundId}:${cleanDiff}:${cleanTargets}:${cleanSeed}:${startedAtMs}`)
    .digest('base64url');
  return `v2.${cleanSeed}.${sig}`;
}

export function verifyBoundRoundToken(
  { roundId, difficulty, targetCount, startedAtMs },
  token,
  secret
) {
  if (typeof token !== 'string' || !token || !secret) {
    return { valid: false, version: null, seed: null };
  }

  if (token.startsWith('v2.')) {
    const parts = token.split('.');
    if (parts.length !== 3) return { valid: false, version: 'v2', seed: null };
    const [, seedPart, sigPart] = parts;
    const expectedFull = signBoundRoundToken(
      { roundId, difficulty, targetCount, seed: seedPart, startedAtMs },
      secret
    );
    const expectedSig = expectedFull.split('.')[2];
    const a = Buffer.from(sigPart, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false, version: 'v2', seed: null };
    }
    const parsedSeed = /^\d+$/.test(seedPart) ? Number.parseInt(seedPart, 10) >>> 0 : null;
    return { valid: true, version: 'v2', seed: parsedSeed };
  }

  // Backwards-compatible v1 token check for cached older clients
  const expectedV1 = signRoundToken(roundId, startedAtMs, secret);
  const a = Buffer.from(token, 'utf8');
  const b = Buffer.from(expectedV1, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, version: 'v1', seed: null };
  }
  return { valid: true, version: 'v1', seed: null };
}

export function verifyRoundToken(roundId, startedAtMs, token, secret, binding = null) {
  if (binding && typeof token === 'string' && token.startsWith('v2.')) {
    return verifyBoundRoundToken(
      {
        roundId,
        difficulty: binding.difficulty,
        targetCount: binding.targetCount,
        startedAtMs,
      },
      token,
      secret
    ).valid;
  }
  if (typeof token !== 'string' || !token || !secret) return false;
  const expected = signRoundToken(roundId, startedAtMs, secret);
  const a = Buffer.from(token, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function getExpectedTargetsForRound({ difficulty, seed = null, isDaily = false, dailyKey = '' }) {
  const diff = String(difficulty || '').toLowerCase();
  const poolSize = SCORE_VALIDATION_CONFIG.DIFFICULTY_POOLS[diff];
  const targetCount = SCORE_VALIDATION_CONFIG.DIFFICULTY_TARGETS[diff];
  if (!poolSize || !targetCount) return null;

  if (isDaily && dailyKey) {
    const dailySeed = hashStringToSeed(`${dailyKey}:${diff}`);
    return generateTargetAndDistractorLists(poolSize, targetCount, mulberry32(dailySeed))
      .targetNumbers;
  }
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return generateTargetAndDistractorLists(poolSize, targetCount, mulberry32(seed >>> 0))
      .targetNumbers;
  }
  // Sequential 1..targetCount when no board seed is bound
  return Array.from({ length: targetCount }, (_, i) => i + 1);
}

export function validateUsername(raw, blocklist = loadUsernameBlocklist()) {
  if (typeof raw !== 'string') return { ok: false, username: '' };
  const trimmed = raw.trim();
  if (trimmed.length < 2 || trimmed.length > 20) {
    return { ok: false, username: '' };
  }
  if (!/^[A-Za-z0-9 _-]+$/.test(trimmed)) {
    return { ok: false, username: '' };
  }
  const lower = trimmed.toLowerCase();
  for (const banned of blocklist) {
    if (banned && lower.includes(banned)) {
      return { ok: false, username: '' };
    }
  }
  return { ok: true, username: trimmed };
}

/**
 * Server-authoritative replay of the client's compact event log:
 *   events: Array<[targetNumber, tMs, outcome]> (outcome: 1 = target extracted, 0 = decoy hit)
 *
 * Derives found, mistakes, maxStreak, and computes headline points using server elapsed time.
 * Never exposes threshold numbers in error codes.
 */
export function replayRoundEventLog({
  difficulty,
  events,
  expectedTargets = null,
  clientPenaltyMs = undefined,
  startedAtMs,
  nowMs = Date.now(),
  username,
  blocklist = loadUsernameBlocklist(),
}) {
  const diff = String(difficulty || '').toLowerCase();
  const poolSize = SCORE_VALIDATION_CONFIG.DIFFICULTY_POOLS[diff];
  const targetCount = SCORE_VALIDATION_CONFIG.DIFFICULTY_TARGETS[diff];
  const decoyPenaltyMs = SCORE_VALIDATION_CONFIG.DIFFICULTY_DECOY_PENALTY_MS[diff];
  if (!poolSize || !targetCount || !decoyPenaltyMs) {
    return { ok: false, reason: 'invalid_difficulty' };
  }

  if (!Array.isArray(events) || events.length > SCORE_VALIDATION_CONFIG.MAX_LOG_EVENTS) {
    return { ok: false, reason: 'invalid_log' };
  }

  const serverElapsedMs = Math.max(0, Math.round(nowMs - startedAtMs));
  const maxServerElapsed =
    SCORE_VALIDATION_CONFIG.ROUND_DURATION_MS + SCORE_VALIDATION_CONFIG.ELAPSED_GRACE_MS;
  if (serverElapsedMs > maxServerElapsed) {
    return { ok: false, reason: 'round_expired' };
  }

  const targetSeq =
    Array.isArray(expectedTargets) && expectedTargets.length === targetCount
      ? expectedTargets
      : Array.from({ length: targetCount }, (_, i) => i + 1);

  const maxTimestamp =
    SCORE_VALIDATION_CONFIG.ROUND_DURATION_MS + SCORE_VALIDATION_CONFIG.TIMESTAMP_TOLERANCE_MS;

  let found = 0;
  let mistakes = 0;
  let currentStreak = 0;
  let maxStreak = 0;
  let prevTMs = -1;
  let prevExtractTMs = -Infinity;
  let lastTMs = 0;
  const extractedSet = new Set();

  for (let i = 0; i < events.length; i++) {
    const entry = events[i];
    if (!Array.isArray(entry) || entry.length !== 3) {
      return { ok: false, reason: 'invalid_log' };
    }
    const [rawTarget, rawTMs, rawOutcome] = entry;
    if (
      typeof rawTarget !== 'number' ||
      !Number.isInteger(rawTarget) ||
      rawTarget < 1 ||
      rawTarget > poolSize
    ) {
      return { ok: false, reason: 'invalid_target' };
    }
    if (typeof rawTMs !== 'number' || !Number.isFinite(rawTMs) || rawTMs < 0) {
      return { ok: false, reason: 'invalid_timing' };
    }
    if (rawOutcome !== 0 && rawOutcome !== 1) {
      return { ok: false, reason: 'invalid_log' };
    }

    // Timestamps must be non-decreasing and within round duration + tolerance
    if (rawTMs < prevTMs) {
      return { ok: false, reason: 'invalid_timing' };
    }
    if (rawTMs > maxTimestamp) {
      return { ok: false, reason: 'over_time' };
    }
    prevTMs = rawTMs;
    lastTMs = rawTMs;

    if (rawOutcome === 1) {
      if (found >= targetCount) {
        return { ok: false, reason: 'invalid_order' };
      }
      if (extractedSet.has(rawTarget)) {
        return { ok: false, reason: 'duplicate_target' };
      }
      const expectedNext = targetSeq[found];
      if (rawTarget !== expectedNext) {
        return { ok: false, reason: 'invalid_order' };
      }
      if (
        prevExtractTMs >= 0 &&
        rawTMs - prevExtractTMs < SCORE_VALIDATION_CONFIG.MIN_EXTRACTION_GAP_MS
      ) {
        return { ok: false, reason: 'too_fast' };
      }
      extractedSet.add(rawTarget);
      prevExtractTMs = rawTMs;
      found += 1;
      currentStreak += 1;
      if (currentStreak > maxStreak) maxStreak = currentStreak;
    } else {
      mistakes += 1;
      currentStreak = 0;
    }
  }

  // Server elapsed time must be consistent with logged event timestamps
  if (
    events.length > 0 &&
    serverElapsedMs + SCORE_VALIDATION_CONFIG.SERVER_ELAPSED_SLOP_MS < lastTMs
  ) {
    return { ok: false, reason: 'timing_mismatch' };
  }

  // Decoy penalty consistency check
  const expectedPenaltyMs = mistakes * decoyPenaltyMs;
  if (clientPenaltyMs !== undefined && clientPenaltyMs !== null) {
    const cleanClientPenalty = Number(clientPenaltyMs);
    if (
      !Number.isFinite(cleanClientPenalty) ||
      Math.abs(cleanClientPenalty - expectedPenaltyMs) > SCORE_VALIDATION_CONFIG.PENALTY_TOLERANCE_MS
    ) {
      return { ok: false, reason: 'invalid_penalty' };
    }
  }

  // Effective clock time (last event + decoy penalties) must fit within 60s + tolerance
  if (
    events.length > 0 &&
    lastTMs + expectedPenaltyMs > maxTimestamp
  ) {
    return { ok: false, reason: 'over_time' };
  }

  // Username check if provided
  let cleanUsername = '';
  if (username !== undefined && username !== null && String(username).trim() !== '') {
    const userCheck = validateUsername(username, blocklist);
    if (!userCheck.ok) {
      return { ok: false, reason: 'invalid_username' };
    }
    cleanUsername = userCheck.username;
  }

  // Server elapsed time (+ decoy penalty) is the authority for remaining time in points formula
  const authoritativeTimeMs = Math.min(
    SCORE_VALIDATION_CONFIG.ROUND_DURATION_MS,
    Math.max(0, serverElapsedMs + expectedPenaltyMs)
  );

  const points = computeHeadlineScore({
    found,
    targetCount,
    timeTakenMs: authoritativeTimeMs,
    maxStreak,
    mistakes,
    totalDurationMs: SCORE_VALIDATION_CONFIG.ROUND_DURATION_MS,
  });

  return {
    ok: true,
    username: cleanUsername,
    found,
    mistakes,
    maxStreak,
    points,
    penaltyMs: expectedPenaltyMs,
    timeMs: authoritativeTimeMs,
    trust: 'verified_replay',
  };
}

/**
 * Legacy validation path for older cached clients submitting without an event log.
 * Server computes points itself (ignoring any client-sent points) and enforces stricter caps.
 */
export function validateRoundFinish({
  difficulty,
  score,
  points,
  maxStreak,
  mistakes,
  timeTakenMs,
  startedAtMs,
  nowMs = Date.now(),
  username,
  blocklist = loadUsernameBlocklist(),
  enforceLegacyCaps = false,
}) {
  const diff = String(difficulty || '').toLowerCase();
  const maxTargets = SCORE_VALIDATION_CONFIG.DIFFICULTY_TARGETS[diff];
  if (!maxTargets) return { ok: false, reason: 'invalid_difficulty' };

  if (enforceLegacyCaps) {
    const cutoffMs = Date.parse(SCORE_VALIDATION_CONFIG.LEGACY_CLIENT_CUTOFF_ISO);
    if (Number.isFinite(cutoffMs) && nowMs > cutoffMs) {
      return { ok: false, reason: 'client_update_required' };
    }
  }

  if (typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > maxTargets) {
    return { ok: false, reason: 'invalid_score' };
  }

  if (
    typeof timeTakenMs !== 'number' ||
    !Number.isFinite(timeTakenMs) ||
    timeTakenMs < 0 ||
    timeTakenMs > SCORE_VALIDATION_CONFIG.ROUND_DURATION_MS + SCORE_VALIDATION_CONFIG.ELAPSED_SLOP_MS
  ) {
    return { ok: false, reason: 'invalid_timing' };
  }

  const elapsed = nowMs - startedAtMs;
  const maxElapsed =
    SCORE_VALIDATION_CONFIG.ROUND_DURATION_MS + SCORE_VALIDATION_CONFIG.ELAPSED_GRACE_MS;
  if (elapsed < timeTakenMs - SCORE_VALIDATION_CONFIG.ELAPSED_SLOP_MS || elapsed > maxElapsed) {
    return { ok: false, reason: 'timing_mismatch' };
  }

  if (timeTakenMs < score * SCORE_VALIDATION_CONFIG.MIN_MS_PER_TARGET) {
    return { ok: false, reason: 'too_fast' };
  }

  const cleanMistakes =
    mistakes === undefined || mistakes === null ? 0 : Math.floor(Number(mistakes));
  if (!Number.isFinite(cleanMistakes) || cleanMistakes < 0 || cleanMistakes > 200) {
    return { ok: false, reason: 'invalid_mistakes' };
  }

  const cleanMaxStreak =
    maxStreak === undefined || maxStreak === null ? score : Math.floor(Number(maxStreak));
  if (!Number.isFinite(cleanMaxStreak) || cleanMaxStreak < 0 || cleanMaxStreak > score) {
    return { ok: false, reason: 'invalid_streak' };
  }

  const authoritativeTimeMs = Math.min(
    SCORE_VALIDATION_CONFIG.ROUND_DURATION_MS,
    Math.max(timeTakenMs, Math.max(0, Math.round(elapsed)))
  );

  // Server computes points; when enforcing legacy caps, ignore any client-sent points and cap strictly
  const computedPoints = computeHeadlineScore({
    found: score,
    targetCount: maxTargets,
    timeTakenMs: enforceLegacyCaps ? authoritativeTimeMs : timeTakenMs,
    maxStreak: cleanMaxStreak,
    mistakes: cleanMistakes,
    totalDurationMs: SCORE_VALIDATION_CONFIG.ROUND_DURATION_MS,
  });

  if (!enforceLegacyCaps && points !== undefined && points !== null) {
    if (typeof points !== 'number' || !Number.isInteger(points) || points < 0) {
      return { ok: false, reason: 'invalid_points' };
    }
    const maxAllowedPoints = computeMaxPlausibleHeadlineScore(
      score,
      maxTargets,
      timeTakenMs,
      SCORE_VALIDATION_CONFIG.ROUND_DURATION_MS
    );
    if ((score === 0 && points > 0) || points > maxAllowedPoints) {
      return { ok: false, reason: 'invalid_points' };
    }
  }

  const legacyCap = SCORE_VALIDATION_CONFIG.LEGACY_CLIENT_MAX_POINTS[diff] || computedPoints;
  const finalPoints = enforceLegacyCaps ? Math.min(legacyCap, computedPoints) : computedPoints;

  if (username !== undefined && username !== null && String(username).trim() !== '') {
    const userCheck = validateUsername(username, blocklist);
    if (!userCheck.ok) return { ok: false, reason: 'invalid_username' };
    return {
      ok: true,
      username: userCheck.username,
      found: score,
      points: finalPoints,
      maxStreak: cleanMaxStreak,
      mistakes: cleanMistakes,
      timeMs: authoritativeTimeMs,
      trust: 'legacy_client',
    };
  }

  return {
    ok: true,
    username: '',
    found: score,
    points: finalPoints,
    maxStreak: cleanMaxStreak,
    mistakes: cleanMistakes,
    timeMs: authoritativeTimeMs,
    trust: 'legacy_client',
  };
}

export function hashIdentifier(value, salt = '') {
  return crypto
    .createHash('sha256')
    .update(`${salt}:${String(value || '')}`)
    .digest('hex');
}

export function getClientIpHash(req, dailyKey, salt = '') {
  const fwd = req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip']);
  const rawIp = Array.isArray(fwd)
    ? fwd[0]
    : typeof fwd === 'string'
      ? fwd.split(',')[0].trim()
      : 'unknown';
  return hashIdentifier(rawIp, `${dailyKey}:${salt}`);
}
