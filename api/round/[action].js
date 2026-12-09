import startHandler from './_start.js';
import finishHandler from './_finish.js';

export default async function handler(req, res) {
  const action =
    (req.query && typeof req.query.action === 'string' && req.query.action.toLowerCase()) ||
    String(req.url || '').split('?')[0].split('/').pop().toLowerCase();

  if (action === 'start') {
    return startHandler(req, res);
  }
  if (action === 'finish') {
    return finishHandler(req, res);
  }
  res.status(404).json({ error: 'not_found' });
}
