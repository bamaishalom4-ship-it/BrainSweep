import { describe, it, expect } from 'vitest';
import {
  validateRewardRuleInput,
  matchesRewardRule,
  signRewardToken,
  verifyRewardToken,
  generatePublisherSecretKey,
  hashSecretKey,
} from '../../api/_rewards.js';

describe('Plan 007: Publisher reward rules and signed tokens', () => {
  const secret = 'reward_unit_secret_abc';

  it('validates reward rule kinds, label length, and payload byte limit', () => {
    expect(
      validateRewardRuleInput({
        kind: 'score_at_least',
        threshold: 10,
        difficulty: 'easy',
        label: '10% Off Coupon',
        payload: { type: 'coupon', code: 'BRAIN10' },
      }).ok
    ).toBe(true);

    expect(
      validateRewardRuleInput({
        kind: 'unsupported_kind',
        threshold: 1,
        label: 'Test',
        payload: {},
      }).ok
    ).toBe(false);

    expect(
      validateRewardRuleInput({
        kind: 'score_at_least',
        threshold: 5,
        label: 'Big payload',
        payload: { data: 'x'.repeat(600) },
      }).ok
    ).toBe(false);
  });

  it('evaluates threshold boundaries for all three reward kinds', () => {
    const scoreRule = { kind: 'score_at_least', threshold: 10, difficulty: 'easy' };
    expect(matchesRewardRule(scoreRule, { score: 9, difficulty: 'easy' })).toBe(false);
    expect(matchesRewardRule(scoreRule, { score: 10, difficulty: 'easy' })).toBe(true);
    expect(matchesRewardRule(scoreRule, { score: 12, difficulty: 'hard' })).toBe(false);

    const dailyRule = { kind: 'complete_daily', threshold: 1, difficulty: null };
    expect(matchesRewardRule(dailyRule, { score: 12, difficulty: 'easy', isDaily: false })).toBe(false);
    expect(matchesRewardRule(dailyRule, { score: 12, difficulty: 'easy', isDaily: true })).toBe(true);

    const streakRule = { kind: 'streak_days', threshold: 3, difficulty: null };
    expect(matchesRewardRule(streakRule, { score: 5, streakDays: 2 })).toBe(false);
    expect(matchesRewardRule(streakRule, { score: 5, streakDays: 3 })).toBe(true);
  });

  it('signs and verifies reward tokens and rejects forged or expired tokens', () => {
    const now = Date.now();
    const token = signRewardToken(
      { grantId: 'g-1', publisherId: 'pub-a', ruleId: 'rule-1', exp: now + 60000 },
      secret
    );

    const ok = verifyRewardToken(token, secret, now);
    expect(ok.valid).toBe(true);
    expect(ok.payload.publisherId).toBe('pub-a');

    expect(verifyRewardToken(`${token}tampered`, secret, now).valid).toBe(false);
    expect(verifyRewardToken(token, 'wrong_secret', now).valid).toBe(false);
    expect(verifyRewardToken(token, secret, now + 120000).valid).toBe(false);
  });

  it('generates and hashes secret publisher API keys', () => {
    const sk = generatePublisherSecretKey();
    expect(sk.startsWith('sk_live_')).toBe(true);
    expect(hashSecretKey(sk).length).toBe(64);
  });
});
