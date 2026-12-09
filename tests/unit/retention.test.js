import { describe, it, expect } from 'vitest';
import {
  INSTALL_COOLDOWN_MS,
  shouldShowInstallPrompt,
  shouldShowReminderOffer,
  computeNextDailyStreak,
  shouldShowLocalDailyReminder,
  formatTimeUntilNextLagosMidnight,
  buildHomeDailyStatus,
  choosePostRoundAction,
} from '../../src/retention.js';

describe('Plan 009 & Part D: Retention loops, daily status, post-round actions & non-stacking offers', () => {
  it('install prompt respects 2-round minimum, embed suppression, and 14-day cooldown', () => {
    const now = 1_700_000_000_000;
    expect(
      shouldShowInstallPrompt({ completedRounds: 1, hasDeferredPrompt: true, nowMs: now })
    ).toBe(false);
    expect(
      shouldShowInstallPrompt({ completedRounds: 2, hasDeferredPrompt: true, nowMs: now })
    ).toBe(true);
    expect(
      shouldShowInstallPrompt({
        completedRounds: 3,
        isEmbedMode: true,
        hasDeferredPrompt: true,
        nowMs: now,
      })
    ).toBe(false);
    expect(
      shouldShowInstallPrompt({
        completedRounds: 5,
        hasDeferredPrompt: true,
        lastShownTs: now - (INSTALL_COOLDOWN_MS - 1000),
        nowMs: now,
      })
    ).toBe(false);
    expect(
      shouldShowInstallPrompt({
        completedRounds: 5,
        hasDeferredPrompt: true,
        lastShownTs: now - (INSTALL_COOLDOWN_MS + 1000),
        nowMs: now,
      })
    ).toBe(true);
  });

  it('streak freeze is off by default and forgives 1 missed day per 7 days only when enabled', () => {
    const noFreeze = computeNextDailyStreak({
      currentStreak: 4,
      lastCompletedDay: '2026-12-07',
      todayKey: '2026-12-09',
      freezeEnabled: false,
    });
    expect(noFreeze.streak).toBe(1);
    expect(noFreeze.usedFreeze).toBe(false);

    const withFreeze = computeNextDailyStreak({
      currentStreak: 4,
      lastCompletedDay: '2026-12-07',
      todayKey: '2026-12-09',
      freezeEnabled: true,
    });
    expect(withFreeze.streak).toBe(5);
    expect(withFreeze.usedFreeze).toBe(true);
  });

  it('local daily reminder only shows when enabled, streak >= 1, and daily not yet played', () => {
    expect(
      shouldShowLocalDailyReminder({ reminderEnabled: false, activeStreak: 3, playedDailyToday: false })
    ).toBe(false);
    expect(
      shouldShowLocalDailyReminder({ reminderEnabled: true, activeStreak: 3, playedDailyToday: false })
    ).toBe(true);
    expect(
      shouldShowLocalDailyReminder({ reminderEnabled: true, activeStreak: 3, playedDailyToday: true })
    ).toBe(false);
  });

  it('builds Home daily status text with countdown to next Africa/Lagos midnight and badge hint', () => {
    // 2026-12-09 18:30 Africa/Lagos = 17:30 UTC -> 5h 30m until Lagos midnight
    const nowMs = Date.UTC(2026, 11, 9, 17, 30, 0);
    expect(formatTimeUntilNextLagosMidnight(nowMs)).toBe('5h 30m');

    const unplayed = buildHomeDailyStatus({ playedToday: false, streak: 0, totalGames: 0, nowMs });
    expect(unplayed.statusText).toBe("Today's sweep: not played");
    expect(unplayed.streakText).toBe('🔥 0');
    expect(unplayed.badgeHint).toBe('3 days to the next badge');

    const played = buildHomeDailyStatus({ playedToday: true, streak: 2, totalGames: 4, nowMs });
    expect(played.statusText).toBe('Played. Next in 5h 30m');
    expect(played.streakText).toBe('🔥 2');
    expect(played.badgeHint).toBe('1 day to the next badge');
  });

  it('chooses the right primary post-round action by priority rules', () => {
    expect(
      choosePostRoundAction({
        difficulty: 'easy',
        completedAll: true,
        score: 1200,
        previousBest: 1300,
        playedDailyToday: false,
      })
    ).toEqual({ action: 'try_medium', label: 'Try Medium' });

    expect(
      choosePostRoundAction({
        difficulty: 'medium',
        completedAll: false,
        score: 900,
        previousBest: 1000,
        playedDailyToday: false,
      })
    ).toEqual({ action: 'beat_best', label: 'Beat your best' });

    expect(
      choosePostRoundAction({
        difficulty: 'medium',
        completedAll: false,
        score: 600,
        previousBest: 1000,
        playedDailyToday: false,
      })
    ).toEqual({ action: 'play_daily', label: "Play today's Sweep" });

    expect(
      choosePostRoundAction({
        difficulty: 'hard',
        completedAll: true,
        score: 2100,
        previousBest: 1800,
        playedDailyToday: true,
      })
    ).toEqual({ action: 'play_again', label: 'Play again' });
  });

  it('offers daily reminder after 2nd completed round only once and never stacks with install prompt', () => {
    const now = 1_700_000_000_000;
    expect(shouldShowReminderOffer({ completedRounds: 1, nowMs: now })).toBe(false);
    expect(
      shouldShowReminderOffer({
        completedRounds: 2,
        installPromptShownThisSession: true,
        nowMs: now,
      })
    ).toBe(false);
    expect(
      shouldShowReminderOffer({
        completedRounds: 2,
        reminderEnabled: false,
        alreadyOffered: false,
        nowMs: now,
      })
    ).toBe(true);
    expect(
      shouldShowReminderOffer({
        completedRounds: 2,
        alreadyOffered: true,
        nowMs: now,
      })
    ).toBe(false);
  });
});
