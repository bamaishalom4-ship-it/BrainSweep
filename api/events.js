import { getSql } from './_db.js';
import { isValidPubKey } from './_licensing.js';
import { getLagosDateKeyServer } from './_rounds.js';
import {
  isAllowedEventType,
  normalizeEventDifficulty,
  hashDailyPlayer,
  computeRateBucketHash,
} from './_analytics.js';

const MAX_EVENTS_PER_HOUR = 600;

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

  const pub = typeof body.pub === 'string' ? body.pub.trim() : '';
  const type = typeof body.type === 'string' ? body.type.trim() : '';
  const difficulty = normalizeEventDifficulty(body.difficulty);
  const consentedPlayerId =
    typeof body.consentedPlayerId === 'string' ? body.consentedPlayerId.trim().slice(0, 80) : '';

  if (!isAllowedEventType(type) || !isValidPubKey(pub)) {
    res.status(400).json({ error: 'invalid_event' });
    return;
  }

  try {
    const sql = getSql();
    const day = getLagosDateKeyServer();
    const salt = process.env.ANALYTICS_DAILY_SALT || 'bs';
    const fwdHeader = req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip']);
    const rateKey = `evt:${computeRateBucketHash(fwdHeader, day, salt)}`;

    const windowHour = new Date();
    windowHour.setUTCMinutes(0, 0, 0);
    const rl = await sql`
      insert into rate_limits (bucket_key, window_hour, count)
      values (${rateKey}, ${windowHour.toISOString()}, 1)
      on conflict (bucket_key, window_hour)
      do update set count = rate_limits.count + 1
      returning count
    `;
    if (rl[0].count > MAX_EVENTS_PER_HOUR) {
      res.status(429).json({ error: 'rate_limited' });
      return;
    }

    const pubs = await sql`
      select id from publishers where pub_key = ${pub} and status = 'active' limit 1
    `;
    if (pubs.length === 0) {
      res.status(404).json({ error: 'publisher_not_found' });
      return;
    }

    const publisherId = pubs[0].id;
    await sql`
      insert into events (publisher_id, type, difficulty, day, count)
      values (${publisherId}, ${type}, ${difficulty}, ${day}, 1)
      on conflict (publisher_id, type, difficulty, day)
      do update set count = events.count + 1
    `;

    // Only store a daily-rotating salted player hash when consent is explicitly granted
    if (consentedPlayerId) {
      const playerHash = hashDailyPlayer(consentedPlayerId, day, salt);
      await sql`
        insert into unique_players_daily (publisher_id, day, player_hash)
        values (${publisherId}, ${day}, ${playerHash})
        on conflict do nothing
      `;
    }

    res.status(204).end();
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
}
