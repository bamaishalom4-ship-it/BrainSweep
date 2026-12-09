import fs from 'node:fs';
import path from 'node:path';
import { getSql } from '../api/_db.js';
import { buildDashboardSummary } from '../api/_analytics.js';
import { loadLocalEnv } from './_env.mjs';

loadLocalEnv();

const monthIdx = process.argv.indexOf('--month');
const month = monthIdx !== -1 ? (process.argv[monthIdx + 1] || '').trim() : '';
if (!/^\d{4}-\d{2}$/.test(month)) {
  console.error('Usage: node scripts/monthly-report.mjs --month YYYY-MM');
  process.exit(1);
}

const [yearStr, monStr] = month.split('-');
const year = parseInt(yearStr, 10);
const mon = parseInt(monStr, 10);
const from = `${month}-01`;
const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
const to = `${month}-${String(lastDay).padStart(2, '0')}`;

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const outDir = path.join(process.cwd(), 'reports', month);
fs.mkdirSync(outDir, { recursive: true });

const sql = getSql();
const publishers = await sql`select id, pub_key, name, plan from publishers where status = 'active'`;

for (const pub of publishers) {
  const [eventRows, roundRows, uniqueRows] = await Promise.all([
    sql`
      select day::text as day, type, sum(count)::int as count
      from events
      where publisher_id = ${pub.id} and day >= ${from}::date and day <= ${to}::date
      group by day, type order by day asc
    `,
    sql`
      select difficulty, avg(score)::float as avg_score
      from rounds
      where publisher_id = ${pub.id} and status = 'accepted'
        and finished_at >= ${from}::date and finished_at < (${to}::date + interval '1 day')
      group by difficulty
    `,
    sql`
      select day::text as day, count(*)::int as unique_count
      from unique_players_daily
      where publisher_id = ${pub.id} and day >= ${from}::date and day <= ${to}::date
      group by day order by day asc
    `,
  ]);

  const summary = buildDashboardSummary(eventRows, roundRows, uniqueRows);
  const bestDay = summary.daily.reduce(
    (best, d) => (!best || d.roundsStarted > best.roundsStarted ? d : best),
    null
  );

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>BrainSweep Monthly Report — ${esc(pub.name)} (${esc(month)})</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 720px; margin: 24px auto; padding: 16px; color: #111; }
    h1 { margin-bottom: 4px; }
    .meta { color: #555; margin-bottom: 20px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; margin-bottom: 20px; }
    .card { border: 1px solid #ddd; border-radius: 8px; padding: 12px; }
    .card b { display: block; font-size: 1.4rem; margin-top: 4px; }
    .insight { background: #fff7ed; border-left: 4px solid #fc6200; padding: 12px; border-radius: 4px; }
  </style>
</head>
<body>
  <h1>BrainSweep Monthly Engagement Report</h1>
  <p class="meta">${esc(pub.name)} (${esc(pub.plan.toUpperCase())}) · ${esc(month)}</p>
  <div class="grid">
    <div class="card">Embed Loads<b>${summary.totals.embedLoads}</b></div>
    <div class="card">Rounds Started<b>${summary.totals.roundsStarted}</b></div>
    <div class="card">Rounds Completed<b>${summary.totals.roundsCompleted}</b></div>
    <div class="card">Completion Rate<b>${summary.totals.completionRate}%</b></div>
    <div class="card">CTA Clicks<b>${summary.totals.ctaClicks}</b></div>
    <div class="card">Rewards Claimed<b>${summary.totals.rewardsClaimed}</b></div>
  </div>
  <div class="insight">
    <p><strong>Best day:</strong> ${bestDay ? `${esc(bestDay.day)} (${bestDay.roundsStarted} rounds started)` : 'No plays recorded this month.'}</p>
    <p><strong>Consented daily active players:</strong> ${summary.totals.returningPlayers}</p>
  </div>
</body>
</html>`;

  const filePath = path.join(outDir, `${pub.pub_key}.html`);
  fs.writeFileSync(filePath, html, 'utf8');
}

console.log(`Generated ${publishers.length} report(s) in ${outDir}`);
