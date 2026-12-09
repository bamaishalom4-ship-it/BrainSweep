import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { computeHeadlineScore as browserScore } from '../../src/score.js';
import {
  SCORE_VALIDATION_CONFIG,
  computeHeadlineScore as apiScore,
  signBoundRoundToken,
  verifyBoundRoundToken,
  getExpectedTargetsForRound,
  replayRoundEventLog,
} from '../../api/_rounds.js';
import { createStartHandler } from '../../api/round/_start.js';
import { createFinishHandler } from '../../api/round/_finish.js';

function mockRes() {
  return {
    statusCode: null,
    body: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
  };
}

function createInMemoryRoundDb() {
  const rounds = new Map();
  const players = new Map();
  const rewardsGranted = [];
  const rewardRules = [];
  const publishers = new Map();

  const sql = async (strings, ...values) => {
    const q = strings.join(' ').replace(/\s+/g, ' ').trim().toLowerCase();

    if (q.startsWith('insert into rate_limits')) {
      return [{ count: 1 }];
    }
    if (q.includes('from publishers where pub_key')) {
      const pub = publishers.get(values[0]);
      return pub ? [pub] : [];
    }
    if (q.includes('from publishers where id')) {
      for (const p of publishers.values()) {
        if (p.id === values[0]) return [p];
      }
      return [];
    }
    if (q.startsWith('insert into rounds')) {
      const [roundId, playerId, publisherId, difficulty, isDaily, dailyKey, startedAt] = values;
      rounds.set(roundId, {
        round_id: roundId,
        player_id: playerId,
        publisher_id: publisherId,
        difficulty,
        is_daily: isDaily,
        daily_key: dailyKey,
        started_at: startedAt,
        finished_at: null,
        score: null,
        points: null,
        found_count: null,
        max_streak: null,
        mistakes: null,
        time_ms: null,
        status: 'started',
        trust: null,
      });
      return [];
    }
    if (q.includes('from rounds where round_id')) {
      const r = rounds.get(values[0]);
      return r ? [{ ...r }] : [];
    }
    if (q.startsWith('update rounds')) {
      const roundId = values[values.length - 1];
      const r = rounds.get(roundId);
      if (!r || r.status !== 'started') return [];
      r.score = values[0];
      r.points = values[1];
      r.found_count = values[2];
      r.max_streak = values[3];
      r.mistakes = values[4];
      r.time_ms = values[5];
      r.status = values[6];
      r.trust = values[7] || null;
      return [{ round_id: roundId }];
    }
    if (q.startsWith('insert into players')) {
      players.set(values[0], { player_id: values[0], username: values[1] });
      return [];
    }
    if (q.includes('from reward_rules')) {
      return rewardRules.filter((rule) => rule.publisher_id === values[0] && rule.active);
    }
    if (q.startsWith('insert into reward_grants')) {
      const grantId = `grant_${rewardsGranted.length + 1}`;
      rewardsGranted.push({ id: grantId, publisher_id: values[0], player_id: values[1], rule_id: values[2] });
      return [{ id: grantId }];
    }
    return [];
  };

  return { sql, rounds, players, publishers, rewardRules, rewardsGranted };
}

