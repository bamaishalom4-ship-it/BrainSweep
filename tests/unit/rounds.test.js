import { describe, it, expect } from 'vitest';
import {
  SCORE_VALIDATION_CONFIG,
  signRoundToken,
  verifyRoundToken,
  validateUsername,
  validateRoundFinish,
} from '../../api/_rounds.js';

describe('Plan 005: Validated score backend rules', () => {
  const secret = 'unit_test_round_secret_999';

  it('signs and verifies round tokens and rejects bad tokens', () => {
    const token = signRoundToken('round-1', 1700000000000, secret);
    expect(verifyRoundToken('round-1', 1700000000000, token, secret)).toBe(true);
    expect(verifyRoundToken('round-1', 1700000000001, token, secret)).toBe(false);
    expect(verifyRoundToken('round-2', 1700000000000, token, secret)).toBe(false);
    expect(verifyRoundToken('round-1', 1700000000000, 'forged_token', secret)).toBe(false);
  });

  it('accepts valid Easy score and realistic timing', () => {
    const startedAtMs = 1700000000000;
    const result = validateRoundFinish({
      difficulty: 'easy',
      score: 12,
      timeTakenMs: 18500,
      startedAtMs,
      nowMs: startedAtMs + 19000,
      username: 'LagosPlayer_1',
    });
    expect(result.ok).toBe(true);
    expect(result.username).toBe('LagosPlayer_1');
  });

  it('rejects score above difficulty target count (13 or 999 on easy)', () => {
    const startedAtMs = 1700000000000;
    expect(
      validateRoundFinish({
        difficulty: 'easy',
        score: 13,
        timeTakenMs: 25000,
        startedAtMs,
        nowMs: startedAtMs + 25500,
        username: 'ValidUser',
      }).ok
    ).toBe(false);

    expect(
      validateRoundFinish({
        difficulty: 'easy',
        score: 999,
        timeTakenMs: 25000,
        startedAtMs,
        nowMs: startedAtMs + 25500,
        username: 'ValidUser',
      }).ok
    ).toBe(false);
  });

  it('rejects impossibly fast times below score * MIN_MS_PER_TARGET', () => {
    const startedAtMs = 1700000000000;
    const tooFast = 12 * SCORE_VALIDATION_CONFIG.MIN_MS_PER_TARGET - 50;
    expect(
      validateRoundFinish({
        difficulty: 'easy',
        score: 12,
        timeTakenMs: tooFast,
        startedAtMs,
        nowMs: startedAtMs + tooFast + 200,
        username: 'ValidUser',
      }).ok
    ).toBe(false);
  });

  it('rejects elapsed time exceeding 60s + grace or shorter than timeTakenMs - slop', () => {
    const startedAtMs = 1700000000000;
    expect(
      validateRoundFinish({
        difficulty: 'easy',
        score: 10,
        timeTakenMs: 30000,
        startedAtMs,
        nowMs: startedAtMs + 75000,
        username: 'ValidUser',
      }).ok
    ).toBe(false);

    expect(
      validateRoundFinish({
        difficulty: 'easy',
        score: 10,
        timeTakenMs: 30000,
        startedAtMs,
        nowMs: startedAtMs + 5000,
        username: 'ValidUser',
      }).ok
    ).toBe(false);
  });

  it('validates usernames against length, character set, and blocklist', () => {
    expect(validateUsername('Player One-2_3', ['badword']).ok).toBe(true);
    expect(validateUsername('a', ['badword']).ok).toBe(false);
    expect(validateUsername('<script>', ['badword']).ok).toBe(false);
    expect(validateUsername('superBadword99', ['badword']).ok).toBe(false);
  });
});
