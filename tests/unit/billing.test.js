import crypto from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { verifyPaystackSignature, resolvePaystackTransition } from '../../api/_billing.js';

describe('Plan 008: Paystack webhook HMAC-SHA512 verification and transitions', () => {
  const secret = 'test_paystack_secret_key_for_unit_tests';

  it('verifies valid Paystack HMAC-SHA512 signature and rejects invalid signatures', () => {
    const rawBody = JSON.stringify({ event: 'charge.success', data: { reference: 'ref_123' } });
    const validSig = crypto.createHmac('sha512', secret).update(rawBody, 'utf8').digest('hex');

    expect(verifyPaystackSignature(rawBody, validSig, secret)).toBe(true);
    expect(verifyPaystackSignature(rawBody, '0'.repeat(128), secret)).toBe(false);
    expect(verifyPaystackSignature(`${rawBody} `, validSig, secret)).toBe(false);
    expect(verifyPaystackSignature(rawBody, validSig, 'wrong_secret')).toBe(false);
  });

  it('computes expected subscription state transitions', () => {
    expect(resolvePaystackTransition('charge.success', 'pro')).toEqual({
      status: 'active',
      plan: 'pro',
      graceUntil: null,
    });
    const failed = resolvePaystackTransition('invoice.payment_failed', 'pro', 1700000000000);
    expect(failed.status).toBe('past_due');
    expect(failed.plan).toBeNull();
    expect(new Date(failed.graceUntil).getTime()).toBe(1700000000000 + 7 * 86400000);

    expect(resolvePaystackTransition('subscription.disable', 'pro')).toEqual({
      status: 'canceled',
      plan: 'free',
      graceUntil: null,
    });
  });
});
