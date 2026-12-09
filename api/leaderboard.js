import { getSql } from '../_db.js';
import { isValidPubKey, getPlanEntitlement } from '../_licensing.js';
import { isValidDifficulty, getLagosDateKeyServer } from '../_rounds.js';

export default async function handler(req, res) {
  if (req.method && req.method !== 'GET') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }

  const difficulty =
    req.query && typeof req.query.difficulty === 'string'
      ? req.query.difficulty.trim().toLowerCase()
      : 'easy';
  const board =
    req.query && typeof req.query.board === 'string'
      ? req.query.board.trim().toLowerCase()
      : 'all';
  const pub = req.query && typeof req.query.pub === 'string' ? req.query.pub.trim() : '';
  const limitRaw = parseInt((req.query && req.query.limit) || '50', 10);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(50, limitRaw)) : 50;

  if (!isValidDifficulty(difficulty) || !['today', 'week', 'all'].includes(board)) {
    res.status(400).json({ error: 'invalid_parameters' });
    return;
  }

  try {
    const sql = getSql();
    let publisherId = null;

    if (pub) {
      if (!isValidPubKey(pub)) {
        res.status(400).json({ error: 'invalid_pub_key' });
        return;
      }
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
    const weekCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

    let rows;
    if (board === 'today') {
      rows = publisherId
        ? await sql`
            select distinct on (r.player_id)
              p.username, r.score, r.time_ms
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
        : await sql`
            select distinct on (r.player_id)
              p.username, r.score, r.time_ms
            from rounds r
            join players p on p.player_id = r.player_id
            where r.status in ('accepted', 'imported')
              and r.difficulty = ${difficulty}
              and r.is_daily = true
              and r.daily_key = ${todayKey}
              and r.score > 0
            order by r.player_id, r.score desc, r.time_ms asc
          `;
    } else if (board === 'week') {
      rows = publisherId
        ? await sql`
            select distinct on (r.player_id)
              p.username, r.score, r.time_ms
            from rounds r
            join players p on p.player_id = r.player_id
            where r.status in ('accepted', 'imported')
              and r.difficulty = ${difficulty}
              and r.is_daily = false
              and r.finished_at >= ${weekCutoff}
              and r.publisher_id = ${publisherId}
              and r.score > 0
            order by r.player_id, r.score desc, r.time_ms asc
          `
        : await sql`
            select distinct on (r.player_id)
              p.username, r.score, r.time_ms
            from rounds r
            join players p on p.player_id = r.player_id
            where r.status in ('accepted', 'imported')
              and r.difficulty = ${difficulty}
              and r.is_daily = false
              and r.finished_at >= ${weekCutoff}
              and r.score > 0
            order by r.player_id, r.score desc, r.time_ms asc
          `;
    } else {
      rows = publisherId
        ? await sql`
            select distinct on (r.player_id)
              p.username, r.score, r.time_ms
            from rounds r
            join players p on p.player_id = r.player_id
            where r.status in ('accepted', 'imported')
              and r.difficulty = ${difficulty}
              and r.publisher_id = ${publisherId}
              and r.score > 0
            order by r.player_id, r.score desc, r.time_ms asc
          `
        : await sql`
            select distinct on (r.player_id)
              p.username, r.score, r.time_ms
            from rounds r
            join players p on p.player_id = r.player_id
            where r.status in ('accepted', 'imported')
              and r.difficulty = ${difficulty}
              and r.score > 0
            order by r.player_id, r.score desc, r.time_ms asc
          `;
    }

    const ranked = rows
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : (a.time_ms || 60000) - (b.time_ms || 60000)))
      .slice(0, limit)
      .map((r, idx) => ({
        position: idx + 1,
        username: r.username,
        score: r.score,
        timeMs: r.time_ms || 60000,
      }));

    res.setHeader('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=60');
    res.status(200).json({ status: 'ok', rows: ranked });
  } catch {
    res.status(500).json({ error: 'database_error' });
  }
}
