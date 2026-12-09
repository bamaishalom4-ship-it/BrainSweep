import crypto from 'node:crypto';

export const ALLOWED_EVENT_TYPES = new Set([
  'embed_load',
  'first_play',
  'game_start',
  'game_end',
  'daily_sweep_complete',
  'leaderboard_register',
  'share_click',
  'embed_cta_click',
  'return_visit',
  'reward_claimed',
  'resize',
]);

export function isAllowedEventType(type) {
  return typeof type === 'string' && ALLOWED_EVENT_TYPES.has(type);
}

export function normalizeEventDifficulty(diff) {
  const d = String(diff || 'all').trim().toLowerCase();
  return ['easy', 'medium', 'hard'].includes(d) ? d : 'all';
}

export function hashDashboardToken(rawToken) {
  if (typeof rawToken !== 'string' || !rawToken.trim()) return '';
  return crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
}

export function generateDashboardToken() {
  return `bst_${crypto.randomBytes(24).toString('base64url')}`;
}

export function hashDailyPlayer(playerId, day, salt) {
  return crypto
    .createHash('sha256')
    .update(`player:${day}:${salt || 'bs'}:${String(playerId || '')}`)
    .digest('hex');
}

export function computeRateBucketHash(forwardedHeader, day, salt) {
  const first = Array.isArray(forwardedHeader)
    ? forwardedHeader[0]
    : typeof forwardedHeader === 'string'
      ? forwardedHeader.split(',')[0].trim()
      : 'anon';
  return crypto
    .createHash('sha256')
    .update(`rl:${day}:${salt || 'bs'}:${first}`)
    .digest('hex')
    .slice(0, 32);
}

export function buildDashboardSummary(eventRows, roundRows, uniqueRows) {
  const byDay = new Map();

  const ensureDay = (dayStr) => {
    const key = String(dayStr).slice(0, 10);
    if (!byDay.has(key)) {
      byDay.set(key, {
        day: key,
        embedLoads: 0,
        roundsStarted: 0,
        roundsCompleted: 0,
        rewardsClaimed: 0,
        ctaClicks: 0,
        uniquePlayers: 0,
      });
    }
    return byDay.get(key);
  };

  for (const r of eventRows || []) {
    const d = ensureDay(r.day);
    const n = Number(r.count) || 0;
    if (r.type === 'embed_load') d.embedLoads += n;
    else if (r.type === 'game_start') d.roundsStarted += n;
    else if (r.type === 'game_end') d.roundsCompleted += n;
    else if (r.type === 'reward_claimed') d.rewardsClaimed += n;
    else if (r.type === 'embed_cta_click') d.ctaClicks += n;
  }

  for (const u of uniqueRows || []) {
    const d = ensureDay(u.day);
    d.uniquePlayers = Number(u.unique_count) || 0;
  }

  const daily = Array.from(byDay.values()).sort((a, b) => a.day.localeCompare(b.day));
  const totals = daily.reduce(
    (acc, d) => {
      acc.embedLoads += d.embedLoads;
      acc.roundsStarted += d.roundsStarted;
      acc.roundsCompleted += d.roundsCompleted;
      acc.rewardsClaimed += d.rewardsClaimed;
      acc.ctaClicks += d.ctaClicks;
      acc.returningPlayers += d.uniquePlayers;
      return acc;
    },
    {
      embedLoads: 0,
      roundsStarted: 0,
      roundsCompleted: 0,
      rewardsClaimed: 0,
      ctaClicks: 0,
      returningPlayers: 0,
    }
  );

  const completionRate =
    totals.roundsStarted > 0
      ? Number(((totals.roundsCompleted / totals.roundsStarted) * 100).toFixed(1))
      : 0;

  const avgScoreByDifficulty = { easy: 0, medium: 0, hard: 0 };
  for (const row of roundRows || []) {
    if (row && row.difficulty in avgScoreByDifficulty) {
      avgScoreByDifficulty[row.difficulty] = Number(Number(row.avg_score || 0).toFixed(2));
    }
  }

  return {
    totals: { ...totals, completionRate },
    avgScoreByDifficulty,
    daily,
  };
}
