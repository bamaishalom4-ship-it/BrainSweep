import crypto from 'node:crypto';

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
