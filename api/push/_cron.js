import webpush from 'web-push';
import { getSql } from '../_db.js';
import { getLagosDateKeyServer } from '../_rounds.js';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }

  const cronSecret = process.env.CRON_SECRET;
  const authHeader =
    (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }

  const pubKey = process.env.VAPID_PUBLIC_KEY;
  const privKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || 'mailto:madebykubo@gmail.com';
  if (!pubKey || !privKey) {
    res.status(500).json({ error: 'vapid_not_configured' });
    return;
  }

  webpush.setVapidDetails(subject, pubKey, privKey);

  try {
    const sql = getSql();
    const todayKey = getLagosDateKeyServer();
    const lagosHour = parseInt(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Lagos',
        hour: '2-digit',
        hour12: false,
      }).format(new Date()),
      10
    );

    // Send at most 1 push per day only to subscribers at their chosen hour who have not played today's Daily
    const due = await sql`
      select ps.player_id, ps.endpoint, ps.p256dh, ps.auth
      from push_subscriptions ps
      where ps.preferred_hour <= ${lagosHour}
        and (ps.last_sent_day is null or ps.last_sent_day < ${todayKey}::date)
        and not exists (
          select 1 from rounds r
          where r.player_id = ps.player_id
            and r.is_daily = true
            and r.daily_key = ${todayKey}
            and r.status = 'accepted'
        )
      limit 200
    `;

    let sent = 0;
    let removed = 0;
    const payload = JSON.stringify({
      title: 'BrainSweep Daily Sweep',
      body: 'Today’s 60-second Daily Sweep is ready. Turn off reminders anytime in Settings.',
      url: '/?daily=1',
    });

    for (const sub of due) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload
        );
        await sql`
          update push_subscriptions set last_sent_day = ${todayKey}::date where player_id = ${sub.player_id}
        `;
        sent++;
      } catch (err) {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) {
          await sql`delete from push_subscriptions where player_id = ${sub.player_id}`;
          removed++;
        }
      }
    }

    res.status(200).json({ status: 'ok', sent, removed });
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
}
