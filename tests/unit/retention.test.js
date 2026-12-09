import { describe, it, expect } from 'vitest';
import {
  INSTALL_COOLDOWN_MS,
  shouldShowInstallPrompt,
  computeNextDailyStreak,
  shouldShowLocalDailyReminder,
} from '../../src/retention.js';

describe('Plan 009: Smart install prompt 14-day rule and streak freeze', () => {
  it('enforces >= 2 rounds, non-embed mode, and 14-day cooldown for install prompt', () => {
    const now = 1700000000000;
    expect(
      shouldShowInstallPrompt({ completedRounds: 1, isEmbedMode: false, lastShownTs: 0, nowMs: now, hasDeferredPrompt: true })
    ).toBe(false);
    expect(
      shouldShowInstallPrompt({ completedRounds: 2, isEmbedMode: true, lastShownTs: 0, nowMs: now, hasDeferredPrompt: true })
    ).toBe(false);
    expect(
      shouldShowInstallPrompt({ completedRounds: 2, isEmbedMode: false, lastShownTs: now - 1000, nowMs: now, hasDeferredPrompt: true })
    ).toBe(false);
    expect(
      shouldShowInstallPrompt({
        completedRounds: 2,
        isEmbedMode: false,
        lastShownTs: now - INSTALL_COOLDOWN_MS - 1,
        nowMs: now,
        hasDeferredPrompt: true,
      })
    ).toBe(true);
  });

  it('forgives 1 missed day per 7 days only when streak freeze is enabled', () => {
    // Freeze OFF (default): missing 1 day resets streak to 1
    expect(
      computeNextDailyStreak({
        currentStreak: 5,
        lastCompletedDay: '2026-12-07',
        todayKey: '2026-12-09',
        freezeEnabled: false,
      }).streak
    ).toBe(1);

    // Freeze ON: missing 1 day forgives and increments streak
    const frozen = computeNextDailyStreak({
      currentStreak: 5,
      lastCompletedDay: '2026-12-07',
      todayKey: '2026-12-09',
      freezeEnabled: true,
      lastFreezeDay: '',
    });
    expect(frozen.streak).toBe(6);
    expect(frozen.usedFreeze).toBe(true);
    expect(frozen.lastFreezeDay).toBe('2026-12-09');

    // Second missed day within 7 days is NOT forgiven
    expect(
      computeNextDailyStreak({
        currentStreak: 6,
        lastCompletedDay: '2026-12-10',
        todayKey: '2026-12-12',
        freezeEnabled: true,
        lastFreezeDay: '2026-12-09',
      }).streak
    ).toBe(1);
  });

  it('keeps local daily reminders disabled in embed mode unless explicitly enabled by host', () => {
    expect(
      shouldShowLocalDailyReminder({
        reminderEnabled: true,
        isEmbedMode: true,
        hostRemindersAllowed: false,
        activeStreak: 4,
        playedDailyToday: false,
      })
    ).toBe(false);

    expect(
      shouldShowLocalDailyReminder({
        reminderEnabled: true,
        isEmbedMode: false,
        hostRemindersAllowed: false,
        activeStreak: 4,
        playedDailyToday: false,
      })
    ).toBe(true);
  });
});
