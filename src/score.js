/**
 * Part C: Single unified headline score used across Home Best, End Screen,
 * Share Card, local bests, and all leaderboards.
 *
 * Rewards targets found, remaining speed, max combo streak, and clean sweeps
 * (zero decoy hits), while penalizing decoy hits cleanly.
 */

export const SCORE_POINTS_CONFIG = {
  BASE_PER_TARGET: 50,
  SPEED_PTS_PER_SEC: 12,
  STREAK_PTS_PER_CHAIN: 15,
  CLEAN_SWEEP_BONUS: 150,
  DECOY_PENALTY: 25,
  MIN_FLOOR_PER_TARGET: 10,
  DEFAULT_DURATION_MS: 60000,
};

export function computeHeadlineScore({
  found = 0,
  targetCount = 12,
  timeTakenMs = 60000,
  maxStreak = found,
  mistakes = 0,
  totalDurationMs = SCORE_POINTS_CONFIG.DEFAULT_DURATION_MS,
} = {}) {
  const safeFound = Math.max(0, Math.floor(Number(found) || 0));
  if (safeFound <= 0) return 0;

  const safeTargets = Math.max(1, Math.floor(Number(targetCount) || 12));
  const clampedFound = Math.min(safeFound, safeTargets);
  const safeDuration = Math.max(1000, Number(totalDurationMs) || 60000);
  const safeTimeMs = Math.max(0, Math.min(safeDuration, Number(timeTakenMs) || safeDuration));
  const safeStreak = Math.max(0, Math.min(clampedFound, Math.floor(Number(maxStreak) || 0)));
  const safeMistakes = Math.max(0, Math.floor(Number(mistakes) || 0));

  const basePoints = clampedFound * SCORE_POINTS_CONFIG.BASE_PER_TARGET;
  const remainingSec = Math.max(0, (safeDuration - safeTimeMs) / 1000);
  const completionRatio = clampedFound / safeTargets;
  const speedBonus = Math.round(
    remainingSec * SCORE_POINTS_CONFIG.SPEED_PTS_PER_SEC * completionRatio
  );
  const streakBonus = safeStreak * SCORE_POINTS_CONFIG.STREAK_PTS_PER_CHAIN;
  const cleanSweepBonus =
    safeMistakes === 0 && clampedFound === safeTargets ? SCORE_POINTS_CONFIG.CLEAN_SWEEP_BONUS : 0;
  const decoyPenalty = safeMistakes * SCORE_POINTS_CONFIG.DECOY_PENALTY;

  const raw = basePoints + speedBonus + streakBonus + cleanSweepBonus - decoyPenalty;
  const floor = clampedFound * SCORE_POINTS_CONFIG.MIN_FLOOR_PER_TARGET;
  return Math.max(floor, Math.round(raw));
}

export function computeMaxPlausibleHeadlineScore(
  found,
  targetCount,
  timeTakenMs,
  totalDurationMs = SCORE_POINTS_CONFIG.DEFAULT_DURATION_MS
) {
  const safeFound = Math.max(0, Math.floor(Number(found) || 0));
  if (safeFound <= 0) return 0;
  return (
    computeHeadlineScore({
      found: safeFound,
      targetCount,
      timeTakenMs,
      maxStreak: safeFound,
      mistakes: 0,
      totalDurationMs,
    }) + 20
  );
}

export function computeEndScreenComparison({
  score = 0,
  previousBest = 0,
  leaderboardEntries = null,
} = {}) {
  const safeScore = Math.max(0, Math.round(Number(score) || 0));
  const safePrevBest = Math.max(0, Math.round(Number(previousBest) || 0));
  const bestDisplay = Math.max(safeScore, safePrevBest);
  const diff = safeScore - safePrevBest;
  const isNewBest = safeScore > 0 && safeScore > safePrevBest;

  let comparisonText = '';
  let compactComparisonText = '';
  if (safePrevBest <= 0) {
    comparisonText = safeScore > 0 ? `First Best: ${safeScore} pts` : 'Best 0, you scored 0';
    compactComparisonText = safeScore > 0 ? 'First best' : 'Best 0';
  } else if (diff > 0) {
    comparisonText = `Best ${safePrevBest}, you scored ${safeScore} (+${diff} New Best!)`;
    compactComparisonText = `New best +${diff}`;
  } else if (diff === 0) {
    comparisonText = `Best ${safePrevBest}, you scored ${safeScore} (Tied your best!)`;
    compactComparisonText = 'Tied best';
  } else {
    comparisonText = `Best ${safePrevBest}, you scored ${safeScore} (${diff})`;
    compactComparisonText = `Best ${safePrevBest} (${diff})`;
  }

  let placesFromTop10 = null;
  let rankText = '';
  let compactRankText = '';
  if (Array.isArray(leaderboardEntries) && leaderboardEntries.length > 0 && safeScore > 0) {
    const higherCount = leaderboardEntries.filter(
      (entry) => (Number(entry && entry.score) || 0) > safeScore
    ).length;
    const rank = higherCount + 1;
    if (rank > 10) {
      placesFromTop10 = rank - 10;
      rankText = `${placesFromTop10} ${placesFromTop10 === 1 ? 'place' : 'places'} from top 10`;
      compactRankText = `${placesFromTop10} from top 10`;
    } else {
      placesFromTop10 = 0;
      rankText = `In the top 10 (#${rank})!`;
      compactRankText = `Top 10, #${rank}`;
    }
  }

  return {
    bestDisplay,
    diff,
    isNewBest,
    comparisonText,
    compactComparisonText,
    placesFromTop10,
    rankText,
    compactRankText,
  };
}
