import crypto from 'node:crypto';
import { getSql } from '../_db.js';
import { isValidPubKey } from '../_licensing.js';
import {
  SCORE_VALIDATION_CONFIG,
  getLagosDateKeyServer,
  isValidDifficulty,
  signBoundRoundToken,
  getClientIpHash,
} from '../_rounds.js';
import { hashStringToSeed } from '../../src/rng.js';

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

export function createStartHandler({ getSqlImpl = getSql } = {}) {
  return async function handler(req, res) {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'method_not_allowed' });
      return;
    }

    const secret = process.env.ROUND_SIGNING_SECRET;
    if (!secret) {
      res.status(500).json({ error: 'server_misconfigured' });
      return;
    }

    let body = {};
    try {
      body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    } catch {
      res.status(400).json({ error: 'invalid_json' });
      return;
    }

    const playerId = typeof body.playerId === 'string' ? body.playerId.trim().slice(0, 80) : '';
    const difficulty =
      typeof body.difficulty === 'string' ? body.difficulty.trim().toLowerCase() : '';
    const isDaily = Boolean(body.isDaily);
    const pub = typeof body.pub === 'string' ? body.pub.trim() : '';

    if (!playerId || !isValidDifficulty(difficulty)) {
      res.status(400).json({ error: 'invalid_parameters' });
      return;
    }

    const targetCount = SCORE_VALIDATION_CONFIG.DIFFICULTY_TARGETS[difficulty];

    try {
      const sql = getSqlImpl();
      const dailyKey = getLagosDateKeyServer();
      const ipHash = getClientIpHash(req, dailyKey, process.env.ANALYTICS_DAILY_SALT || 'bs');

      const [playerOk, ipOk] = await Promise.all([
        checkAndIncrementRateLimit(
          sql,
          `round:player:${playerId}`,
          SCORE_VALIDATION_CONFIG.MAX_STARTS_PER_HOUR
        ),
        checkAndIncrementRateLimit(
          sql,
          `round:ip:${ipHash}`,
          SCORE_VALIDATION_CONFIG.MAX_STARTS_PER_HOUR
        ),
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

      // Daily Sweep seed is always server-derived; standard rounds bind client seed if provided or fresh random seed
      let seed;
      if (isDaily) {
        seed = hashStringToSeed(`${dailyKey}:${difficulty}`);
      } else if (
        typeof body.seed === 'number' &&
        Number.isInteger(body.seed) &&
        body.seed >= 0 &&
        body.seed <= 0xffffffff
      ) {
        seed = body.seed >>> 0;
      } else {
        seed = crypto.randomBytes(4).readUInt32BE(0);
      }

      await sql`
        insert into rounds (round_id, player_id, publisher_id, difficulty, is_daily, daily_key, started_at, status)
        values (${roundId}, ${playerId}, ${publisherId}, ${difficulty}, ${isDaily}, ${isDaily ? dailyKey : null}, ${startedAt.toISOString()}, 'started')
      `;

      const token = signBoundRoundToken(
        { roundId, difficulty, targetCount, seed, startedAtMs },
        secret
      );
      res.status(200).json({ roundId, token, startedAtMs, difficulty, targetCount, seed });
    } catch {
      res.status(500).json({ error: 'server_error' });
    }
  };
}

export default createStartHandler();
