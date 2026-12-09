import crypto from 'node:crypto';
import { getSql } from '../_db.js';
import { isValidPubKey } from '../_licensing.js';
import {
  SCORE_VALIDATION_CONFIG,
  getLagosDateKeyServer,
  isValidDifficulty,
  signRoundToken,
  getClientIpHash,
} from '../_rounds.js';

async function checkAndIncrementRateLimit(sql, bucketKey, maxPerHour) {
  const windowHour = new Date();
  windowHour.setUTCMinutes(0, 0, 0);
  const rows = await sql`
    insert into rate_limits (bucket_key, window_hour, count)
    values (${bucketKey}, ${windowHour.toISOString()}, 1)
    on conflict (bucket_key, window_hour)
    do update set count = rate_limits.count + 1
    returning count
  `;
  return rows[0].count <= maxPerHour;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }

  const secret = process.env.ROUND_SIGNING_SECRET;
  if (!secret) {
    res.status(500).json({ error: 'server_misconfigured' });
    return;
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  const playerId = typeof body.playerId === 'string' ? body.playerId.trim().slice(0, 80) : '';
  const difficulty = typeof body.difficulty === 'string' ? body.difficulty.trim().toLowerCase() : '';
  const isDaily = Boolean(body.isDaily);
  const pub = typeof body.pub === 'string' ? body.pub.trim() : '';

  if (!playerId || !isValidDifficulty(difficulty)) {
    res.status(400).json({ error: 'invalid_parameters' });
    return;
  }

  try {
    const sql = getSql();
    const dailyKey = getLagosDateKeyServer();
    const ipHash = getClientIpHash(req, dailyKey, process.env.ANALYTICS_DAILY_SALT || 'bs');

    const [playerOk, ipOk] = await Promise.all([
      checkAndIncrementRateLimit(sql, `round:player:${playerId}`, SCORE_VALIDATION_CONFIG.MAX_STARTS_PER_HOUR),
      checkAndIncrementRateLimit(sql, `round:ip:${ipHash}`, SCORE_VALIDATION_CONFIG.MAX_STARTS_PER_HOUR),
    ]);

    if (!playerOk || !ipOk) {
      res.status(429).json({ error: 'rate_limited' });
      return;
    }

    let publisherId = null;
    if (pub && isValidPubKey(pub)) {
      const pubs = await sql`
        select id from publishers where pub_key = ${pub} and status = 'active' limit 1
      `;
      if (pubs.length > 0) {
        publisherId = pubs[0].id;
      }
    }

    const roundId = crypto.randomUUID();
    const startedAt = new Date();
    const startedAtMs = startedAt.getTime();

    await sql`
      insert into rounds (round_id, player_id, publisher_id, difficulty, is_daily, daily_key, started_at, status)
      values (${roundId}, ${playerId}, ${publisherId}, ${difficulty}, ${isDaily}, ${isDaily ? dailyKey : null}, ${startedAt.toISOString()}, 'started')
    `;

    const token = signRoundToken(roundId, startedAtMs, secret);
    res.status(200).json({ roundId, token, startedAtMs });
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
}
