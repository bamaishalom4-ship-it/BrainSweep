import { getSql } from '../_db.js';
import { getPlanEntitlement } from '../_licensing.js';
import { getLagosDateKeyServer } from '../_rounds.js';
import { hashDashboardToken, buildDashboardSummary } from '../_analytics.js';
import { computeMonthlyUsageStatus } from '../_billing.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function handler(req, res) {
  if (req.method && req.method !== 'GET') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }

  const authHeader =
    (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  const match = /^Bearer\s+(.+)$/i.exec(String(authHeader).trim());
  if (!match) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }

  const tokenHash = hashDashboardToken(match[1]);
  const today = getLagosDateKeyServer();
  const defaultFrom = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
  const from =
    req.query && typeof req.query.from === 'string' && DATE_RE.test(req.query.from)
      ? req.query.from
      : defaultFrom;
  const to =
    req.query && typeof req.query.to === 'string' && DATE_RE.test(req.query.to)
      ? req.query.to
      : today;
  const requestedPub = req.query && typeof req.query.pub === 'string' ? req.query.pub.trim() : '';

  try {
    const sql = getSql();
    const tokenRows = await sql`
      select t.publisher_id, p.pub_key, p.name, p.plan, p.status
      from dashboard_tokens t
      join publishers p on p.id = t.publisher_id
      where t.token_hash = ${tokenHash}
      limit 1
    `;

    if (tokenRows.length === 0) {
      res.status(401).json({ error: 'invalid_token' });
      return;
    }

    const pubRow = tokenRows[0];
    if (requestedPub && requestedPub !== pubRow.pub_key) {
      res.status(403).json({ error: 'forbidden_publisher_scope' });
      return;
    }

    const monthStart = `${today.slice(0, 7)}-01`;
    const [eventRows, roundRows, uniqueRows, monthPlayRows] = await Promise.all([
      sql`
        select day::text as day, type, sum(count)::int as count
        from events
        where publisher_id = ${pubRow.publisher_id}
          and day >= ${from}::date
          and day <= ${to}::date
        group by day, type
        order by day asc
      `,
      sql`
        select difficulty, avg(score)::float as avg_score
        from rounds
        where publisher_id = ${pubRow.publisher_id}
          and status = 'accepted'
          and finished_at >= ${from}::date
          and finished_at < (${to}::date + interval '1 day')
        group by difficulty
      `,
      sql`
        select day::text as day, count(*)::int as unique_count
        from unique_players_daily
        where publisher_id = ${pubRow.publisher_id}
          and day >= ${from}::date
          and day <= ${to}::date
        group by day
        order by day asc
      `,
      sql`
        select coalesce(sum(count), 0)::int as month_plays
        from events
        where publisher_id = ${pubRow.publisher_id}
          and type = 'game_start'
          and day >= ${monthStart}::date
      `,
    ]);

    const summary = buildDashboardSummary(eventRows, roundRows, uniqueRows);
    const ent = getPlanEntitlement(pubRow.plan);
    const usage = computeMonthlyUsageStatus(
      monthPlayRows[0] ? monthPlayRows[0].month_plays : 0,
      ent.monthlyPlays
    );

    res.status(200).json({
      publisher: {
        pubKey: pubRow.pub_key,
        name: pubRow.name,
        plan: pubRow.plan,
        monthlyPlayLimit: ent.monthlyPlays,
      },
      usage,
      range: { from, to },
      ...summary,
    });
  } catch {
    res.status(500).json({ error: 'database_error' });
  }
}
