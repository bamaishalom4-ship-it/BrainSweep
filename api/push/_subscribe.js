import { getSql } from '../_db.js';

export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'DELETE') {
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

  const playerId = typeof body.playerId === 'string' ? body.playerId.trim().slice(0, 80) : '';
  if (!playerId) {
    res.status(400).json({ error: 'missing_player_id' });
    return;
  }

  try {
    const sql = getSql();

    if (req.method === 'DELETE') {
      await sql`delete from push_subscriptions where player_id = ${playerId}`;
      res.status(200).json({ status: 'ok', unsubscribed: true });
      return;
    }

    const sub = body.subscription || {};
    const endpoint = typeof sub.endpoint === 'string' ? sub.endpoint.trim() : '';
    const p256dh = sub.keys && typeof sub.keys.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
    const auth = sub.keys && typeof sub.keys.auth === 'string' ? sub.keys.auth.trim() : '';
    const preferredHour = Number.isInteger(body.preferredHour)
      ? Math.max(0, Math.min(23, body.preferredHour))
      : 18;

    if (!endpoint.startsWith('https://') || !p256dh || !auth) {
      res.status(400).json({ error: 'invalid_subscription' });
      return;
    }

    await sql`
      insert into push_subscriptions (player_id, endpoint, p256dh, auth, preferred_hour)
      values (${playerId}, ${endpoint}, ${p256dh}, ${auth}, ${preferredHour})
      on conflict (player_id)
      do update set
        endpoint = excluded.endpoint,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        preferred_hour = excluded.preferred_hour
    `;

    res.status(200).json({ status: 'ok', subscribed: true });
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
}
