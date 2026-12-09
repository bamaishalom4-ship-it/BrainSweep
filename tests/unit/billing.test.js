import crypto from 'node:crypto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  PAYSTACK_PLANS,
  getPaystackPlanSpec,
  verifyPaystackSignature,
  resolvePaystackTransition,
  computeMonthlyUsageStatus,
} from '../../api/_billing.js';
import webhookHandler, { processPaystackWebhookEvent } from '../../api/billing/webhook.js';

describe('Plan 008: Paystack pricing, HMAC-SHA512 webhook verification, idempotency & usage warnings', () => {
  const secret = 'test_paystack_secret_key_for_unit_tests';
  let prevWebhookSecret;
  let prevSecretKey;

  beforeEach(() => {
    prevWebhookSecret = process.env.PAYSTACK_WEBHOOK_SECRET;
    prevSecretKey = process.env.PAYSTACK_SECRET_KEY;
    process.env.PAYSTACK_WEBHOOK_SECRET = secret;
  });

  afterEach(() => {
    if (prevWebhookSecret === undefined) delete process.env.PAYSTACK_WEBHOOK_SECRET;
    else process.env.PAYSTACK_WEBHOOK_SECRET = prevWebhookSecret;
    if (prevSecretKey === undefined) delete process.env.PAYSTACK_SECRET_KEY;
    else process.env.PAYSTACK_SECRET_KEY = prevSecretKey;
  });

  it('resolves confirmed NGN plan amounts in kobo', () => {
    expect(PAYSTACK_PLANS.pro.monthly.amountKobo).toBe(1500000);
    expect(PAYSTACK_PLANS.business.monthly.amountKobo).toBe(5000000);

    const proMonthly = getPaystackPlanSpec('pro', 'monthly');
    expect(proMonthly).toMatchObject({
      plan: 'pro',
      interval: 'monthly',
      currency: 'NGN',
      amountKobo: 1500000,
      displayPrice: '₦15,000/mo',
    });

    const bizAnnual = getPaystackPlanSpec('BUSINESS', 'annual');
    expect(bizAnnual).toMatchObject({
      plan: 'business',
      interval: 'annual',
      currency: 'NGN',
      amountKobo: 50000000,
      displayPrice: '₦500,000/yr',
    });

    expect(getPaystackPlanSpec('enterprise')).toBeNull();
  });

  it('verifies valid Paystack HMAC-SHA512 signature and rejects invalid signatures', () => {
    const rawBody = JSON.stringify({ event: 'charge.success', data: { reference: 'ref_123' } });
    const validSig = crypto.createHmac('sha512', secret).update(rawBody, 'utf8').digest('hex');

    expect(verifyPaystackSignature(rawBody, validSig, secret)).toBe(true);
    expect(verifyPaystackSignature(rawBody, '0'.repeat(128), secret)).toBe(false);
    expect(verifyPaystackSignature(`${rawBody} `, validSig, secret)).toBe(false);
    expect(verifyPaystackSignature(rawBody, validSig, 'wrong_secret')).toBe(false);
  });

  it('webhook handler returns 401 on invalid signature without touching the database', async () => {
    const rawBody = JSON.stringify({ event: 'charge.success', data: { reference: 'ref_bad_sig' } });
    let statusCode = null;
    let payload = null;
    const req = {
      method: 'POST',
      headers: { 'x-paystack-signature': 'deadbeef' },
      rawBody,
    };
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(body) {
        payload = body;
      },
    };

    await webhookHandler(req, res);
    expect(statusCode).toBe(401);
    expect(payload).toEqual({ error: 'invalid_signature' });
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
    expect(resolvePaystackTransition('subscription.not_renew', 'business')).toEqual({
      status: 'canceled',
      plan: 'free',
      graceUntil: null,
    });
  });

  it('processes webhook events idempotently and updates subscription + publisher plan once', async () => {
    const seenEvents = new Set();
    const state = {
      sub: { id: 'sub-1', publisher_id: 'pub-1', plan: 'pro', status: 'pending', grace_until: null },
      publisherPlan: 'free',
    };

    const mockSql = async (strings, ...values) => {
      const q = strings.join(' ').replace(/\s+/g, ' ').trim().toLowerCase();
      if (q.startsWith('insert into billing_events')) {
        const eventId = values[0];
        if (seenEvents.has(eventId)) return [];
        seenEvents.add(eventId);
        return [{ provider_event_id: eventId }];
      }
      if (q.includes('from subscriptions') && q.includes('provider_reference')) {
        return values[0] === 'bs_ref_1' ? [{ ...state.sub }] : [];
      }
      if (q.startsWith('update subscriptions')) {
        state.sub.status = values[0];
        state.sub.grace_until = values[1];
        return [];
      }
      if (q.startsWith('update publishers')) {
        state.publisherPlan = values[0];
        return [];
      }
      return [];
    };

    const chargeEvent = {
      event: 'charge.success',
      data: {
        id: 9901,
        reference: 'bs_ref_1',
        subscription_code: 'SUB_abc',
        customer: { customer_code: 'CUS_xyz' },
      },
    };

    const first = await processPaystackWebhookEvent(mockSql, chargeEvent);
    expect(first).toMatchObject({ status: 'ok', duplicate: false, matched: true });
    expect(state.sub.status).toBe('active');
    expect(state.publisherPlan).toBe('pro');

    // Replaying the exact same event is a safe no-op
    const replay = await processPaystackWebhookEvent(mockSql, chargeEvent);
    expect(replay).toEqual({ status: 'ok', duplicate: true });

    // Payment failure sets 7-day grace while preserving pro plan
    const failEvent = {
      event: 'invoice.payment_failed',
      data: { id: 9902, reference: 'bs_ref_1' },
    };
    const failed = await processPaystackWebhookEvent(mockSql, failEvent);
    expect(failed.transition.status).toBe('past_due');
    expect(state.sub.status).toBe('past_due');
    expect(state.sub.grace_until).toBeTruthy();
    expect(state.publisherPlan).toBe('pro');

    // Cancellation downgrades publisher to free
    const cancelEvent = {
      event: 'subscription.disable',
      data: { id: 9903, reference: 'bs_ref_1' },
    };
    await processPaystackWebhookEvent(mockSql, cancelEvent);
    expect(state.sub.status).toBe('canceled');
    expect(state.publisherPlan).toBe('free');
  });

  it('computes 80% monthly play soft warning correctly without hard-stopping unlimited plans', () => {
    expect(computeMonthlyUsageStatus(3999, 5000)).toMatchObject({
      monthPlays: 3999,
      limit: 5000,
      percentUsed: 80.0,
      warningAt80: true,
    });
    expect(computeMonthlyUsageStatus(3990, 5000)).toMatchObject({
      percentUsed: 79.8,
      warningAt80: false,
    });
    expect(computeMonthlyUsageStatus(40000, 50000)).toMatchObject({
      percentUsed: 80.0,
      warningAt80: true,
    });
    expect(computeMonthlyUsageStatus(999999, null)).toMatchObject({
      limit: null,
      warningAt80: false,
    });
  });
});
