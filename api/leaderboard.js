import crypto from 'node:crypto';
import { getSql } from './_db.js';
import { isValidPubKey, getPlanEntitlement } from './_licensing.js';
import { isValidDifficulty, getLagosDateKeyServer } from './_rounds.js';

const ALLOWED_QUERY_KEYS = new Set(['scope', 'difficulty', 'pub', 'limit']);
const ALLOWED_SCOPES = new Set(['global', 'daily', 'publisher']);
const DEFAULT_SCOPE = 'global';
const DEFAULT_DIFFICULTY = 'easy';
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

function extractQuery(req) {
  if (req && req.query && typeof req.query === 'object') {
    return req.query;
  }
  if (req && typeof req.url === 'string') {
    const parsed = new URL(req.url, 'http://localhost');
    const out = {};
    for (const [key, value] of parsed.searchParams.entries()) {
      if (Object.prototype.hasOwnProperty.call(out, key)) {
        out[key] = Array.isArray(out[key]) ? [...out[key], value] : [out[key], value];
      } else {
        out[key] = value;
      }
    }
    return out;
  }
  return {};
}

function parseAndValidateQuery(rawQuery) {
  const keys = Object.keys(rawQuery || {});
  for (const key of keys) {
    if (!ALLOWED_QUERY_KEYS.has(key)) {
      return { ok: false, error: 'invalid_parameters' };
    }
    if (Array.isArray(rawQuery[key])) {
      return { ok: false, error: 'invalid_parameters' };
    }
  }

  const rawScope = rawQuery.scope;
  const scope =
    rawScope === undefined || rawScope === ''
      ? DEFAULT_SCOPE
      : String(rawScope).trim().toLowerCase();
  if (!ALLOWED_SCOPES.has(scope)) {
    return { ok: false, error: 'invalid_scope' };
  }

  const rawDifficulty = rawQuery.difficulty;
  const difficulty =
    rawDifficulty === undefined || rawDifficulty === ''
      ? DEFAULT_DIFFICULTY
      : String(rawDifficulty).trim().toLowerCase();
  if (!isValidDifficulty(difficulty)) {
    return { ok: false, error: 'invalid_difficulty' };
  }

  const rawLimit = rawQuery.limit;
  let limit = DEFAULT_LIMIT;
  if (rawLimit !== undefined && rawLimit !== '') {
    const limitStr = String(rawLimit).trim();
    if (!/^\d+$/.test(limitStr)) {
      return { ok: false, error: 'invalid_limit' };
    }
    const parsedLimit = Number.parseInt(limitStr, 10);
    if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > MAX_LIMIT) {
      return { ok: false, error: 'invalid_limit' };
    }
    limit = parsedLimit;
  }

  const rawPub = rawQuery.pub;
  const pub = rawPub === undefined ? '' : String(rawPub).trim();
  if (scope === 'publisher') {
    if (!pub || !isValidPubKey(pub)) {
      return { ok: false, error: 'invalid_pub_key' };
    }
  } else if (pub && !isValidPubKey(pub)) {
    return { ok: false, error: 'invalid_pub_key' };
  }

  return { ok: true, scope, difficulty, pub, limit };
}

