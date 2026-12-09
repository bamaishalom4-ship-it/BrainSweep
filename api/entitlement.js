import { getSql } from './_db.js';
import {
  isValidPubKey,
  getPlanEntitlement,
  signEntitlement,
} from './_licensing.js';

export default async function handler(req, res) {
  if (req.method && req.method !== 'GET') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }

  const pub = req.query && typeof req.query.pub === 'string' ? req.query.pub.trim() : '';
  if (!isValidPubKey(pub)) {
    res.status(400).json({ error: 'invalid_pub_key' });
    return;
  }

  const secret = process.env.ENTITLEMENT_SIGNING_SECRET;
  if (!secret) {
    res.status(500).json({ error: 'server_misconfigured' });
    return;
  }

  try {
    const sql = getSql();
    const rows = await sql`
      select pub_key, plan, status
      from publishers
      where pub_key = ${pub}
      limit 1
    `;

    if (rows.length === 0 || rows[0].status !== 'active') {
      res.status(404).json({ error: 'publisher_not_found' });
      return;
    }

    const ent = getPlanEntitlement(rows[0].plan);
    const payload = {
      pub: rows[0].pub_key,
      plan: ent.plan,
      features: ent.features,
      monthlyPlays: ent.monthlyPlays,
      exp: Date.now() + 15 * 60 * 1000,
    };
    const signature = signEntitlement(payload, secret);

    res.setHeader('Cache-Control', 'public, s-maxage=60');
    res.status(200).json({ ...payload, signature });
  } catch {
    res.status(500).json({ error: 'database_error' });
  }
}
