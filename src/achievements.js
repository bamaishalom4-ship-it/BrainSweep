import { STORAGE_KEYS, readStorageJson, writeStorageJson } from './storage.js';

export const ACHIEVEMENTS_LIST = [
  // Milestones (Games Played)
  {
    id: 'initiate',
    title: 'INITIATE',
    description: 'Complete your first game.',
    icon: '⚡',
    unlocked: false,
    target: 1,
    showProgress: true,
    getCurrent: (ctx) => ctx.totalGames,
  },
  {
    id: 'warming_up',
    title: 'WARMING UP',
    description: 'Play 10 games.',
    icon: '🔥',
    unlocked: false,
    target: 10,
    showProgress: true,
    getCurrent: (ctx) => ctx.totalGames,
  },
  {
    id: 'dedicated',
    title: 'DEDICATED',
    description: 'Play 50 games.',
    icon: '🎖️',
    unlocked: false,
    target: 50,
    showProgress: true,
    getCurrent: (ctx) => ctx.totalGames,
  },
  {
    id: 'brainiac',
    title: 'BRAINIAC',
    description: 'Play 100 games.',
    icon: '🧠',
    unlocked: false,
    target: 100,
    showProgress: true,
    getCurrent: (ctx) => ctx.totalGames,
  },
  {
    id: 'cognitive_athlete',
    title: 'SWEEP LEGEND',
    description: 'Play 500 games.',
    icon: '👑',
    unlocked: false,
    target: 500,
    showProgress: true,
    getCurrent: (ctx) => ctx.totalGames,
  },

  // Extraction & Score
  {
    id: 'first_blood',
    title: 'FIRST BLOOD',
    description: 'Extract your first number.',
    icon: '🎯',
    unlocked: false,
    target: 1,
    showProgress: true,
    getCurrent: (ctx) => ctx.totalExtracted,
  },
  {
    id: 'digit_destroyer',
    title: 'DIGIT DESTROYER',
    description: 'Extract 1,000 numbers in total.',
    icon: '💥',
    unlocked: false,
    target: 1000,
    showProgress: true,
    getCurrent: (ctx) => ctx.totalExtracted,
  },
  {
    id: 'the_cleaner',
    title: 'THE CLEANER',
    description: 'Extract 20 numbers in a single round.',
    icon: '🧹',
    unlocked: false,
    target: 20,
    showProgress: true,
    getCurrent: (ctx) => ctx.maxSingleRoundExtracted,
  },
  {
    id: 'max_capacity',
    title: 'MAX CAPACITY',
    description: 'Extract 25 numbers in a single round (Requires Hard mode).',
    icon: '🚀',
    unlocked: false,
    target: 25,
    showProgress: true,
    getCurrent: (ctx) => ctx.maxHardRoundExtracted,
  },

  // Speed & Precision
  {
    id: 'quick_draw',
    title: 'QUICK DRAW',
    description: 'Finish a game with more than 15 seconds remaining.',
    icon: '⏱️',
    unlocked: false,
    target: 1,
    showProgress: false,
    getCurrent: (ctx) => (ctx.bestTimeRemaining > 15 ? 1 : 0),
  },
  {
    id: 'speed_demon',
    title: 'SPEED DEMON',
    description: 'Finish a game with more than 30 seconds remaining.',
    icon: '☄️',
    unlocked: false,
    target: 1,
    showProgress: false,
    getCurrent: (ctx) => (ctx.bestTimeRemaining > 30 ? 1 : 0),
  },
  {
    id: 'flawless',
    title: 'FLAWLESS',
    description: 'Achieve a Perfect Run (extract all targets) on Easy mode.',
    icon: '💎',
    unlocked: false,
    target: 1,
    showProgress: false,
    getCurrent: (ctx) => (ctx.easyPerfectRuns >= 1 ? 1 : 0),
  },
  {
    id: 'unstoppable',
    title: 'UNSTOPPABLE',
    description: 'Achieve a Perfect Run on Hard mode.',
    icon: '🛡️',
    unlocked: false,
    target: 1,
    showProgress: false,
    getCurrent: (ctx) => (ctx.hardPerfectRuns >= 1 ? 1 : 0),
  },

  // Special Modes
  {
    id: 'memory_master',
    title: 'MEMORY MASTER',
    description: 'Score at least 10 points with "Working Memory Mode" enabled.',
    icon: '👁️',
    unlocked: false,
    target: 10,
    showProgress: true,
    getCurrent: (ctx) => ctx.bestMemoryModeScore,
  },
  {
    id: 'chaos_agent',
    title: 'CHAOS AGENT',
    description: 'Play a game using the "Hybrid Chaos" trajectory pattern.',
    icon: '🔀',
    unlocked: false,
    target: 1,
    showProgress: false,
    getCurrent: (ctx) => (ctx.playedHybridChaos ? 1 : 0),
  },

  // Daily Streaks (Phase 6.4)
  {
    id: 'streak_3',
    title: '3-DAY STREAK',
    description: 'Complete Daily Sweep 3 days in a row.',
    icon: '🔥',
    unlocked: false,
    target: 3,
    showProgress: true,
    getCurrent: (ctx) => ctx.longestDailyStreak,
  },
  {
    id: 'streak_7',
    title: '7-DAY STREAK',
    description: 'Complete Daily Sweep 7 days in a row.',
    icon: '🌟',
    unlocked: false,
    target: 7,
    showProgress: true,
    getCurrent: (ctx) => ctx.longestDailyStreak,
  },
];

const EMPTY_ACHIEVEMENTS = {
  unlockedIds: {},
  maxSingleRoundExtracted: 0,
  maxHardRoundExtracted: 0,
  bestMemoryModeScore: 0,
  playedHybridChaos: false,
};

export function loadAchievementsStorage(storage) {
  const parsed = readStorageJson(STORAGE_KEYS.ACHIEVEMENTS, null, storage);
  if (!parsed || typeof parsed !== 'object') {
    return { ...EMPTY_ACHIEVEMENTS, unlockedIds: {} };
  }
  return {
    unlockedIds: parsed.unlockedIds || {},
    maxSingleRoundExtracted: Number(parsed.maxSingleRoundExtracted) || 0,
    maxHardRoundExtracted: Number(parsed.maxHardRoundExtracted) || 0,
    bestMemoryModeScore: Number(parsed.bestMemoryModeScore) || 0,
    playedHybridChaos: Boolean(parsed.playedHybridChaos),
  };
}

export function saveAchievementsStorage(data, storage) {
  writeStorageJson(STORAGE_KEYS.ACHIEVEMENTS, data, storage);
}