export function createLeaderboardHandler({ getSqlImpl = getSql } = {}) {
  return async function handler(req, res) {
    const requestId = crypto.randomUUID().slice(0, 8);

    try {
      if (req && req.method && req.method !== 'GET') {
        res.status(405).json({ error: 'method_not_allowed' });
        return;
      }

      const rawQuery = extractQuery(req);
      const validated = parseAndValidateQuery(rawQuery);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }

      const { scope, difficulty, pub, limit } = validated;

      let sql;
      try {
        sql = getSqlImpl();
      } catch (err) {
        console.error(`[leaderboard:${requestId}] db_init_failed: ${err?.name || 'Error'}`);
        res.status(503).json({ error: 'database_unavailable' });
        return;
      }

      let publisherId = null;
      if (pub) {
        const pubs = await sql`
          select id, plan, status from publishers where pub_key = ${pub} limit 1
        `;
        if (pubs.length === 0 || pubs[0].status !== 'active') {
          res.status(404).json({ error: 'publisher_not_found' });
          return;
        }
        const ent = getPlanEntitlement(pubs[0].plan);
        if (!ent.features.leaderboards) {
          res.status(403).json({ error: 'leaderboards_not_in_plan' });
          return;
        }
        publisherId = pubs[0].id;
      }

      const todayKey = getLagosDateKeyServer();
      const queryBoard = async (usePointsColumns) => {
        if (usePointsColumns) {
          if (scope === 'daily') {
            return publisherId
              ? sql`
                  select distinct on (r.player_id)
                    p.username,
                    coalesce(r.points, r.score) as score,
                    coalesce(r.found_count, r.score) as found_count,
                    r.time_ms
                  from rounds r
                  join players p on p.player_id = r.player_id
                  where r.status in ('accepted', 'imported')
                    and r.difficulty = ${difficulty}
                    and r.is_daily = true
                    and r.daily_key = ${todayKey}
                    and r.publisher_id = ${publisherId}
                    and coalesce(r.points, r.score) > 0
                  order by r.player_id, coalesce(r.points, r.score) desc, r.time_ms asc
                `
              : sql`
                  select distinct on (r.player_id)
                    p.username,
                    coalesce(r.points, r.score) as score,
                    coalesce(r.found_count, r.score) as found_count,
                    r.time_ms
                  from rounds r
                  join players p on p.player_id = r.player_id
                  where r.status in ('accepted', 'imported')
                    and r.difficulty = ${difficulty}
                    and r.is_daily = true
                    and r.daily_key = ${todayKey}
                    and coalesce(r.points, r.score) > 0
                  order by r.player_id, coalesce(r.points, r.score) desc, r.time_ms asc
                `;
          }
          if (publisherId) {
            return sql`
              select distinct on (r.player_id)
                p.username,
                coalesce(r.points, r.score) as score,
                coalesce(r.found_count, r.score) as found_count,
                r.time_ms
              from rounds r
              join players p on p.player_id = r.player_id
              where r.status in ('accepted', 'imported')
                and r.difficulty = ${difficulty}
                and r.publisher_id = ${publisherId}
                and coalesce(r.points, r.score) > 0
              order by r.player_id, coalesce(r.points, r.score) desc, r.time_ms asc
            `;
          }
          return sql`
            select distinct on (r.player_id)
              p.username,
              coalesce(r.points, r.score) as score,
              coalesce(r.found_count, r.score) as found_count,
              r.time_ms
            from rounds r
            join players p on p.player_id = r.player_id
            where r.status in ('accepted', 'imported')
              and r.difficulty = ${difficulty}
              and coalesce(r.points, r.score) > 0
            order by r.player_id, coalesce(r.points, r.score) desc, r.time_ms asc
          `;
        }

        // Fallback query when migration 2026-12-09_headline_score.sql has not been applied yet
        if (scope === 'daily') {
          return publisherId
            ? sql`
                select distinct on (r.player_id)
                  p.username, r.score, r.score as found_count, r.time_ms
                from rounds r
                join players p on p.player_id = r.player_id
                where r.status in ('accepted', 'imported')
                  and r.difficulty = ${difficulty}
                  and r.is_daily = true
                  and r.daily_key = ${todayKey}
                  and r.publisher_id = ${publisherId}
                  and r.score > 0
                order by r.player_id, r.score desc, r.time_ms asc
              `
            : sql`
                select distinct on (r.player_id)
                  p.username, r.score, r.score as found_count, r.time_ms
                from rounds r
                join players p on p.player_id = r.player_id
                where r.status in ('accepted', 'imported')
                  and r.difficulty = ${difficulty}
                  and r.is_daily = true
                  and r.daily_key = ${todayKey}
                  and r.score > 0
                order by r.player_id, r.score desc, r.time_ms asc
              `;
        }
        if (publisherId) {
          return sql`
            select distinct on (r.player_id)
              p.username, r.score, r.score as found_count, r.time_ms
            from rounds r
            join players p on p.player_id = r.player_id
            where r.status in ('accepted', 'imported')
              and r.difficulty = ${difficulty}
              and r.publisher_id = ${publisherId}
              and r.score > 0
            order by r.player_id, r.score desc, r.time_ms asc
          `;
        }
        return sql`
          select distinct on (r.player_id)
            p.username, r.score, r.score as found_count, r.time_ms
          from rounds r
          join players p on p.player_id = r.player_id
          where r.status in ('accepted', 'imported')
            and r.difficulty = ${difficulty}
            and r.score > 0
          order by r.player_id, r.score desc, r.time_ms asc
        `;
      };

      let rows;
      try {
        rows = await queryBoard(true);
      } catch (qErr) {
        if (qErr && qErr.code === '42703') {
          rows = await queryBoard(false);
        } else {
          throw qErr;
        }
      }

      const entries = (Array.isArray(rows) ? rows : [])
        .sort((a, b) =>
          b.score !== a.score ? b.score - a.score : (a.time_ms || 60000) - (b.time_ms || 60000)
        )
        .slice(0, limit)
        .map((r, idx) => {
          const entry = {
            position: idx + 1,
            username: r.username,
            score: r.score,
            timeMs: r.time_ms || 60000,
          };
          if (r.found_count !== undefined && r.found_count !== null) {
            entry.foundCount = r.found_count;
          }
          return entry;
        });

      if (scope === 'publisher' || Boolean(publisherId)) {
        res.setHeader('Cache-Control', 'no-store');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=15, s-maxage=30');
      }

      res.status(200).json({ entries });
    } catch (err) {
      console.error(`[leaderboard:${requestId}] request_failed: ${err?.code || err?.name || 'Error'}`);
      res.status(503).json({ error: 'database_unavailable' });
    }
  };
}

export default createLeaderboardHandler();
