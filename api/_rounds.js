import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Central score validation constants (tune in one place)
export const SCORE_VALIDATION_CONFIG = {
  DIFFICULTY_TARGETS: {
    easy: 12,
    medium: 20,
    hard: 25,
  },
  MIN_MS_PER_TARGET: 250,
  ROUND_DURATION_MS: 60000,
  ELAPSED_GRACE_MS: 10000, // 65000 + 5000 total max elapsed (70000ms)
  ELAPSED_SLOP_MS: 1500,
  MAX_STARTS_PER_HOUR: 30,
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

export function signRoundToken(roundId, startedAtMs, secret) {
  if (!secret) throw new Error('ROUND_SIGNING_SECRET is required');
  return crypto
    .createHmac('sha256', secret)
    .update(`${roundId}:${startedAtMs}`)
    .digest('base64url');
}

export function verifyRoundToken(roundId, startedAtMs, token, secret) {
  if (typeof token !== 'string' || !token || !secret) return false;
  const expected = signRoundToken(roundId, startedAtMs, secret);
  const a = Buffer.from(token, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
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

export function validateRoundFinish({
  difficulty,
  score,
  timeTakenMs,
  startedAtMs,
  nowMs = Date.now(),
  username,
  blocklist = loadUsernameBlocklist(),
}) {
  const diff = String(difficulty || '').toLowerCase();
  const maxTargets = SCORE_VALIDATION_CONFIG.DIFFICULTY_TARGETS[diff];
  if (!maxTargets) return { ok: false };

  if (typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > maxTargets) {
    return { ok: false };
  }

  if (
    typeof timeTakenMs !== 'number' ||
    !Number.isFinite(timeTakenMs) ||
    timeTakenMs < 0 ||
    timeTakenMs > SCORE_VALIDATION_CONFIG.ROUND_DURATION_MS + SCORE_VALIDATION_CONFIG.ELAPSED_SLOP_MS
  ) {
    return { ok: false };
  }

  const elapsed = nowMs - startedAtMs;
  const maxElapsed =
    SCORE_VALIDATION_CONFIG.ROUND_DURATION_MS + SCORE_VALIDATION_CONFIG.ELAPSED_GRACE_MS;
  if (elapsed < timeTakenMs - SCORE_VALIDATION_CONFIG.ELAPSED_SLOP_MS || elapsed > maxElapsed) {
    return { ok: false };
  }

  if (timeTakenMs < score * SCORE_VALIDATION_CONFIG.MIN_MS_PER_TARGET) {
    return { ok: false };
  }

  if (username !== undefined && username !== null && String(username).trim() !== '') {
    const userCheck = validateUsername(username, blocklist);
    if (!userCheck.ok) return { ok: false };
    return { ok: true, username: userCheck.username };
  }

  return { ok: true, username: '' };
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
