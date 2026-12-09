import subscribeHandler from './_subscribe.js';
import cronHandler from './_cron.js';

export default async function handler(req, res) {
  const action =
    (req.query && typeof req.query.action === 'string' && req.query.action.toLowerCase()) ||
    String(req.url || '').split('?')[0].split('/').pop().toLowerCase();

  if (action === 'subscribe') {
    return subscribeHandler(req, res);
  }
  if (action === 'cron') {
    return cronHandler(req, res);
  }
  res.status(404).json({ error: 'not_found' });
}
