/**
 * Plan 009 & Part D: Smart install prompt timing (14-day rule), streak freeze,
 * daily status countdown, post-round next-action selector, and non-stacking reminder offer.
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

export function shouldShowReminderOffer({
  completedRounds = 0,
  reminderEnabled = false,
  alreadyOffered = false,
  isEmbedMode = false,
  installPromptShownThisSession = false,
  lastInstallPromptTs = 0,
  nowMs = Date.now(),
}) {
  if (isEmbedMode) return false;
  if (reminderEnabled) return false;
  if (alreadyOffered) return false;
  if (installPromptShownThisSession) return false;
  if (completedRounds < INSTALL_MIN_ROUNDS) return false;
  if (lastInstallPromptTs > 0 && nowMs - lastInstallPromptTs < INSTALL_COOLDOWN_MS) {
    return false;
  }
  return true;
}

export function formatTimeUntilNextLagosMidnight(nowMs = Date.now()) {
  // Africa/Lagos is UTC+1 year-round (no DST)
  const lagosOffsetMs = 60 * 60 * 1000;
  const lagosMs = nowMs + lagosOffsetMs;
  const dayMs = 24 * 60 * 60 * 1000;
  const msIntoDay = ((lagosMs % dayMs) + dayMs) % dayMs;
  const remainingMs = Math.max(60000, dayMs - msIntoDay);
  const totalMins = Math.floor(remainingMs / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return `${hours}h ${mins}m`;
}

export function computeNextBadgeHint({ streak = 0, totalGames = 0 } = {}) {
  const s = Math.max(0, Math.floor(Number(streak) || 0));
  if (s < 3) {
    const left = 3 - s;
    return `${left} ${left === 1 ? 'day' : 'days'} to the next badge`;
  }
  if (s < 7) {
    const left = 7 - s;
    return `${left} ${left === 1 ? 'day' : 'days'} to the next badge`;
  }
  const g = Math.max(0, Math.floor(Number(totalGames) || 0));
  if (g < 10) {
    const left = 10 - g;
    return `${left} ${left === 1 ? 'game' : 'games'} to the next badge`;
  }
  if (g < 50) {
    const left = 50 - g;
    return `${left} games to the next badge`;
  }
  return '';
}

export function buildHomeDailyStatus({
  playedToday = false,
  streak = 0,
  totalGames = 0,
  nowMs = Date.now(),
} = {}) {
  const statusText = playedToday
    ? `Played. Next in ${formatTimeUntilNextLagosMidnight(nowMs)}`
    : "Today's sweep: not played";
  const streakText = `🔥 ${Math.max(0, Math.floor(Number(streak) || 0))}`;
  const badgeHint = computeNextBadgeHint({ streak, totalGames });
  return { statusText, streakText, badgeHint };
}

export function choosePostRoundAction({
  difficulty = 'easy',
  completedAll = false,
  score = 0,
  previousBest = 0,
  playedDailyToday = false,
  isDailyMode = false,
  isOfflineMode = false,
} = {}) {
  if (!isOfflineMode && difficulty === 'easy' && completedAll) {
    return { action: 'try_medium', label: 'Try Medium' };
  }
  if (
    previousBest > 0 &&
    score > 0 &&
    score < previousBest &&
    (previousBest - score) / previousBest < 0.15
  ) {
    return { action: 'beat_best', label: 'Beat your best' };
  }
  if (!isOfflineMode && !isDailyMode && !playedDailyToday) {
    return { action: 'play_daily', label: "Play today's Sweep" };
  }
  return { action: 'play_again', label: 'Play again' };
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