describe('Server-authoritative scoring, bound tokens, event-log replay, and legacy client caps', () => {
  const SECRET = 'unit_test_round_signing_secret_value';
  let prevSecret;
  let prevRewardSecret;

  beforeEach(() => {
    prevSecret = process.env.ROUND_SIGNING_SECRET;
    prevRewardSecret = process.env.REWARD_SIGNING_SECRET;
    process.env.ROUND_SIGNING_SECRET = SECRET;
    process.env.REWARD_SIGNING_SECRET = 'unit_test_reward_secret';
  });

  afterEach(() => {
    if (prevSecret === undefined) delete process.env.ROUND_SIGNING_SECRET;
    else process.env.ROUND_SIGNING_SECRET = prevSecret;
    if (prevRewardSecret === undefined) delete process.env.REWARD_SIGNING_SECRET;
    else process.env.REWARD_SIGNING_SECRET = prevRewardSecret;
  });

  it('produces identical headline points in browser src/score.js and server api/_rounds.js', () => {
    const cases = [
      { found: 12, targetCount: 12, timeTakenMs: 18500, maxStreak: 12, mistakes: 0 },
      { found: 16, targetCount: 20, timeTakenMs: 42100, maxStreak: 9, mistakes: 2 },
      { found: 25, targetCount: 25, timeTakenMs: 31200, maxStreak: 25, mistakes: 0 },
      { found: 0, targetCount: 12, timeTakenMs: 60000, maxStreak: 0, mistakes: 4 },
    ];
    for (const c of cases) {
      expect(browserScore(c)).toBe(apiScore(c));
    }
  });

  it('binds difficulty, targetCount, seed, and startedAtMs in v2 round token', () => {
    const token = signBoundRoundToken(
      { roundId: 'r-1', difficulty: 'easy', targetCount: 12, seed: 424242, startedAtMs: 1700000000000 },
      SECRET
    );
    expect(
      verifyBoundRoundToken(
        { roundId: 'r-1', difficulty: 'easy', targetCount: 12, startedAtMs: 1700000000000 },
        token,
        SECRET
      )
    ).toEqual({ valid: true, version: 'v2', seed: 424242 });

    // Changing difficulty or targetCount invalidates the token
    expect(
      verifyBoundRoundToken(
        { roundId: 'r-1', difficulty: 'hard', targetCount: 25, startedAtMs: 1700000000000 },
        token,
        SECRET
      ).valid
    ).toBe(false);
  });

  it('replays a valid event log accurately and ignores client-tampered points', async () => {
    const db = createInMemoryRoundDb();
    let nowMs = 1_700_000_000_000;
    const startHandler = createStartHandler({ getSqlImpl: () => db.sql });
    const finishHandler = createFinishHandler({ getSqlImpl: () => db.sql, nowFn: () => nowMs });

    const startRes = mockRes();
    await startHandler(
      { method: 'POST', body: { playerId: 'p1', difficulty: 'easy', seed: 12345 } },
      startRes
    );
    expect(startRes.statusCode).toBe(200);
    const { roundId, token, seed, startedAtMs } = startRes.body;

    const expectedTargets = getExpectedTargetsForRound({ difficulty: 'easy', seed });
    const events = expectedTargets.map((val, idx) => [val, (idx + 1) * 1500, 1]);
    // Insert 1 decoy hit at 7000ms (easy decoy penalty = 1000ms)
    const decoyNum = Array.from({ length: 20 }, (_, i) => i + 1).find((n) => !expectedTargets.includes(n)) || 20;
    events.splice(4, 0, [decoyNum, 7000, 0]);
    events.sort((a, b) => a[1] - b[1]);

    // Advance server clock by 20s from actual startedAtMs
    nowMs = startedAtMs + 20000;

    const finishRes = mockRes();
    await finishHandler(
      {
        method: 'POST',
        body: {
          roundId,
          token,
          events,
          penaltyMs: 1000,
          points: 999999, // tampered client points — MUST be ignored!
          username: 'Kubo',
        },
      },
      finishRes
    );

    expect(finishRes.statusCode).toBe(200);
    expect(finishRes.body.accepted).toBe(true);
    expect(finishRes.body.trust).toBe('verified_replay');
    expect(finishRes.body.found).toBe(12);
    expect(finishRes.body.mistakes).toBe(1);
    expect(finishRes.body.maxStreak).toBe(8);

    const expectedPoints = browserScore({
      found: 12,
      targetCount: 12,
      timeTakenMs: 21000, // 20000ms server elapsed + 1000ms decoy penalty
      maxStreak: 8,
      mistakes: 1,
    });
    expect(finishRes.body.points).toBe(expectedPoints);
    expect(finishRes.body.points).not.toBe(999999);
    expect(db.rounds.get(roundId).points).toBe(expectedPoints);
  });

  it('rejects out-of-order, too-fast, duplicate, over-time, and mismatched-penalty logs with 422', () => {
    const start = 1_700_000_000_000;

    // Out-of-order (starts at 2 instead of 1)
    expect(
      replayRoundEventLog({
        difficulty: 'easy',
        events: [
          [2, 1000, 1],
          [1, 2000, 1],
        ],
        startedAtMs: start,
        nowMs: start + 3000,
      })
    ).toEqual({ ok: false, reason: 'invalid_order' });

    // Too-fast (< MIN_EXTRACTION_GAP_MS)
    expect(
      replayRoundEventLog({
        difficulty: 'easy',
        events: [
          [1, 1000, 1],
          [2, 1000 + SCORE_VALIDATION_CONFIG.MIN_EXTRACTION_GAP_MS - 30, 1],
        ],
        startedAtMs: start,
        nowMs: start + 2000,
      })
    ).toEqual({ ok: false, reason: 'too_fast' });

    // Duplicate target
    expect(
      replayRoundEventLog({
        difficulty: 'easy',
        events: [
          [1, 1000, 1],
          [1, 2000, 1],
        ],
        startedAtMs: start,
        nowMs: start + 3000,
      })
    ).toEqual({ ok: false, reason: 'duplicate_target' });

    // Over-time timestamp
    expect(
      replayRoundEventLog({
        difficulty: 'easy',
        events: [[1, 65000, 1]],
        startedAtMs: start,
        nowMs: start + 65000,
      })
    ).toEqual({ ok: false, reason: 'over_time' });

    // Mismatched decoy penalty (1 decoy on medium should be 1500ms, not 500ms)
    expect(
      replayRoundEventLog({
        difficulty: 'medium',
        events: [
          [1, 1000, 1],
          [18, 2000, 0],
        ],
        clientPenaltyMs: 500,
        startedAtMs: start,
        nowMs: start + 3000,
      })
    ).toEqual({ ok: false, reason: 'invalid_penalty' });
  });

  it('rejects a replayed round token with 409 without mutating stored points', async () => {
    const db = createInMemoryRoundDb();
    let nowMs = 1_700_000_000_000;
    const startHandler = createStartHandler({ getSqlImpl: () => db.sql });
    const finishHandler = createFinishHandler({ getSqlImpl: () => db.sql, nowFn: () => nowMs });

    const startRes = mockRes();
    await startHandler({ method: 'POST', body: { playerId: 'p1', difficulty: 'easy', seed: 77 } }, startRes);
    const { roundId, token, seed, startedAtMs } = startRes.body;
    const targets = getExpectedTargetsForRound({ difficulty: 'easy', seed });
    const events = targets.slice(0, 3).map((v, i) => [v, (i + 1) * 1000, 1]);

    nowMs = startedAtMs + 4000;
    const first = mockRes();
    await finishHandler({ method: 'POST', body: { roundId, token, events, penaltyMs: 0 } }, first);
    expect(first.statusCode).toBe(200);
    const savedPoints = first.body.points;

    // Replay same token with full 12 targets — must be rejected with 409 and NOT overwrite points
    const replay = mockRes();
    const allEvents = targets.map((v, i) => [v, (i + 1) * 500, 1]);
    await finishHandler({ method: 'POST', body: { roundId, token, events: allEvents, penaltyMs: 0 } }, replay);
    expect(replay.statusCode).toBe(409);
    expect(replay.body.error).toBe('round_already_finished');
    expect(db.rounds.get(roundId).points).toBe(savedPoints);
  });

  it('accepts older cached clients without events under stricter caps + trust=legacy_client and evaluates rewards on server points', async () => {
    const db = createInMemoryRoundDb();
    db.publishers.set('pk_live_1234567890abcdef', {
      id: 'pub-1',
      pub_key: 'pk_live_1234567890abcdef',
      plan: 'pro',
      status: 'active',
    });
    db.rewardRules.push({
      id: 'rule-1',
      publisher_id: 'pub-1',
      kind: 'score_at_least',
      threshold: 1000, // Headline points threshold (not 12!)
      difficulty: 'easy',
      label: '10% Off Coffee',
      payload: { code: 'SWEEP10' },
      show_code_in_game: true,
      once_per_player_per_day: true,
      active: true,
    });

    let nowMs = Date.parse('2026-12-15T12:00:00.000Z');
    const startHandler = createStartHandler({ getSqlImpl: () => db.sql });
    const finishHandler = createFinishHandler({ getSqlImpl: () => db.sql, nowFn: () => nowMs });

    const startRes = mockRes();
    await startHandler(
      {
        method: 'POST',
        body: { playerId: 'p_old', difficulty: 'easy', pub: 'pk_live_1234567890abcdef' },
      },
      startRes
    );
    const { roundId, token, startedAtMs } = startRes.body;

    // Older cached client sends score=12, timeTakenMs=8000, NO events, and inflated points=9999
    nowMs = startedAtMs + 8500;
    const res = mockRes();
    await finishHandler(
      {
        method: 'POST',
        body: { roundId, token, score: 12, timeTakenMs: 8000, points: 9999 },
      },
      res
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.trust).toBe('legacy_client');
    // Uncapped 12/12 in 8.5s would be ~1548 pts; legacy cap clamps it to LEGACY_CLIENT_MAX_POINTS.easy (1100)
    expect(res.body.points).toBe(SCORE_VALIDATION_CONFIG.LEGACY_CLIENT_MAX_POINTS.easy);
    // Reward evaluated on server-computed points (1100 >= 1000)
    expect(res.body.reward).toBeTruthy();
    expect(res.body.reward.label).toBe('10% Off Coffee');

    // Past cutoff date, legacy no-log client is rejected with 422
    const startRes2 = mockRes();
    await startHandler({ method: 'POST', body: { playerId: 'p_old2', difficulty: 'easy' } }, startRes2);
    const finishAfterCutoff = createFinishHandler({
      getSqlImpl: () => db.sql,
      nowFn: () => Date.parse(SCORE_VALIDATION_CONFIG.LEGACY_CLIENT_CUTOFF_ISO) + 60000,
    });
    const resExpired = mockRes();
    await finishAfterCutoff(
      {
        method: 'POST',
        body: {
          roundId: startRes2.body.roundId,
          token: startRes2.body.token,
          score: 10,
          timeTakenMs: 25000,
        },
      },
      resExpired
    );
    expect(resExpired.statusCode).toBe(422);
    expect(resExpired.body.error).toBe('client_update_required');
  });
});
