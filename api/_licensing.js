import crypto from 'node:crypto';

export const PUB_KEY_REGEX = /^pk_(live|test)_[A-Za-z0-9]{16,40}$/;

const DOMAIN_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export const PLAN_ENTITLEMENTS = {
  free: {
    plan: 'free',
    features: {
      whitelabel: false,
      rewards: false,
      leaderboards: false,
      customEndCard: false,
    },
    monthlyPlays: 5000,
  },
  pro: {
    plan: 'pro',
    features: {
      whitelabel: true,
      rewards: true,
      leaderboards: false,
      customEndCard: false,
    },
    monthlyPlays: 50000,
  },
  business: {
    plan: 'business',
    features: {
      whitelabel: true,
      rewards: true,
      leaderboards: true,
      customEndCard: true,
    },
    monthlyPlays: null,
  },
};

export function isValidPubKey(pubKey) {
  return typeof pubKey === 'string' && PUB_KEY_REGEX.test(pubKey);
}

export function normalizeDomain(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || /[\s;'"<>\\]/.test(trimmed)) return '';
  let host = trimmed
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .replace(/^www\./, '');
  if (host === 'localhost') return 'localhost';
  if (!DOMAIN_REGEX.test(host)) return '';
  return host;
}

export function buildFrameAncestorsDirective(domains = [], options = {}) {
  const { allowLocalhost = false, allowAll = false } = options;
  if (allowAll) {
    return 'frame-ancestors *';
  }
  const tokens = ["'self'"];
  const seen = new Set();

  for (const raw of domains) {
    const clean = normalizeDomain(raw);
    if (!clean) continue;
    if (clean === 'localhost') {
      if (allowLocalhost && !seen.has('localhost')) {
        seen.add('localhost');
        tokens.push('http://localhost:*', 'http://127.0.0.1:*', 'https://localhost:*');
      }
      continue;
    }
    if (!seen.has(clean)) {
      seen.add(clean);
      tokens.push(`https://${clean}`, `https://*.${clean}`);
    }
  }

  if (allowLocalhost && !seen.has('localhost')) {
    tokens.push('http://localhost:*', 'http://127.0.0.1:*', 'https://localhost:*');
  }

  return `frame-ancestors ${tokens.join(' ')}`;
}

export function replaceFrameAncestors(cspHeader, frameAncestorsDirective) {
  if (/frame-ancestors\s+[^;]*/i.test(cspHeader)) {
    return cspHeader.replace(/frame-ancestors\s+[^;]*/i, frameAncestorsDirective);
  }
  const trimmed = cspHeader.trim().replace(/;$/, '');
  return `${trimmed}; ${frameAncestorsDirective};`;
}

export function getPlanEntitlement(plan) {
  const key = String(plan || 'free').toLowerCase();
  const base = PLAN_ENTITLEMENTS[key] || PLAN_ENTITLEMENTS.free;
  return {
    plan: base.plan,
    features: { ...base.features },
    monthlyPlays: base.monthlyPlays,
  };
}

function canonicalEntitlementString(payload) {
  return JSON.stringify({
    pub: payload.pub || '',
    plan: payload.plan,
    features: {
      whitelabel: Boolean(payload.features && payload.features.whitelabel),
      rewards: Boolean(payload.features && payload.features.rewards),
      leaderboards: Boolean(payload.features && payload.features.leaderboards),
      customEndCard: Boolean(payload.features && payload.features.customEndCard),
    },
    monthlyPlays: payload.monthlyPlays ?? null,
    exp: payload.exp,
  });
}

export function signEntitlement(payload, secret) {
  if (!secret) throw new Error('ENTITLEMENT_SIGNING_SECRET is required');
  const body = canonicalEntitlementString(payload);
  return crypto.createHmac('sha256', secret).update(body).digest('base64url');
}

export function verifyEntitlement(payload, signature, secret, nowMs = Date.now()) {
  if (!payload || typeof payload !== 'object' || typeof signature !== 'string' || !secret) {
    return false;
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowMs) {
    return false;
  }
  const expected = signEntitlement(payload, secret);
  const a = Buffer.from(signature, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function generatePubKey(env = 'live') {
  const prefix = env === 'test' ? 'pk_test_' : 'pk_live_';
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.randomBytes(24);
  let suffix = '';
  for (let i = 0; i < bytes.length; i++) {
    suffix += chars[bytes[i] % chars.length];
  }
  return `${prefix}${suffix}`;
}
