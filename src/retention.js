/**
 * Plan 009 Steps 2-4: Smart install prompt timing (14-day rule) and optional streak freeze
 */
export const INSTALL_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;
export const INSTALL_MIN_ROUNDS = 2;

export function shouldShowInstallPrompt({
  completedRounds = 0,
  isEmbedMode = false,
  lastShownTs = 0,
  nowMs = Date.now(),
  hasDeferredPrompt = false,
}) {
  if (isEmbedMode) return false;
  if (!hasDeferredPrompt) return false;
  if (completedRounds < INSTALL_MIN_ROUNDS) return false;
  if (lastShownTs > 0 && nowMs - lastShownTs < INSTALL_COOLDOWN_MS) return false;
  return true;
}

function parseUtcDayMs(dateKey) {
  const [y, m, d] = String(dateKey || '')
    .split('-')
    .map((n) => parseInt(n, 10));
  if (!y || !m || !d) return NaN;
  return Date.UTC(y, m - 1, d);
}

/**
 * Computes updated daily streak with optional 1-missed-day-per-7-days streak freeze (off by default).
 */
export function computeNextDailyStreak({
  currentStreak = 0,
  lastCompletedDay = '',
  todayKey = '',
  freezeEnabled = false,
  lastFreezeDay = '',
}) {
  if (!todayKey) {
    return { streak: Math.max(1, currentStreak), usedFreeze: false, lastFreezeDay };
  }
  if (lastCompletedDay === todayKey) {
    return { streak: Math.max(1, currentStreak), usedFreeze: false, lastFreezeDay };
  }

  const todayMs = parseUtcDayMs(todayKey);
  const lastMs = parseUtcDayMs(lastCompletedDay);
  if (!Number.isFinite(todayMs) || !Number.isFinite(lastMs)) {
    return { streak: 1, usedFreeze: false, lastFreezeDay };
  }

  const gapDays = Math.round((todayMs - lastMs) / 86400000);
  if (gapDays === 1) {
    return { streak: Math.max(0, currentStreak) + 1, usedFreeze: false, lastFreezeDay };
  }

  // Exactly one missed day (gapDays === 2) can be forgiven once every 7 days when freezeEnabled is true
  if (freezeEnabled && gapDays === 2 && currentStreak > 0) {
    const lastFreezeMs = parseUtcDayMs(lastFreezeDay);
    const daysSinceFreeze = Number.isFinite(lastFreezeMs)
      ? Math.round((todayMs - lastFreezeMs) / 86400000)
      : Infinity;
    if (daysSinceFreeze >= 7) {
      return {
        streak: currentStreak + 1,
        usedFreeze: true,
        lastFreezeDay: todayKey,
      };
    }
  }

  return { streak: 1, usedFreeze: false, lastFreezeDay };
}

export function shouldShowLocalDailyReminder({
  reminderEnabled = false,
  isEmbedMode = false,
  hostRemindersAllowed = false,
  activeStreak = 0,
  playedDailyToday = false,
}) {
  if (!reminderEnabled) return false;
  if (isEmbedMode && !hostRemindersAllowed) return false;
  if (activeStreak < 1) return false;
  if (playedDailyToday) return false;
  return true;
}
