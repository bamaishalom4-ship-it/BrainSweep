import { getSql } from '../_db.js';
import { verifyRewardToken, hashSecretKey } from '../_rewards.js';

export default async function handler(req, res) {
  if (req.method && req.method !== 'GET') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }

  const authHeader =
    (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  const match = /^Bearer\s+(sk_live_[A-Za-z0-9_-]+)$/i.exec(String(authHeader).trim());
  if (!match) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }

  const token = req.query && typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (!token) {
    res.status(400).json({ error: 'missing_token' });
    return;
  }

  const signingSecret =
    process.env.REWARD_SIGNING_SECRET || process.env.ENTITLEMENT_SIGNING_SECRET;
  if (!signingSecret) {
    res.status(500).json({ error: 'server_misconfigured' });
    return;
  }

  const verified = verifyRewardToken(token, signingSecret);
  if (!verified.valid) {
    res.status(400).json({ valid: false, error: 'invalid_or_expired_token' });
    return;
  }

  try {
    const sql = getSql();
    const secretHash = hashSecretKey(match[1]);
    const secretRows = await sql`
      select publisher_id from publisher_api_secrets where secret_hash = ${secretHash} limit 1
    `;
    if (secretRows.length === 0) {
      res.status(401).json({ error: 'invalid_secret_key' });
      return;
    }

    const callerPublisherId = secretRows[0].publisher_id;
    const { grantId, publisherId, ruleId } = verified.payload;

    if (callerPublisherId !== publisherId) {
      res.status(403).json({ valid: false, error: 'cross_publisher_forbidden' });
      return;
    }

    const grantRows = await sql`
      select g.id, g.rule_id, r.label, r.payload
      from reward_grants g
      join reward_rules r on r.id = g.rule_id
      where g.id = ${grantId}
        and g.publisher_id = ${callerPublisherId}
        and g.rule_id = ${ruleId}
      limit 1
    `;

    if (grantRows.length === 0) {
      res.status(404).json({ valid: false, error: 'grant_not_found' });
      return;
    }

    res.status(200).json({
      valid: true,
      grantId: grantRows[0].id,
      ruleId: grantRows[0].rule_id,
      label: grantRows[0].label,
      payload: grantRows[0].payload || {},
    });
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
}
