/**
 * Plan 008 Step 4: Weekly usage & grace-period reconciliation report
 * Lists publishers at >= 80% of monthly plays (soft warning only; never hard-stops widget)
 * and flags past_due subscriptions whose 7-day grace window has expired.
 * Pass --apply-downgrades to downgrade expired past_due subscriptions to 'free'.
 */
import { getSql } from '../api/_db.js';
import { getPlanEntitlement } from '../api/_licensing.js';
import { computeMonthlyUsageStatus } from '../api/_billing.js';
import { getLagosDateKeyServer } from '../api/_rounds.js';
import { loadLocalEnv } from './_env.mjs';

loadLocalEnv();

const applyDowngrades = process.argv.includes('--apply-downgrades');
const sql = getSql();
const monthStart = `${getLagosDateKeyServer().slice(0, 7)}-01`;

const pubs = await sql`
  select p.id, p.pub_key, p.name, p.contact_email, p.plan,
         coalesce(sum(e.count), 0)::int as month_plays
  from publishers p
  left join events e
    on e.publisher_id = p.id
   and e.type = 'game_start'
   and e.day >= ${monthStart}::date
  where p.status = 'active'
  group by p.id
  order by month_plays desc
`;

const warnings = [];
for (const p of pubs) {
  const ent = getPlanEntitlement(p.plan);
  const usage = computeMonthlyUsageStatus(p.month_plays, ent.monthlyPlays);
  if (usage.warningAt80) {
    warnings.push({
      name: p.name,
      pub_key: p.pub_key,
      email: p.contact_email,
      plan: p.plan,
      monthPlays: usage.monthPlays,
      limit: usage.limit,
      percentUsed: usage.percentUsed,
    });
  }
}

const expiredGrace = await sql`
  select s.id as sub_id, s.publisher_id, p.pub_key, p.name, p.contact_email, s.grace_until
  from subscriptions s
  join publishers p on p.id = s.publisher_id
  where s.status = 'past_due'
    and s.grace_until is not null
    and s.grace_until <= now()
`;

let downgradedCount = 0;
if (applyDowngrades && expiredGrace.length > 0) {
  for (const row of expiredGrace) {
    await sql`update subscriptions set status = 'canceled', updated_at = now() where id = ${row.sub_id}`;
    await sql`update publishers set plan = 'free' where id = ${row.publisher_id}`;
    downgradedCount++;
  }
}

console.log(
  JSON.stringify(
    {
      monthStart,
      over80PercentCount: warnings.length,
      over80PercentPublishers: warnings,
      expiredGraceCount: expiredGrace.length,
      downgradedCount,
    },
    null,
    2
  )
);
