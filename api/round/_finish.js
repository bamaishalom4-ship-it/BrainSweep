import { getSql } from '../_db.js';
import { getPlanEntitlement } from '../_licensing.js';
import {
  verifyRoundToken,
  validateRoundFinish,
  hashIdentifier,
  getLagosDateKeyServer,
} from '../_rounds.js';
import { matchesRewardRule, signRewardToken } from '../_rewards.js';

async function evaluatePublisherReward(sql, round, storedScore, streakDays) {
  if (!round.publisher_id) return null;

  const pubs = await sql`
    select id, plan, status from publishers where id = ${round.publisher_id} limit 1
  `;
  if (pubs.length === 0 || pubs[0].status !== 'active') return null;

  const ent = getPlanEntitlement(pubs[0].plan);
  if (!ent.features.rewards) return null;

  const rules = await sql`
    select id, kind, threshold, difficulty, label, payload, show_code_in_game, once_per_player_per_day
    from reward_rules
    where publisher_id = ${round.publisher_id} and active = true
    order by created_at asc
  `;

  const matched = rules.find((rule) =>
    matchesRewardRule(rule, {
      score: storedScore,
      difficulty: round.difficulty,
      isDaily: round.is_daily,
      streakDays,
    })
  );
  if (!matched) return null;

  const day = getLagosDateKeyServer();
  const inserted = await sql`
    insert into reward_grants (publisher_id, player_id, rule_id, round_id, day)
    values (${round.publisher_id}, ${round.player_id}, ${matched.id}, ${round.round_id}, ${day})
    on conflict (publisher_id, player_id, rule_id, day) do nothing
    returning id
  `;

  if (inserted.length === 0) return null;

  const rewardSecret =
    process.env.REWARD_SIGNING_SECRET || process.env.ENTITLEMENT_SIGNING_SECRET;
  if (!rewardSecret) return null;

  const grantId = inserted[0].id;
  const token = signRewardToken(
    {
      grantId,
      publisherId: round.publisher_id,
      ruleId: matched.id,
      exp: Date.now() + 24 * 60 * 60 * 1000,
    },
    rewardSecret
  );

  const rewardOut = {
    id: grantId,
    label: matched.label,
    token,
  };
  if (matched.show_code_in_game && matched.payload && matched.payload.code) {
    rewardOut.code = String(matched.payload.code);
  }
  return rewardOut;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }

  const secret = process.env.ROUND_SIGNING_SECRET;
  if (!secret) {
    res.status(500).json({ error: 'server_misconfigured' });
    return;
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  const roundId = typeof body.roundId === 'string' ? body.roundId.trim() : '';
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  const score = Number(body.score);
  const points = body.points !== undefined && body.points !== null ? Number(body.points) : undefined;
  const maxStreak =
    body.maxStreak !== undefined && body.maxStreak !== null ? Number(body.maxStreak) : undefined;
  const mistakes =
    body.mistakes !== undefined && body.mistakes !== null ? Number(body.mistakes) : undefined;
  const timeTakenMs = Math.round(Number(body.timeTakenMs));
  const username = typeof body.username === 'string' ? body.username : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const marketingOptIn = Boolean(body.marketingOptIn);

  if (!roundId || !token) {
    res.status(400).json({ error: 'invalid_parameters' });
    return;
  }

  try {
    const sql = getSql();
    const rows = await sql`
      select round_id, player_id, publisher_id, difficulty, is_daily, daily_key, started_at, finished_at, score, time_ms, status
      from rounds
      where round_id = ${roundId}
      limit 1
    `;

    if (rows.length === 0) {
      res.status(404).json({ error: 'round_not_found' });
      return;
    }

    const round = rows[0];
    const startedAtMs = new Date(round.started_at).getTime();

    if (!verifyRoundToken(roundId, startedAtMs, token, secret)) {
      res.status(403).json({ error: 'invalid_token' });
      return;
    }

    // Idempotent replay: return stored result without mutating
    if (round.status !== 'started') {
      res.status(200).json({
        status: 'ok',
        accepted: round.status === 'accepted',
        score: round.score,
        timeMs: round.time_ms,
      });
      return;
    }

    const check = validateRoundFinish({
      difficulty: round.difficulty,
      score,
      points,
      maxStreak,
      mistakes,
      timeTakenMs,
      startedAtMs,
      nowMs: Date.now(),
      username,
    });

    const finalStatus = check.ok ? 'accepted' : 'rejected';
    const storedScore = Number.isInteger(score) ? Math.max(0, Math.min(9999, score)) : 0;
    const storedPoints = check.ok ? check.points : 0;
    const storedTimeMs = Number.isFinite(timeTakenMs) ? Math.max(0, Math.min(300000, timeTakenMs)) : 60000;

    try {
      await sql`
        update rounds
        set finished_at = now(),
            score = ${storedScore},
            points = ${storedPoints},
            found_count = ${storedScore},
            max_streak = ${check.ok ? check.maxStreak : 0},
            mistakes = ${check.ok ? check.mistakes : 0},
            time_ms = ${storedTimeMs},
            status = ${finalStatus}
        where round_id = ${roundId} and status = 'started'
      `;
    } catch (updateErr) {
      // Backwards-compatible fallback when migration 2026-12-09_headline_score.sql has not been applied yet
      if (updateErr && updateErr.code === '42703') {
        await sql`
          update rounds
          set finished_at = now(),
              score = ${storedScore},
              time_ms = ${storedTimeMs},
              status = ${finalStatus}
          where round_id = ${roundId} and status = 'started'
        `;
      } else {
        throw updateErr;
      }
    }

    if (!check.ok) {
      // Do not leak which validation rule failed
      res.status(200).json({ status: 'ok', accepted: false });
      return;
    }

    if (check.username) {
      const emailHash = email
        ? hashIdentifier(email, process.env.ROUND_SIGNING_SECRET || 'email')
        : null;
      await sql`
        insert into players (player_id, username, email_hash, marketing_opt_in)
        values (${round.player_id}, ${check.username}, ${emailHash}, ${marketingOptIn})
        on conflict (player_id)
        do update set
          username = excluded.username,
          email_hash = coalesce(excluded.email_hash, players.email_hash),
          marketing_opt_in = players.marketing_opt_in or excluded.marketing_opt_in
      `;

      if (marketingOptIn && email) {
        await sql`
          insert into marketing_contacts (player_id, email)
          values (${round.player_id}, ${email})
          on conflict (player_id) do update set email = excluded.email
        `;
      }
    }

    const streakDays = Math.max(0, parseInt(body.streakDays, 10) || 0);
    let reward = null;
    try {
      reward = await evaluatePublisherReward(sql, round, storedScore, streakDays);
    } catch {
      reward = null;
    }

    const responsePayload = {
      status: 'ok',
      accepted: true,
      score: storedScore,
      points: storedPoints,
      timeMs: storedTimeMs,
    };
    if (reward) {
      responsePayload.reward = reward;
    }

    res.status(200).json(responsePayload);
  } catch {
    res.status(500).json({ error: 'server_error' });
  }
}
