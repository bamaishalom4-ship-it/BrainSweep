import crypto from 'node:crypto';

// Confirmed publisher pricing (NGN, stored in kobo for Paystack)
export const PAYSTACK_PLANS = {
  pro: {
    name: 'Pro',
    currency: 'NGN',
    monthly: {
      amountKobo: 1500000, // ₦15,000 / month
      displayPrice: '₦15,000/mo',
      envPlanCode: 'PAYSTACK_PLAN_PRO_MONTHLY',
    },
    annual: {
      amountKobo: 15000000, // ₦150,000 / year (2 months free)
      displayPrice: '₦150,000/yr',
      envPlanCode: 'PAYSTACK_PLAN_PRO_ANNUAL',
    },
  },
  business: {
    name: 'Business',
    currency: 'NGN',
    monthly: {
      amountKobo: 5000000, // ₦50,000 / month
      displayPrice: '₦50,000/mo',
      envPlanCode: 'PAYSTACK_PLAN_BUSINESS_MONTHLY',
    },
    annual: {
      amountKobo: 50000000, // ₦500,000 / year (2 months free)
      displayPrice: '₦500,000/yr',
      envPlanCode: 'PAYSTACK_PLAN_BUSINESS_ANNUAL',
    },
  },
};

export function getPaystackPlanSpec(plan, interval = 'monthly') {
  const cleanPlan = String(plan || '').trim().toLowerCase();
  const cleanInterval = String(interval || 'monthly').trim().toLowerCase() === 'annual' ? 'annual' : 'monthly';
  const planEntry = PAYSTACK_PLANS[cleanPlan];
  if (!planEntry) return null;
  const spec = planEntry[cleanInterval];
  return {
    plan: cleanPlan,
    interval: cleanInterval,
    currency: planEntry.currency,
    amountKobo: spec.amountKobo,
    displayPrice: spec.displayPrice,
    planCode: process.env[spec.envPlanCode] || '',
  };
}

export function verifyPaystackSignature(rawBody, signatureHeader, secretKey) {
  if (typeof rawBody !== 'string' || typeof signatureHeader !== 'string' || !secretKey) {
    return false;
  }
  const cleanSig = signatureHeader.trim().toLowerCase();
  if (!cleanSig) return false;
  const expected = crypto
    .createHmac('sha512', secretKey)
    .update(rawBody, 'utf8')
    .digest('hex')
    .toLowerCase();
  const a = Buffer.from(cleanSig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function resolvePaystackTransition(eventType, targetPlan = 'pro', nowMs = Date.now()) {
  if (eventType === 'charge.success' || eventType === 'subscription.create') {
    return { status: 'active', plan: targetPlan, graceUntil: null };
  }
  if (eventType === 'invoice.payment_failed') {
    return {
      status: 'past_due',
      plan: null, // keep existing plan during 7-day grace window
      graceUntil: new Date(nowMs + 7 * 86400000).toISOString(),
    };
  }
  if (eventType === 'subscription.disable' || eventType === 'subscription.not_renew') {
    return { status: 'canceled', plan: 'free', graceUntil: null };
  }
  return null;
}

export function computeMonthlyUsageStatus(monthPlays, monthlyPlayLimit) {
  const plays = Math.max(0, Number(monthPlays) || 0);
  if (!monthlyPlayLimit || monthlyPlayLimit <= 0) {
    return { monthPlays: plays, limit: null, percentUsed: 0, warningAt80: false };
  }
  const percentUsed = Number(((plays / monthlyPlayLimit) * 100).toFixed(1));
  return {
    monthPlays: plays,
    limit: monthlyPlayLimit,
    percentUsed,
    warningAt80: percentUsed >= 80,
  };
}
