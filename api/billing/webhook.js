import { getSql } from '../_db.js';
import { verifyPaystackSignature, resolvePaystackTransition } from '../_billing.js';

// Disable automatic body parsing on Vercel so we verify HMAC-SHA512 against the exact raw bytes
export const config = {
  api: {
    bodyParser: false,
  },
};

async function readRawBody(req) {
  if (typeof req.rawBody === 'string') return req.rawBody;
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  if (typeof req.body === 'string') return req.body;
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function processPaystackWebhookEvent(sql, parsedEvent) {
  const eventType = typeof parsedEvent.event === 'string' ? parsedEvent.event.trim() : '';
  const data = parsedEvent.data && typeof parsedEvent.data === 'object' ? parsedEvent.data : {};
  const reference = typeof data.reference === 'string' ? data.reference.trim() : '';
  const subscriptionCode =
    typeof data.subscription_code === 'string' ? data.subscription_code.trim() : '';
  const customerCode =
    data.customer && typeof data.customer.customer_code === 'string'
      ? data.customer.customer_code.trim()
      : '';
  const eventId = `${eventType}:${data.id || reference || subscriptionCode || 'unknown'}`;

  if (!eventType || eventId.endsWith(':unknown')) {
    return { status: 'ignored', duplicate: false };
  }

  // Idempotent event ledger — duplicate replays exit without mutating state
  const inserted = await sql`
    insert into billing_events (provider_event_id, provider, event_type)
    values (${eventId}, 'paystack', ${eventType})
    on conflict (provider_event_id) do nothing
    returning provider_event_id
  `;
  if (inserted.length === 0) {
    return { status: 'ok', duplicate: true };
  }

  // Resolve target subscription row
  let subRows = [];
  if (reference) {
    subRows = await sql`
      select id, publisher_id, plan, status
      from subscriptions
      where provider_reference = ${reference}
      limit 1
    `;
  }
  if (subRows.length === 0 && subscriptionCode) {
    subRows = await sql`
      select id, publisher_id, plan, status
      from subscriptions
      where provider_subscription_code = ${subscriptionCode}
      limit 1
    `;
  }
  if (subRows.length === 0 && data.metadata && data.metadata.publisher_id) {
    subRows = await sql`
      select id, publisher_id, plan, status
      from subscriptions
      where publisher_id = ${data.metadata.publisher_id}
      order by created_at desc
      limit 1
    `;
  }

  if (subRows.length === 0) {
    return { status: 'ok', duplicate: false, matched: false };
  }

  const sub = subRows[0];
  const transition = resolvePaystackTransition(eventType, sub.plan);
  if (!transition) {
    return { status: 'ok', duplicate: false, matched: true, action: 'noop' };
  }

  await sql`
    update subscriptions
    set status = ${transition.status},
        grace_until = ${transition.graceUntil},
        provider_subscription_code = coalesce(nullif(${subscriptionCode}, ''), provider_subscription_code),
        provider_customer_code = coalesce(nullif(${customerCode}, ''), provider_customer_code),
        updated_at = now()
    where id = ${sub.id}
  `;

  if (transition.plan) {
    await sql`
      update publishers
      set plan = ${transition.plan}
      where id = ${sub.publisher_id}
    `;
  }

  return { status: 'ok', duplicate: false, matched: true, transition };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }

  const secret = process.env.PAYSTACK_WEBHOOK_SECRET || process.env.PAYSTACK_SECRET_KEY;
  if (!secret) {
    res.status(500).json({ error: 'paystack_not_configured' });
    return;
  }

  const signature =
    (req.headers && (req.headers['x-paystack-signature'] || req.headers['X-Paystack-Signature'])) ||
    '';
  const rawBody = await readRawBody(req);

  // Verify HMAC-SHA512 BEFORE parsing JSON
  if (!verifyPaystackSignature(rawBody, String(signature), secret)) {
    res.status(401).json({ error: 'invalid_signature' });
    return;
  }

  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    res.status(400).json({ error: 'invalid_json' });
    return;
  }

  try {
    const sql = getSql();
    const result = await processPaystackWebhookEvent(sql, parsed);
    res.status(200).json(result);
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
}
