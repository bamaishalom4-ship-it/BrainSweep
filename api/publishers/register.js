import { getSql } from '../_db.js';
import { generatePubKey, normalizeDomain } from '../_licensing.js';
import { generateDashboardToken, hashDashboardToken } from '../_analytics.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }

  let body = {};
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  } catch {
    res.status(400).json({ error: 'invalid_json' });
    return;
  }

  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 120) : '';
  const requestedPlan = typeof body.plan === 'string' ? body.plan.trim().toLowerCase() : 'free';
  const rawDomains = Array.isArray(body.domains)
    ? body.domains
    : typeof body.domains === 'string'
      ? body.domains.split(/[\n,]/)
      : [];

  const domains = Array.from(
    new Set(rawDomains.map((d) => normalizeDomain(String(d || ''))).filter(Boolean))
  ).slice(0, 5);

  if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || domains.length === 0) {
    res.status(400).json({ error: 'invalid_signup_fields' });
    return;
  }

  try {
    const sql = getSql();
    const pubKey = generatePubKey('live');

    // Always start on 'free' active immediately; paid upgrades happen via Paystack checkout (Step 2)
    const inserted = await sql`
      insert into publishers (pub_key, name, contact_email, plan, status)
      values (${pubKey}, ${name}, ${email}, 'free', 'active')
      returning id, pub_key, plan, status
    `;

    const pub = inserted[0];
    for (const domain of domains) {
      await sql`
        insert into publisher_domains (publisher_id, domain)
        values (${pub.id}, ${domain})
        on conflict do nothing
      `;
    }

    const dashboardToken = generateDashboardToken();
    await sql`
      insert into dashboard_tokens (token_hash, publisher_id, label)
      values (${hashDashboardToken(dashboardToken)}, ${pub.id}, 'self-serve')
    `;

    res.status(201).json({
      status: 'ok',
      pubKey: pub.pub_key,
      plan: pub.plan,
      requestedPlan: ['free', 'pro', 'business'].includes(requestedPlan) ? requestedPlan : 'free',
      domains,
      dashboardToken,
    });
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
}
