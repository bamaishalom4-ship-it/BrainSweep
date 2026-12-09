import { describe, it, expect } from 'vitest';
import {
  isAllowedEventType,
  hashDashboardToken,
  generateDashboardToken,
  hashDailyPlayer,
  buildDashboardSummary,
} from '../../api/_analytics.js';

describe('Plan 006: Analytics rollups, token hashing, and daily rotating player hashes', () => {
  it('enforces event type allow-list', () => {
    expect(isAllowedEventType('game_start')).toBe(true);
    expect(isAllowedEventType('reward_claimed')).toBe(true);
    expect(isAllowedEventType('resize')).toBe(true);
    expect(isAllowedEventType('custom_unlisted')).toBe(false);
  });

  it('hashes dashboard tokens deterministically with SHA-256', () => {
    const raw = generateDashboardToken();
    expect(raw.startsWith('bst_')).toBe(true);
    const h1 = hashDashboardToken(raw);
    const h2 = hashDashboardToken(raw);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(raw);
    expect(h1.length).toBe(64);
  });

  it('rotates player hashes daily so players are not tracked across days', () => {
    const day1 = hashDailyPlayer('player-123', '2026-12-08', 'salt');
    const day2 = hashDailyPlayer('player-123', '2026-12-09', 'salt');
    expect(day1).not.toBe(day2);
  });

  it('computes daily summary totals and completion rate', () => {
    const summary = buildDashboardSummary(
      [
        { day: '2026-12-08', type: 'embed_load', count: 100 },
        { day: '2026-12-08', type: 'game_start', count: 50 },
        { day: '2026-12-08', type: 'game_end', count: 40 },
        { day: '2026-12-08', type: 'embed_cta_click', count: 10 },
      ],
      [{ difficulty: 'easy', avg_score: 10.5 }],
      [{ day: '2026-12-08', unique_count: 35 }]
    );

    expect(summary.totals.embedLoads).toBe(100);
    expect(summary.totals.roundsStarted).toBe(50);
    expect(summary.totals.roundsCompleted).toBe(40);
    expect(summary.totals.completionRate).toBe(80);
    expect(summary.totals.ctaClicks).toBe(10);
    expect(summary.totals.returningPlayers).toBe(35);
    expect(summary.avgScoreByDifficulty.easy).toBe(10.5);
  });
});
