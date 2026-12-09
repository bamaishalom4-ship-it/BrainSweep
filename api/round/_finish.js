import { getSql } from '../_db.js';
import { getPlanEntitlement } from '../_licensing.js';
import {
  SCORE_VALIDATION_CONFIG,
  verifyBoundRoundToken,
  getExpectedTargetsForRound,
  replayRoundEventLog,
  validateRoundFinish,
  hashIdentifier,
  getLagosDateKeyServer,
} from '../_rounds.js';
import { matchesRewardRule, signRewardToken } from '../_rewards.js';

async function evaluatePublisherReward(sql, round, serverPoints, streakDays) {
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
      score: serverPoints,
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

async function persistRoundFinish(sql, roundId, fields) {
  try {
    const updated = await sql`
      update rounds
      set finished_at = now(),
          score = ${fields.found},
          points = ${fields.points},
          found_count = ${fields.found},
          max_streak = ${fields.maxStreak},
          mistakes = ${fields.mistakes},
          time_ms = ${fields.timeMs},
          status = ${fields.status},
          trust = ${fields.trust}
      where round_id = ${roundId} and status = 'started'
      returning round_id
    `;
    return Array.isArray(updated) ? updated.length > 0 : true;
  } catch (err) {
    // Graceful fallback if db/migrations/2026-12-09_round_trust.sql has not been applied yet
    if (err && err.code === '42703') {
      try {
        const updated = await sql`
          update rounds
          set finished_at = now(),
              score = ${fields.found},
              points = ${fields.points},
              found_count = ${fields.found},
              max_streak = ${fields.maxStreak},
              mistakes = ${fields.mistakes},
              time_ms = ${fields.timeMs},
              status = ${fields.status}
          where round_id = ${roundId} and status = 'started'
          returning round_id
        `;
        return Array.isArray(updated) ? updated.length > 0 : true;
      } catch (innerErr) {
        if (innerErr && innerErr.code === '42703') {
          const updated = await sql`
            update rounds
            set finished_at = now(),
                score = ${fields.found},
                time_ms = ${fields.timeMs},
                status = ${fields.status}
            where round_id = ${roundId} and status = 'started'
            returning round_id
          `;
          return Array.isArray(updated) ? updated.length > 0 : true;
        }
        throw innerErr;
      }
    }
    throw err;
  }
}

export function createFinishHandler({ getSqlImpl = getSql, nowFn = () => Date.now() } = {}) {
  return async function handler(req, res) {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'method_not_allowed' });
      return;
    }

    const secret = process.env.ROUND_SIGNING_SECRET;
    if (!secret) {
      res.status(500).json({ error: 'server_misconfigured' });
      return;
    }

    let body = {};
    try {
      body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    } catch {
      res.status(400).json({ error: 'invalid_json' });
      return;
    }

    const roundId = typeof body.roundId === 'string' ? body.roundId.trim() : '';
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const username = typeof body.username === 'string' ? body.username : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const marketingOptIn = Boolean(body.marketingOptIn);

    if (!roundId || !token) {
      res.status(400).json({ error: 'invalid_parameters' });
      return;
    }

    try {
      const sql = getSqlImpl();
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
      const targetCount = SCORE_VALIDATION_CONFIG.DIFFICULTY_TARGETS[round.difficulty] || 12;

      const tokenCheck = verifyBoundRoundToken(
        {
          roundId,
          difficulty: round.difficulty,
          targetCount,
          startedAtMs,
        },
        token,
        secret
      );
      if (!tokenCheck.valid) {
        res.status(403).json({ error: 'invalid_token' });
        return;
      }

      // Single-use round: reject replayed finish tokens without mutating DB or re-granting rewards
      if (round.status !== 'started') {
        res.status(409).json({
          error: 'round_already_finished',
          accepted: round.status === 'accepted',
          score: round.score,
          timeMs: round.time_ms,
        });
        return;
      }

      const nowMs = nowFn();
      const hasEventLog = Array.isArray(body.events);
      let check;

      if (hasEventLog) {
        const expectedTargets = getExpectedTargetsForRound({
          difficulty: round.difficulty,
          seed: tokenCheck.seed,
          isDaily: Boolean(round.is_daily),
          dailyKey: round.daily_key || '',
        });
        check = replayRoundEventLog({
          difficulty: round.difficulty,
          events: body.events,
          expectedTargets,
          clientPenaltyMs: body.penaltyMs,
          startedAtMs,
          nowMs,
          username,
        });
      } else {
        // Backwards-compatible legacy client path: server computes points with stricter caps, ignoring client-sent points
        const legacyScore = Number(body.score);
        const legacyTimeMs = Math.round(Number(body.timeTakenMs));
        const legacyMaxStreak =
          body.maxStreak !== undefined && body.maxStreak !== null
            ? Number(body.maxStreak)
            : undefined;
        const legacyMistakes =
          body.mistakes !== undefined && body.mistakes !== null ? Number(body.mistakes) : undefined;
        check = validateRoundFinish({
          difficulty: round.difficulty,
          score: legacyScore,
          maxStreak: legacyMaxStreak,
          mistakes: legacyMistakes,
          timeTakenMs: legacyTimeMs,
          startedAtMs,
          nowMs,
          username,
          enforceLegacyCaps: true,
        });
      }

      if (!check.ok) {
        await persistRoundFinish(sql, roundId, {
          found: 0,
          points: 0,
          maxStreak: 0,
          mistakes: 0,
          timeMs: Math.min(SCORE_VALIDATION_CONFIG.ROUND_DURATION_MS, Math.max(0, Math.round(nowMs - startedAtMs))),
          status: 'rejected',
          trust: hasEventLog ? 'verified_replay' : 'legacy_client',
        });
        // 422 with short reason code only — never expose exact thresholds
        res.status(422).json({ error: check.reason || 'invalid_round' });
        return;
      }

      const persisted = await persistRoundFinish(sql, roundId, {
        found: check.found,
        points: check.points,
        maxStreak: check.maxStreak,
        mistakes: check.mistakes,
        timeMs: check.timeMs,
        status: 'accepted',
        trust: check.trust,
      });

      if (!persisted) {
        res.status(409).json({ error: 'round_already_finished' });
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
        // Step 10: Rewards evaluate using server-computed points
        reward = await evaluatePublisherReward(sql, round, check.points, streakDays);
      } catch {
        reward = null;
      }

      const responsePayload = {
        status: 'ok',
        accepted: true,
        score: check.found,
        found: check.found,
        points: check.points,
        maxStreak: check.maxStreak,
        mistakes: check.mistakes,
        timeMs: check.timeMs,
        trust: check.trust,
      };
      if (reward) {
        responsePayload.reward = reward;
      }

      res.status(200).json(responsePayload);
    } catch {
      res.status(500).json({ error: 'server_error' });
    }
  };
}

export default createFinishHandler();
