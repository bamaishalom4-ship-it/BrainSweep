import { describe, it, expect } from 'vitest';
import {
  isValidPubKey,
  normalizeDomain,
  buildFrameAncestorsDirective,
  replaceFrameAncestors,
  getPlanEntitlement,
  signEntitlement,
  verifyEntitlement,
  generatePubKey,
} from '../../api/_licensing.js';

describe('Plan 004: Publisher key validation and CSP frame-ancestors builder', () => {
  it('validates publisher keys strictly', () => {
    const liveKey = generatePubKey('live');
    const testKey = generatePubKey('test');
    expect(isValidPubKey(liveKey)).toBe(true);
    expect(isValidPubKey(testKey)).toBe(true);
    expect(isValidPubKey('pk_live_short')).toBe(false);
    expect(isValidPubKey("pk_live_1234567890123456'; DROP TABLE")).toBe(false);
    expect(isValidPubKey('sk_live_12345678901234567890')).toBe(false);
  });

  it('builds exact frame-ancestors header and rejects semicolons/whitespace', () => {
    const directive = buildFrameAncestorsDirective([
      'www.DailyNews.com',
      'blog.example.org',
      'bad; script-src *',
      'space domain.com',
    ]);
    expect(directive).toBe(
      "frame-ancestors 'self' https://dailynews.com https://*.dailynews.com https://blog.example.org https://*.blog.example.org"
    );

    const withLocal = buildFrameAncestorsDirective(['dailynews.com'], { allowLocalhost: true });
    expect(withLocal).toContain('http://localhost:*');
    expect(withLocal).toContain('http://127.0.0.1:*');

    expect(buildFrameAncestorsDirective([], { allowAll: true })).toBe('frame-ancestors *');
    expect(normalizeDomain('evil.com; object-src *')).toBe('');
  });

  it('replaces frame-ancestors directive inside full CSP header cleanly', () => {
    const updated = replaceFrameAncestors(
      "default-src 'self'; frame-ancestors *;",
      "frame-ancestors 'self' https://site.com https://*.site.com"
    );
    expect(updated).toBe(
      "default-src 'self'; frame-ancestors 'self' https://site.com https://*.site.com;"
    );
  });
});

describe('Plan 004: HMAC-signed entitlements', () => {
  const secret = 'unit_test_entitlement_secret_12345';

  it('round-trips valid signature, rejects tampered payload, and rejects expired payload', () => {
    const now = Date.now();
    const ent = getPlanEntitlement('free');
    const payload = {
      pub: 'pk_test_1234567890abcdef',
      ...ent,
      exp: now + 15 * 60 * 1000,
    };

    const sig = signEntitlement(payload, secret);
    expect(verifyEntitlement(payload, sig, secret, now)).toBe(true);

    // Tamper plan or feature
    const tampered = {
      ...payload,
      plan: 'pro',
      features: { ...payload.features, whitelabel: true },
    };
    expect(verifyEntitlement(tampered, sig, secret, now)).toBe(false);

    // Wrong secret
    expect(verifyEntitlement(payload, sig, 'wrong_secret', now)).toBe(false);

    // Expired payload
    expect(verifyEntitlement(payload, sig, secret, payload.exp + 1000)).toBe(false);
  });
});
