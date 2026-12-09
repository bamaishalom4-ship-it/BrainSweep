import crypto from 'node:crypto';

export const ALLOWED_REWARD_KINDS = new Set([
  'score_at_least',
  'complete_daily',
  'streak_days',
]);

export function sanitizeRewardLabel(raw) {
  return String(raw || '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim()
    .slice(0, 40);
}

export function validateRewardRuleInput({ kind, threshold, difficulty, label, payload }) {
  if (!ALLOWED_REWARD_KINDS.has(kind)) {
    return { ok: false, error: 'invalid_kind' };
  }
  const cleanLabel = sanitizeRewardLabel(label);
  if (!cleanLabel) {
    return { ok: false, error: 'invalid_label' };
  }
  const numThreshold = Number(threshold);
  if (!Number.isInteger(numThreshold) || numThreshold < 1 || numThreshold > 365) {
    return { ok: false, error: 'invalid_threshold' };
  }
  if (difficulty && !['easy', 'medium', 'hard'].includes(difficulty)) {
    return { ok: false, error: 'invalid_difficulty' };
  }
  const serialized = JSON.stringify(payload || {});
  if (Buffer.byteLength(serialized, 'utf8') > 500) {
    return { ok: false, error: 'payload_too_large' };
  }
  return {
    ok: true,
    cleanLabel,
    threshold: numThreshold,
    difficulty: difficulty || null,
    payload: payload || {},
  };
}

export function matchesRewardRule(rule, roundCtx) {
  if (!rule || !roundCtx) return false;
  if (rule.difficulty && rule.difficulty !== roundCtx.difficulty) {
    return false;
  }
  const threshold = Number(rule.threshold) || 1;
  if (rule.kind === 'score_at_least') {
    return Number(roundCtx.score) >= threshold;
  }
  if (rule.kind === 'complete_daily') {
    return Boolean(roundCtx.isDaily) && Number(roundCtx.score) >= threshold;
  }
  if (rule.kind === 'streak_days') {
    return Number(roundCtx.streakDays || 0) >= threshold;
  }
  return false;
}

export function signRewardToken({ grantId, publisherId, ruleId, exp }, secret) {
  if (!secret) throw new Error('REWARD_SIGNING_SECRET is required');
  const bodyObj = { grantId, publisherId, ruleId, exp };
  const encoded = Buffer.from(JSON.stringify(bodyObj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyRewardToken(token, secret, nowMs = Date.now()) {
  if (typeof token !== 'string' || !token.includes('.') || !secret) {
    return { valid: false };
  }
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false };
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false };
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= nowMs) {
      return { valid: false };
    }
    return { valid: true, payload: parsed };
  } catch {
    return { valid: false };
  }
}

export function generatePublisherSecretKey() {
  return `sk_live_${crypto.randomBytes(24).toString('base64url')}`;
}

export function hashSecretKey(rawKey) {
  if (typeof rawKey !== 'string' || !rawKey.trim()) return '';
  return crypto.createHash('sha256').update(rawKey.trim()).digest('hex');
}
