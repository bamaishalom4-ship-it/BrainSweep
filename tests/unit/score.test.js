import { describe, it, expect } from 'vitest';
import {
  computeHeadlineScore,
  computeMaxPlausibleHeadlineScore,
  computeEndScreenComparison,
} from '../../src/score.js';
import { validateRoundFinish } from '../../api/_rounds.js';

describe('Part C: Unified headline points score, end-screen comparison, and API plausibility', () => {
  it('rewards speed, combo streak, and clean sweeps, and penalizes decoy hits', () => {
    const fastClean = computeHeadlineScore({
      found: 12,
      targetCount: 12,
      timeTakenMs: 18000,
      maxStreak: 12,
      mistakes: 0,
    });
    const slowClean = computeHeadlineScore({
      found: 12,
      targetCount: 12,
      timeTakenMs: 45000,
      maxStreak: 12,
      mistakes: 0,
    });
    const withMistakes = computeHeadlineScore({
      found: 12,
      targetCount: 12,
      timeTakenMs: 18000,
      maxStreak: 6,
      mistakes: 3,
    });

    expect(fastClean).toBeGreaterThan(slowClean);
    expect(fastClean).toBeGreaterThan(withMistakes);
    expect(computeHeadlineScore({ found: 0, targetCount: 12, timeTakenMs: 60000 })).toBe(0);
  });

  it('validates headline points plausibility in validateRoundFinish', () => {
    const now = Date.now();
    const validPoints = computeHeadlineScore({
      found: 12,
      targetCount: 12,
      timeTakenMs: 22000,
      maxStreak: 12,
      mistakes: 0,
    });

    const ok = validateRoundFinish({
      difficulty: 'easy',
      score: 12,
      points: validPoints,
      maxStreak: 12,
      mistakes: 0,
      timeTakenMs: 22000,
      startedAtMs: now - 23000,
      nowMs: now,
    });
    expect(ok.ok).toBe(true);
    expect(ok.points).toBe(validPoints);

    // Tampered points way above theoretical max must be rejected
    const maxPlausible = computeMaxPlausibleHeadlineScore(12, 12, 22000);
    const tampered = validateRoundFinish({
      difficulty: 'easy',
      score: 12,
      points: maxPlausible + 500,
      maxStreak: 12,
      mistakes: 0,
      timeTakenMs: 22000,
      startedAtMs: now - 23000,
      nowMs: now,
    });
    expect(tampered.ok).toBe(false);
  });

  it('builds end-screen Best comparison and places-from-top-10 line', () => {
    const entries = Array.from({ length: 15 }, (_, idx) => ({
      username: `P${idx + 1}`,
      score: 1500 - idx * 40,
      timeMs: 25000,
    }));

    const cmp = computeEndScreenComparison({
      score: 990,
      previousBest: 1050,
      leaderboardEntries: entries,
    });
    expect(cmp.comparisonText).toBe('Best 1050, you scored 990 (-60)');
    expect(cmp.compactComparisonText).toBe('Best 1050 (-60)');
    expect(cmp.placesFromTop10).toBe(4);
    expect(cmp.rankText).toBe('4 places from top 10');
    expect(cmp.compactRankText).toBe('4 from top 10');

    // Offline / no leaderboard entries hides rank line
    const offlineCmp = computeEndScreenComparison({
      score: 1120,
      previousBest: 995,
      leaderboardEntries: null,
    });
    expect(offlineCmp.comparisonText).toBe('Best 995, you scored 1120 (+125 New Best!)');
    expect(offlineCmp.compactComparisonText).toBe('New best +125');
    expect(offlineCmp.rankText).toBe('');
    expect(offlineCmp.compactRankText).toBe('');

    // Top 10 compact rank format
    const topCmp = computeEndScreenComparison({
      score: 1600,
      previousBest: 1200,
      leaderboardEntries: entries,
    });
    expect(topCmp.compactComparisonText).toBe('New best +400');
    expect(topCmp.compactRankText).toBe('Top 10, #1');
  });
});
