import crypto from 'node:crypto';
import { getSql } from '../_db.js';
import { isValidPubKey } from '../_licensing.js';
import { getPaystackPlanSpec } from '../_billing.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }

  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  if (!secretKey) {
    res.status(500).json({ error: 'paystack_not_configured' });
    return;
  }

  let body = {};
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  } catch {
    res.status(400).json({ error: 'invalid_json' });
    return;
  }

  const pubKey = typeof body.pubKey === 'string' ? body.pubKey.trim() : '';
  const spec = getPaystackPlanSpec(body.plan, body.interval);

  if (!isValidPubKey(pubKey) || !spec) {
    res.status(400).json({ error: 'invalid_checkout_parameters' });
    return;
  }

  try {
    const sql = getSql();
    const pubs = await sql`
      select id, pub_key, name, contact_email, status
      from publishers
      where pub_key = ${pubKey}
      limit 1
    `;
    if (pubs.length === 0 || pubs[0].status !== 'active') {
      res.status(404).json({ error: 'publisher_not_found' });
      return;
    }

    const pub = pubs[0];
    const reference = `bs_${spec.plan}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const callbackUrl =
      (process.env.SITE_URL || 'https://brainsweep-tau.vercel.app').replace(/\/$/, '') +
      '/dashboard/';

    const initBody = {
      email: pub.contact_email,
      amount: spec.amountKobo,
      currency: spec.currency,
      reference,
      callback_url: callbackUrl,
      metadata: {
        publisher_id: pub.id,
        pub_key: pub.pub_key,
        plan: spec.plan,
        interval: spec.interval,
      },
    };
    if (spec.planCode) {
      initBody.plan = spec.planCode;
    }

    // Hosted Paystack checkout only — never touch or store card data
    const psResp = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(initBody),
    });

    const psData = await psResp.json();
    if (!psResp.ok || !psData || !psData.status || !psData.data || !psData.data.authorization_url) {
      res.status(502).json({ error: 'paystack_init_failed' });
      return;
    }

    await sql`
      insert into subscriptions (publisher_id, provider, provider_reference, plan, billing_interval, status)
      values (${pub.id}, 'paystack', ${reference}, ${spec.plan}, ${spec.interval}, 'pending')
    `;

    res.status(200).json({
      status: 'ok',
      provider: 'paystack',
      authorizationUrl: psData.data.authorization_url,
      reference,
      plan: spec.plan,
      interval: spec.interval,
      amountKobo: spec.amountKobo,
      currency: spec.currency,
    });
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
}
