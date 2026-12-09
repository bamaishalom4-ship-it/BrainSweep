/**
 * BrainSweep — 60-Second Number Rush
 * Fast-paced moving-number puzzle & B2B engagement widget
 * Includes 100% Offline PWA Support, Daily Sweep, Streaks & Survival Sweep Mode
 */

import {
  getLagosDateString,
  getPreviousLagosDateString,
  getDailyPuzzleNumber as getDailyPuzzleNumberBase,
  hashStringToSeed,
  mulberry32,
  createRoundId,
  generateTargetAndDistractorLists,
} from './rng.js';
import { SoundEngine } from './sound.js';
import { STORAGE_KEYS, getOrCreatePlayerId } from './storage.js';
import {
  ACHIEVEMENTS_LIST,
  loadAchievementsStorage,
  saveAchievementsStorage,
} from './achievements.js';
import {
  fetchWithTimeout,
  upsertLocalLeaderboardMirror,
  getLocalTop50ForBoard as getLocalTop50ForBoardBase,
} from './leaderboard.js';
import {
  applyEmbedUrlParams as applyEmbedUrlParamsModule,
  initEmbedAutoResize as initEmbedAutoResizeModule,
  initEmbedHostCommands as initEmbedHostCommandsModule,
} from './embed.js';
import { renderShareCardBlob } from './shareCard.js';
import {
  shouldShowInstallPrompt,
  shouldShowReminderOffer,
  shouldShowLocalDailyReminder,
  buildHomeDailyStatus,
  choosePostRoundAction,
} from './retention.js';
import { placeTilesNonOverlapping, applyGentleSeparation } from './layout.js';
import { computeHeadlineScore, computeEndScreenComparison } from './score.js';

(() => {
  // --- Central Config (Phase 0) ---
  function getAppConfig() {
    return window.BRAINSWEEP_CONFIG || {};
  }

  const DEFAULT_LEADERBOARD_API_URL =
    'https://script.google.com/macros/s/AKfycbziXn-4cNUEga8XpnoPAF22gOtCH9cIFaj2HojI1A4Aap_yNzCWkss37ne3U3kEic-A/exec';
  const USER_STORAGE_KEY = STORAGE_KEYS.USER;
  const DAILY_HISTORY_KEY = STORAGE_KEYS.DAILY_HISTORY;
  const STREAK_STORAGE_KEY = STORAGE_KEYS.STREAK;
  const TUTORIAL_SEEN_KEY = STORAGE_KEYS.TUTORIAL_SEEN;
  const FIRST_PLAY_KEY = STORAGE_KEYS.FIRST_PLAY;

  function getDailyPuzzleNumber(dateKey = getLagosDateString()) {
    return getDailyPuzzleNumberBase(dateKey, getAppConfig().dailyLaunchDate || '2026-11-22');
  }

  function getLocalTop50ForBoard(board, difficulty) {
    return getLocalTop50ForBoardBase(board, difficulty, DIFFICULTIES);
  }

  function getLeaderboardApiUrl() {
    const cfg = getAppConfig();
    if (
      cfg.leaderboardApiUrl &&
      String(cfg.leaderboardApiUrl).startsWith('https://script.google.com/')
    ) {
      return String(cfg.leaderboardApiUrl).trim();
    }
    return DEFAULT_LEADERBOARD_API_URL;
  }

  function isApiUrlConfigured() {
    const url = getLeaderboardApiUrl();
    return Boolean(
      url &&
        url.startsWith('https://script.google.com/') &&
        !url.includes('PASTE_YOUR_WEB_APP_URL_HERE')
    );
  }

  function trackEvent(name, props = {}) {
    if (window.BrainSweepAnalytics && typeof window.BrainSweepAnalytics.track === 'function') {
      window.BrainSweepAnalytics.track(name, props);
    }
  }

  function postEmbedEvent(type, payload = {}) {
    if (
      window.BrainSweepAnalytics &&
      typeof window.BrainSweepAnalytics.postEmbedMessage === 'function'
    ) {
      window.BrainSweepAnalytics.postEmbedMessage(type, payload);
    }
  }

  // RNG and date helpers imported from ./rng.js

  // --- 1. Difficulty Progression & Pool Ratios Configuration (Online Mode) ---
  const DIFFICULTIES = {
    easy: {
      id: 'easy',
      label: 'Easy',
      poolSize: 20,
      targetCount: 12,
      distractorCount: 8,
      targetRatio: 0.6, // 60% (~5.0s per target)
      durationSec: 60,
      baseSpeed: 42,
      maxRadius: 23,
      decoyPenaltySec: 1.0,
    },
    medium: {
      id: 'medium',
      label: 'Medium',
      poolSize: 36,
      targetCount: 20,
      distractorCount: 16,
      targetRatio: 20 / 36, // ~55.6% (~3.0s per target)
      durationSec: 60,
      baseSpeed: 58,
      maxRadius: 19,
      decoyPenaltySec: 1.5,
    },
    hard: {
      id: 'hard',
      label: 'Hard',
      poolSize: 50,
      targetCount: 25,
      distractorCount: 25,
      targetRatio: 0.5, // 50% (~2.4s per target)
      durationSec: 60,
      baseSpeed: 98, // High-velocity trajectories for 50-node pool
      maxRadius: 17,
      decoyPenaltySec: 2.0,
    },
  };

  // --- Offline "Survival Sweep" Mode Configuration ---
  const OFFLINE_SURVIVAL_CONFIG = {
    id: 'offline_survival',
    label: 'Survival Sweep (Offline)',
    activePoolSize: 17, // 1 active sequential target + 16 moving decoys on screen at any time
    distractorCount: 16,
    durationSec: 60,
    baseSpeed: 56,
    maxRadius: 20,
    distractorPenaltySec: 2.0,
  };

  // --- Service Worker Registration for 100% Offline PWA ---
  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {
          // Ignore registration errors if opened via file:// protocol
        });
      });
    }
  }
  registerServiceWorker();

  // SoundEngine imported from ./sound.js

  // --- DOM Elements ---
  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');
  const arenaContainer = document.getElementById('arenaContainer');
  const extractionFrame = document.getElementById('extractionFrame');
  const arenaFeedback = document.getElementById('arenaFeedback');
  const ghostLayer = document.getElementById('ghostLayer');
  const targetHudCard = document.getElementById('targetHudCard');

  const offlineStageBanner = document.getElementById('offlineStageBanner');
  const offlineStageBest = document.getElementById('offlineStageBest');
  const offlineMenuPanel = document.getElementById('offlineMenuPanel');
  const onlineDifficultySection = document.getElementById('onlineDifficultySection');
  const bestOfflineEl = document.getElementById('bestOffline');

  const hudNextTarget = document.getElementById('hudNextTarget');
  const hudTotalTarget = document.getElementById('hudTotalTarget');
  const hudTimer = document.getElementById('hudTimer');
  const timerProgressBar = document.getElementById('timerProgressBar');
  const hudExtracted = document.getElementById('hudExtracted');
  const hudStreakBadge = document.getElementById('hudStreakBadge');
  const hudPace = document.getElementById('hudPace');

  const extractedSlots = document.getElementById('extractedSlots');
  const trayStatusText = document.getElementById('trayStatusText');

  const setupModal = document.getElementById('setupModal');
  const resultsModal = document.getElementById('resultsModal');
  const infoModal = document.getElementById('infoModal');
  const difficultyGrid = document.getElementById('difficultyGrid');
  const patternGrid = document.getElementById('patternGrid');
  const chkQuickFlick = document.getElementById('chkQuickFlick');
  const chkMemoryMode = document.getElementById('chkMemoryMode');

  const btnStartGame = document.getElementById('btnStartGame');
  const btnStartDailySweep = document.getElementById('btnStartDailySweep');
  const dailySweepBtnLabel = document.getElementById('dailySweepBtnLabel');
  const dailySweepStatusSub = document.getElementById('dailySweepStatusSub');
  const homeStreakBadge = document.getElementById('homeStreakBadge');
  const resStreakBadge = document.getElementById('resStreakBadge');
  const btnPlayAgain = document.getElementById('btnPlayAgain');
  const btnChangeConfig = document.getElementById('btnChangeConfig');
  const btnShareResult = document.getElementById('btnShareResult');
  const btnEmbedSponsorCta = document.getElementById('btnEmbedSponsorCta');
  const embedSponsorCtaText = document.getElementById('embedSponsorCtaText');
  const embedSponsorBar = document.getElementById('embedSponsorBar');
  const embedBrandLogoImg = document.getElementById('embedBrandLogoImg');
  const embedSponsorTextEl = document.getElementById('embedSponsorTextEl');
  const zeroScoreHelpWrap = document.getElementById('zeroScoreHelpWrap');
  const btnZeroScoreHowToPlay = document.getElementById('btnZeroScoreHowToPlay');
  const resSecondStatLabel = document.getElementById('resSecondStatLabel');
  const tapToPlayOverlay = document.getElementById('tapToPlayOverlay');
  const tapOverlayBadge = document.getElementById('tapOverlayBadge');
  const tapOverlayTitle = document.getElementById('tapOverlayTitle');
  const tapOverlaySub = document.getElementById('tapOverlaySub');
  const btnTapToPlayAction = document.getElementById('btnTapToPlayAction');
  const tutorialOverlay = document.getElementById('tutorialOverlay');
  const tutorialDemoNode = document.getElementById('tutorialDemoNode');
  const btnSkipTutorial = document.getElementById('btnSkipTutorial');
  const btnStartFromTutorial = document.getElementById('btnStartFromTutorial');
  const unlicensedEmbedOverlay = document.getElementById('unlicensedEmbedOverlay');
  const unlicensedSiteLink = document.getElementById('unlicensedSiteLink');

  const btnHint = document.getElementById('btnHint');
  const btnSound = document.getElementById('btnSound');
  const btnMenu = document.getElementById('btnMenu');
  const btnReset = document.getElementById('btnReset');
  const btnInfo = document.getElementById('btnInfo');
  const btnPauseRound = document.getElementById('btnPauseRound');
  const pauseMenuOverlay = document.getElementById('pauseMenuOverlay');
  const pauseTimerReadout = document.getElementById('pauseTimerReadout');
  const btnPauseResume = document.getElementById('btnPauseResume');
  const btnPauseLocate = document.getElementById('btnPauseLocate');
  const btnPauseSound = document.getElementById('btnPauseSound');
  const btnPauseInfo = document.getElementById('btnPauseInfo');
  const btnPauseReset = document.getElementById('btnPauseReset');
  const btnPauseHome = document.getElementById('btnPauseHome');
  const extractionModeInstruction = document.getElementById('extractionModeInstruction');
  const btnSkipPractice = document.getElementById('btnSkipPractice');
  const targetHudLabel = document.getElementById('targetHudLabel');
  const homeDailyStatusRow = document.getElementById('homeDailyStatusRow');
  const homeDailyStatusText = document.getElementById('homeDailyStatusText');
  const homeDailyStatusStreak = document.getElementById('homeDailyStatusStreak');
  const homeDailyBadgeHint = document.getElementById('homeDailyBadgeHint');
  const reminderOfferCard = document.getElementById('reminderOfferCard');
  const btnAcceptReminderOffer = document.getElementById('btnAcceptReminderOffer');
  const btnDismissReminderOffer = document.getElementById('btnDismissReminderOffer');
  const btnCloseInfo = document.getElementById('btnCloseInfo');

  // --- Game State ---
  const sound = new SoundEngine();

  const state = {
    status: 'menu', // 'menu' | 'ready' | 'tutorial' | 'playing' | 'paused' | 'ended'
    isOfflineMode: !navigator.onLine,
    isEmbedMode: false,
    embedLicensed: true,
    publisherDomain: '',
    publisherKey: '',
    entitlement: null,
    serverRound: null,
    isDailyMode: false,
    isDailyPractice: false,
    dailyDateKey: getLagosDateString(),
    roundId: '',
    difficulty: 'easy',
    pattern: 'spiral',
    theme: 'amber',
    skin: 'retro',
    brandColor: '',
    sponsorText: '',
    ctaText: '',
    ctaUrl: '',
    quickFlick: true,
    tapMode: false,
    dailyReminder: false,
    completedRoundsSession: 0,
    isPracticeRound: false,
    pendingAfterPractice: null,
    nextRoundAction: 'play_again',
    installPromptShownThisSession: false,
    memoryMode: false,
    largeNumbers: false,
    reducedMotion: false,
    lastResultSummary: null,

    totalNumbers: 20,
    targetCount: 12,
    distractorCount: 8,

    targetNumbers: [],
    distractorNumbers: [],
    distractorSet: new Set(),

    currentStepIndex: 0, // Number of targets extracted so far
    nextTarget: 1,

    timeRemaining: 60.0,
    totalDuration: 60.0,
    lastFrameTime: 0,
    lastExtractTimestamp: 0,

    streak: 0,
    maxStreak: 0,
    mistakes: 0,
    roundSeed: null,
    roundEventLog: [],
    roundPenaltyMs: 0,
    roundActiveElapsedMs: 0,
    hintsUsed: 0,
    hintPulseTimer: 0,
    memoryPeekTimer: 0,

    splits: [],
    nodes: [],
    particles: [],
    floatingTexts: [],

    // Pointer / Dragging state
    draggingNode: null,
    pointerId: null,
    pointerX: 0,
    pointerY: 0,
    dragStartX: 0,
    dragStartY: 0,
    dragVelX: 0,
    dragVelY: 0,
  };

  // --- Daily Sweep History & Consecutive Daily Streak Persistence ---
  function loadDailyHistory() {
    try {
      const raw = localStorage.getItem(DAILY_HISTORY_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function hasCompletedDailyToday(diff = state.difficulty) {
    const today = getLagosDateString();
    const history = loadDailyHistory();
    return Boolean(history[today] && history[today][diff]);
  }

  function recordDailyCompletion(diff, score, timeTaken, rank) {
    const today = getLagosDateString();
    try {
      const history = loadDailyHistory();
      if (!history[today]) history[today] = {};
      if (!history[today][diff]) {
        history[today][diff] = {
          score,
          timeTaken: Number(timeTaken.toFixed(2)),
          rank,
          completedAt: new Date().toISOString(),
        };
        localStorage.setItem(DAILY_HISTORY_KEY, JSON.stringify(history));
      }
    } catch {
      // ignore storage errors
    }
    return updateDailyStreakOnCompletion(today);
  }

  function loadDailyStreak() {
    try {
      const raw = localStorage.getItem(STREAK_STORAGE_KEY);
      if (!raw) return { current: 0, longest: 0, lastDate: '' };
      const parsed = JSON.parse(raw);
      return {
        current: Math.max(0, parseInt(parsed.current, 10) || 0),
        longest: Math.max(0, parseInt(parsed.longest, 10) || 0),
        lastDate: String(parsed.lastDate || ''),
      };
    } catch {
      return { current: 0, longest: 0, lastDate: '' };
    }
  }

  function getActiveStreakCount() {
    const s = loadDailyStreak();
    if (!s.lastDate) return 0;
    const today = getLagosDateString();
    const yesterday = getPreviousLagosDateString(today);
    if (s.lastDate === today || s.lastDate === yesterday) {
      return s.current;
    }
    return 0;
  }

  function updateDailyStreakOnCompletion(todayKey = getLagosDateString()) {
    const s = loadDailyStreak();
    if (s.lastDate !== todayKey) {
      const yesterday = getPreviousLagosDateString(todayKey);
      if (s.lastDate === yesterday) {
        s.current = (s.current || 0) + 1;
      } else {
        s.current = 1;
      }
      s.longest = Math.max(s.longest || 0, s.current);
      s.lastDate = todayKey;
      try {
        localStorage.setItem(STREAK_STORAGE_KEY, JSON.stringify(s));
      } catch {
        // ignore storage errors
      }
    }
    syncDailyAndStreakUI();
    return s;
  }

  function syncDailyAndStreakUI() {
    const activeStreak = getActiveStreakCount();
    const streakText = `🔥\u00A0${activeStreak}`;
    if (homeStreakBadge) {
      homeStreakBadge.textContent = streakText;
      homeStreakBadge.title = `Daily Sweep Streak: ${activeStreak} day${activeStreak === 1 ? '' : 's'}`;
    }
    if (resStreakBadge) {
      resStreakBadge.textContent = streakText;
    }

    const today = getLagosDateString();
    const puzzleNum = getDailyPuzzleNumber(today);
    const diffLabel = DIFFICULTIES[state.difficulty].label.toUpperCase();
    const history = loadDailyHistory();
    const todayRecord = history[today] && history[today][state.difficulty];

    if (dailySweepBtnLabel) {
      dailySweepBtnLabel.textContent = `⚡ DAILY SWEEP #${puzzleNum} (${diffLabel})`;
    }
    if (dailySweepStatusSub) {
      if (todayRecord) {
        dailySweepStatusSub.textContent = `Completed (${todayRecord.score}/${DIFFICULTIES[state.difficulty].targetCount} · ${todayRecord.rank}) • Tap for Practice`;
      } else {
        dailySweepStatusSub.textContent = 'Seeded Daily Board • 1 Scored Attempt';
      }
    }
    if (btnStartDailySweep) {
      btnStartDailySweep.hidden = state.isOfflineMode;
    }

    if (homeDailyStatusRow) {
      homeDailyStatusRow.hidden = state.isOfflineMode;
      if (!state.isOfflineMode) {
        const playedAnyToday = Boolean(history && history[today] && Object.keys(history[today]).length > 0);
        const totalGames = getCompletedRoundsCount();
        const dailyStatus = buildHomeDailyStatus({
          playedToday: playedAnyToday,
          streak: activeStreak,
          totalGames,
        });
        if (homeDailyStatusText) homeDailyStatusText.textContent = dailyStatus.statusText;
        if (homeDailyStatusStreak) homeDailyStatusStreak.textContent = dailyStatus.streakText;
        if (homeDailyBadgeHint) {
          homeDailyBadgeHint.textContent = dailyStatus.badgeHint;
          homeDailyBadgeHint.hidden = !dailyStatus.badgeHint;
        }
      }
    }
  }

  // --- High Scores in LocalStorage (Online & Offline Survival Sweep) ---
  const STORAGE_KEY = 'brainsweep_best_v2';
  const OFFLINE_STORAGE_KEY = 'brainsweep_offline_best_v1';

  function loadHighScores() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function saveHighScore(diff, extractedCount, targetTotal, timeTaken, headlinePoints = 0) {
    try {
      const scores = loadHighScores();
      const prev = scores[diff] || {
        extracted: 0,
        max: targetTotal,
        time: 60,
        total: 0,
        bestPoints: 0,
      };
      const prevBestPoints = parseInt(prev.bestPoints, 10) || 0;
      const isBetter =
        headlinePoints > 0
          ? headlinePoints > prevBestPoints ||
            (headlinePoints === prevBestPoints && timeTaken < (prev.time || 60))
          : extractedCount > 0 &&
            (extractedCount > (prev.extracted || 0) ||
              (extractedCount === prev.extracted && timeTaken < (prev.time || 60)));

      const cumulativeTotal =
        (parseInt(prev.total, 10) || 0) + (parseInt(extractedCount, 10) || 0);

      scores[diff] = {
        extracted: isBetter ? extractedCount : prev.extracted || 0,
        max: targetTotal,
        time: isBetter ? timeTaken : prev.time || 60,
        total: cumulativeTotal,
        bestPoints: Math.max(prevBestPoints, Math.round(headlinePoints || 0)),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(scores));
      updateHighScoreBadges();
      return {
        cumulativeTotal,
        isBetter,
        previousBestPoints: prevBestPoints,
        bestPoints: scores[diff].bestPoints,
        bestSingle: scores[diff].extracted,
      };
    } catch {
      return {
        cumulativeTotal: extractedCount,
        isBetter: headlinePoints > 0 || extractedCount > 0,
        previousBestPoints: 0,
        bestPoints: Math.round(headlinePoints || 0),
        bestSingle: extractedCount,
      };
    }
  }

  function getOfflineBestScore() {
    try {
      const val = parseInt(localStorage.getItem(OFFLINE_STORAGE_KEY) || '0', 10);
      return Number.isFinite(val) ? val : 0;
    } catch {
      return 0;
    }
  }

  function saveOfflineBestScore(extractedCount) {
    try {
      const prevBest = getOfflineBestScore();
      const newBest = Math.max(prevBest, extractedCount);
      localStorage.setItem(OFFLINE_STORAGE_KEY, String(newBest));
      updateHighScoreBadges();
      return newBest;
    } catch {
      return extractedCount;
    }
  }

  const CAROUSEL_DIFFS = ['easy', 'medium', 'hard'];
  let homeCarouselIdx = 0;

  function renderHomeScoreCarouselStep(animate = false) {
    const homeBestScoreBlock = document.getElementById('homeBestScoreBlock');
    const homeBestScoreValue = document.getElementById('homeBestScoreValue');
    const homeBestScoreSub = document.getElementById('homeBestScoreSub');
    if (!homeBestScoreValue || !homeBestScoreSub) return;

    if (state.isOfflineMode) {
      homeBestScoreValue.textContent = String(getOfflineBestScore());
      homeBestScoreSub.textContent = 'OFFLINE';
      return;
    }

    const diffKey = CAROUSEL_DIFFS[homeCarouselIdx % CAROUSEL_DIFFS.length];
    const scores = loadHighScores();
    const rec = scores[diffKey];
    const diffScore = rec
      ? parseInt(rec.bestPoints, 10) || parseInt(rec.total, 10) || rec.extracted || 0
      : 0;

    homeBestScoreValue.textContent = String(diffScore);
    homeBestScoreSub.textContent = DIFFICULTIES[diffKey].label.toUpperCase();

    if (animate && !state.reducedMotion) {
      if (homeBestScoreBlock) {
        homeBestScoreBlock.classList.remove('score-cycle-anim');
        void homeBestScoreBlock.offsetWidth;
        homeBestScoreBlock.classList.add('score-cycle-anim');
      }
      homeBestScoreSub.classList.remove('score-cycle-anim');
      void homeBestScoreSub.offsetWidth;
      homeBestScoreSub.classList.add('score-cycle-anim');
    }
  }

  setInterval(() => {
    if (!setupModal || !setupModal.classList.contains('active') || state.isOfflineMode) {
      return;
    }
    homeCarouselIdx = (homeCarouselIdx + 1) % CAROUSEL_DIFFS.length;
    renderHomeScoreCarouselStep(true);
  }, 2400);

  function updateHighScoreBadges() {
    const scores = loadHighScores();

    ['easy', 'medium', 'hard'].forEach((diff) => {
      const cfg = DIFFICULTIES[diff];
      const el = document.getElementById(`best${diff.charAt(0).toUpperCase() + diff.slice(1)}`);
      const rec = scores[diff];
      const tot = rec ? parseInt(rec.total, 10) || rec.extracted || 0 : 0;
      if (!el) return;
      if (!rec) {
        el.textContent = `Best: —/${cfg.targetCount} (Total: 0 pts)`;
      } else {
        el.textContent = `Best: ${rec.extracted}/${cfg.targetCount} (Total: ${tot} pts)`;
      }
    });

    const offlineBest = getOfflineBestScore();
    if (bestOfflineEl) {
      bestOfflineEl.textContent = `Best Offline Score: ${offlineBest}`;
    }
    if (offlineStageBest) {
      offlineStageBest.textContent = `Best Offline Score: ${offlineBest}`;
    }

    renderHomeScoreCarouselStep(false);
    syncDailyAndStreakUI();
  }

  // --- Network Status Listener (Online vs Offline "Survival Sweep") ---
  function syncNetworkModeUI() {
    const isOffline = !navigator.onLine;
    state.isOfflineMode = isOffline;
    document.body.classList.toggle('offline-mode', isOffline);

    if (offlineStageBanner) {
      offlineStageBanner.hidden = !isOffline;
    }
    if (offlineMenuPanel) {
      offlineMenuPanel.hidden = !isOffline;
    }
    if (onlineDifficultySection) {
      onlineDifficultySection.hidden = isOffline;
    }

    const startSpan = document.getElementById('homeStartMainText');
    if (startSpan) {
      startSpan.textContent = isOffline
        ? 'START SURVIVAL SWEEP (60s)'
        : 'START 60s CHALLENGE';
    }

    updateHighScoreBadges();
    updateHUD();
  }

  window.addEventListener('offline', () => {
    syncNetworkModeUI();
    if (state.status === 'menu') {
      prepareArenaWithTapOverlay({ mode: 'offline' });
      showArenaToast('OFFLINE MODE: SURVIVAL SWEEP', '#1c0a00');
    } else {
      showArenaToast('Connection Lost — Offline Mode Active', '#1c0a00');
    }
  });

  window.addEventListener('online', () => {
    syncNetworkModeUI();
    showArenaToast('Back Online — Standard Modes Unlocked', '#1c0a00');
  });

  // generateTargetAndDistractorLists imported from ./rng.js (shared with server replay)

  // --- Resize & Canvas DPR Setup ---
  let canvasWidth = 800;
  let canvasHeight = 500;

  function computeOptimalRadius(count, maxAllowed) {
    const boost = state.theme === 'clear' || state.largeNumbers ? 1.15 : 1.0;
    const effectiveMax = maxAllowed + (state.theme === 'clear' || state.largeNumbers ? 4 : 0);
    const usableArea = Math.max(40000, (canvasWidth - 28) * (canvasHeight - 28));
    const idealRadius = Math.sqrt((usableArea * 0.155) / (count * Math.PI)) * boost;
    return Math.max(12, Math.min(effectiveMax, Math.floor(idealRadius)));
  }

  function resizeCanvas() {
    const rect = arenaContainer.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const prevW = canvasWidth;
    const prevH = canvasHeight;

    canvasWidth = Math.max(260, rect.width);
    canvasHeight = Math.max(200, rect.height);

    canvas.width = Math.floor(canvasWidth * dpr);
    canvas.height = Math.floor(canvasHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (state.nodes.length > 0 && prevW > 0 && prevH > 0) {
      const activeCount = state.isOfflineMode
        ? OFFLINE_SURVIVAL_CONFIG.activePoolSize
        : DIFFICULTIES[state.difficulty].poolSize;
      const maxR = state.isOfflineMode
        ? OFFLINE_SURVIVAL_CONFIG.maxRadius
        : DIFFICULTIES[state.difficulty].maxRadius;
      const newRadius = computeOptimalRadius(activeCount, maxR);
      const scaleX = canvasWidth / prevW;
      const scaleY = canvasHeight / prevH;
      for (const n of state.nodes) {
        n.x *= scaleX;
        n.y *= scaleY;
        n.radius = newRadius;
      }
    }
  }

  window.addEventListener('resize', resizeCanvas);

  // --- Helper: Pick Non-Overlapping Spawn Coordinate & Distractor Value ---
  function findSafeSpawnPosition(radius) {
    const pad = radius + 18;
    const minX = pad;
    const maxX = Math.max(pad + 10, canvasWidth - pad);
    const minY = pad;
    const maxY = Math.max(pad + 10, canvasHeight - pad);

    let bestX = (minX + maxX) / 2;
    let bestY = (minY + maxY) / 2;
    let maxMinDist = -1;

    // Sample 18 candidate positions and pick the one furthest from existing nodes
    for (let attempt = 0; attempt < 18; attempt++) {
      const cx = minX + Math.random() * (maxX - minX);
      const cy = minY + Math.random() * (maxY - minY);
      let nearest = Infinity;

      for (let i = 0; i < state.nodes.length; i++) {
        const other = state.nodes[i];
        if (other.extracted) continue;
        const d = Math.hypot(cx - other.x, cy - other.y);
        if (d < nearest) nearest = d;
      }

      if (nearest > maxMinDist) {
        maxMinDist = nearest;
        bestX = cx;
        bestY = cy;
      }
      if (nearest >= radius * 3.2) break;
    }

    return { x: bestX, y: bestY };
  }

  function pickUniqueDistractorNumber(targetVal, usedValues) {
    // Pick a distractor number near the current target range so player must read carefully
    const minVal = Math.max(1, targetVal - 4);
    const maxVal = targetVal + 32;
    for (let tries = 0; tries < 50; tries++) {
      const candidate = minVal + Math.floor(Math.random() * (maxVal - minVal + 1));
      if (candidate !== targetVal && !usedValues.has(candidate)) {
        usedValues.add(candidate);
        return candidate;
      }
    }
    let fallback = targetVal + 2;
    while (fallback === targetVal || usedValues.has(fallback)) {
      fallback += 1;
    }
    usedValues.add(fallback);
    return fallback;
  }

  function buildSingleNodeObject(value, isDistractor, indexSeed, count, baseSpeed, radius, isHard) {
    const patternsPool = ['spiral', 'zigzag', 'random', 'wave'];
    const assignedPattern =
      state.pattern === 'mixed'
        ? patternsPool[indexSeed % patternsPool.length]
        : state.pattern;

    const pos = findSafeSpawnPosition(radius);
    const angle = indexSeed * 2.399963 + (Math.random() - 0.5) * 0.5;
    const motionFactor = state.reducedMotion ? 0.6 : 1.0;
    const speed = baseSpeed * motionFactor * (0.9 + (indexSeed % 5) * 0.055);

    return {
      value,
      isTarget: !isDistractor,
      isDistractor,
      x: pos.x,
      y: pos.y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius,
      speed,
      pattern: assignedPattern,

      preferredRing: 0.24 + ((indexSeed % count) / Math.max(1, count - 1)) * 0.7,
      orbitDir: 1,

      zigTimer: (indexSeed * 0.19) % 1.2,
      zigPeriod: (isHard ? 0.72 : 1.1) + (indexSeed % 4) * 0.2,
      zigDirX: indexSeed % 2 === 0 ? 1 : -1,
      zigDirY: indexSeed % 3 === 0 ? 1 : -1,

      wavePhase: indexSeed * 0.65,
      waveFreq: (isHard ? 2.25 : 1.5) + (indexSeed % 3) * 0.35,
      waveDirX: indexSeed % 2 === 0 ? 1 : -1,

      wanderPhase: indexSeed * 1.1,
      wanderRate: (indexSeed % 2 === 0 ? 1 : -1) * ((isHard ? 0.68 : 0.4) + (indexSeed % 4) * 0.12),

      trail: [],
      errorFlash: 0,
      extracted: false,
    };
  }

  // --- Node Generation (Online Mode vs Offline Endless "Survival Sweep") ---
  function createOfflineSurvivalNodes() {
    const cfg = OFFLINE_SURVIVAL_CONFIG;
    state.totalNumbers = cfg.activePoolSize;
    state.targetCount = Infinity; // Endless survival
    state.distractorCount = cfg.distractorCount;
    state.currentStepIndex = 0;
    state.nextTarget = 1;
    state.nodes = [];

    const radius = computeOptimalRadius(cfg.activePoolSize, cfg.maxRadius);
    const usedValues = new Set([1]);

    // 1. Spawn initial target #1
    state.nodes.push(
      buildSingleNodeObject(1, false, 1, cfg.activePoolSize, cfg.baseSpeed, radius, false)
    );

    // 2. Spawn 16 moving decoy numbers alongside the target
    const distractorNums = [];
    for (let d = 0; d < cfg.distractorCount; d++) {
      const dVal = pickUniqueDistractorNumber(1, usedValues);
      distractorNums.push(dVal);
      state.nodes.push(
        buildSingleNodeObject(dVal, true, d + 2, cfg.activePoolSize, cfg.baseSpeed, radius, false)
      );
    }

    state.targetNumbers = [1];
    state.distractorNumbers = distractorNums;
    state.distractorSet = new Set(distractorNums);
  }

  function createNodes() {
    if (state.isOfflineMode) {
      createOfflineSurvivalNodes();
      return;
    }

    const cfg = DIFFICULTIES[state.difficulty];
    state.totalNumbers = cfg.poolSize;
    state.targetCount = cfg.targetCount;
    state.distractorCount = cfg.distractorCount;

    // Deterministic seeded RNG: Daily Sweep uses YYYY-MM-DD:difficulty; Standard uses a fresh bound uint32 seed
    const roundSeed = state.isDailyMode
      ? hashStringToSeed(`${state.dailyDateKey}:${state.difficulty}`)
      : (Math.floor(Math.random() * 0xffffffff) >>> 0);
    state.roundSeed = roundSeed;
    const rng = mulberry32(roundSeed);

    const { targetNumbers, distractorNumbers, distractorSet } = generateTargetAndDistractorLists(
      cfg.poolSize,
      cfg.targetCount,
      rng
    );

    state.targetNumbers = targetNumbers;
    state.distractorNumbers = distractorNumbers;
    state.distractorSet = distractorSet;
    state.currentStepIndex = 0;
    state.nextTarget = targetNumbers[0];

    const count = cfg.poolSize;
    const nodes = [];

    const maxR = Math.min(cfg.maxRadius, computeOptimalRadius(count, cfg.maxRadius));
    const { radius, positions } = placeTilesNonOverlapping({
      count,
      width: canvasWidth,
      height: canvasHeight,
      maxRadius: maxR,
      minGap: 4,
      edgeMargin: 12,
      rng,
    });

    const patternsPool = ['spiral', 'zigzag', 'random', 'wave'];
    const isHard = state.difficulty === 'hard';
    const motionFactor = state.reducedMotion ? 0.6 : 1.0;

    for (let i = 1; i <= count; i++) {
      const assignedPattern =
        state.pattern === 'mixed' ? patternsPool[(i - 1) % patternsPool.length] : state.pattern;

      const pos = positions[i - 1];
      const x = pos.x;
      const y = pos.y;

      const angle = i * 2.399963 + (rng() - 0.5) * 0.5;
      const speed = cfg.baseSpeed * motionFactor * (0.9 + (i % 5) * 0.055);
      const isDistractor = distractorSet.has(i);

      nodes.push({
        value: i,
        isTarget: !isDistractor,
        isDistractor,
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius,
        speed,
        pattern: assignedPattern,

        preferredRing: 0.22 + ((i - 1) / Math.max(1, count - 1)) * 0.74,
        orbitDir: 1,

        zigTimer: (i * 0.19) % 1.2,
        zigPeriod: (isHard ? 0.72 : 1.1) + (i % 4) * 0.2,
        zigDirX: i % 2 === 0 ? 1 : -1,
        zigDirY: i % 3 === 0 ? 1 : -1,

        wavePhase: i * 0.65,
        waveFreq: (isHard ? 2.25 : 1.5) + (i % 3) * 0.35,
        waveDirX: i % 2 === 0 ? 1 : -1,

        wanderPhase: i * 1.1,
        wanderRate: (i % 2 === 0 ? 1 : -1) * ((isHard ? 0.68 : 0.4) + (i % 4) * 0.12),

        trail: [],
        errorFlash: 0,
        extracted: false,
      });
    }

    state.nodes = nodes;
  }

  function updateNodes(dt) {
    const cx = canvasWidth / 2;
    const cy = canvasHeight / 2;
    const halfW = Math.max(80, canvasWidth * 0.46);
    const halfH = Math.max(80, canvasHeight * 0.46);

    for (let i = 0; i < state.nodes.length; i++) {
      const n = state.nodes[i];
      if (n.extracted) continue;

      if (n.errorFlash > 0) {
        n.errorFlash = Math.max(0, n.errorFlash - dt * 3);
      }

      if (state.draggingNode === n) {
        continue;
      }

      const pat = n.pattern;
      let desiredVx = n.vx;
      let desiredVy = n.vy;

      if (pat === 'spiral') {
        const normX = (n.x - cx) / halfW;
        const normY = (n.y - cy) / halfH;
        const currentR = Math.max(0.08, Math.hypot(normX, normY));

        const tanNormX = (-normY / currentR) * n.orbitDir;
        const tanNormY = (normX / currentR) * n.orbitDir;

        const radialErr = n.preferredRing - currentR;
        const radNormX = (normX / currentR) * radialErr * 0.45;
        const radNormY = (normY / currentR) * radialErr * 0.45;

        const rawVx = (tanNormX + radNormX) * halfW;
        const rawVy = (tanNormY + radNormY) * halfH;
        const rawLen = Math.max(0.001, Math.hypot(rawVx, rawVy));

        desiredVx = (rawVx / rawLen) * n.speed;
        desiredVy = (rawVy / rawLen) * n.speed;
      } else if (pat === 'zigzag') {
        n.zigTimer += dt;
        if (n.zigTimer >= n.zigPeriod) {
          n.zigTimer = 0;
          n.zigDirY *= -1;
        }
        desiredVx = n.zigDirX * n.speed * 0.85;
        desiredVy = n.zigDirY * n.speed * 0.85;
      } else if (pat === 'wave') {
        n.wavePhase += n.waveFreq * dt;
        desiredVx = n.waveDirX * n.speed * 0.9;
        desiredVy = Math.cos(n.wavePhase) * n.speed * 0.75;
      } else {
        n.wanderPhase += n.wanderRate * dt;
        const curAngle = Math.atan2(n.vy, n.vx) + Math.sin(n.wanderPhase) * 0.65 * dt;
        desiredVx = Math.cos(curAngle) * n.speed;
        desiredVy = Math.sin(curAngle) * n.speed;
      }

      const blend = Math.min(1, dt * 6);
      n.vx += (desiredVx - n.vx) * blend;
      n.vy += (desiredVy - n.vy) * blend;
    }

    for (let i = 0; i < state.nodes.length; i++) {
      const a = state.nodes[i];
      if (a.extracted || state.draggingNode === a) continue;

      for (let j = i + 1; j < state.nodes.length; j++) {
        const b = state.nodes[j];
        if (b.extracted || state.draggingNode === b) continue;

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const comfortDist = a.radius + b.radius + 10;
        const distSq = dx * dx + dy * dy;

        if (distSq > 0.001 && distSq < comfortDist * comfortDist) {
          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const ny = dy / dist;

          const overlapRatio = (comfortDist - dist) / comfortDist;
          const pushImpulse = overlapRatio * 155 * dt;
          a.vx -= nx * pushImpulse;
          a.vy -= ny * pushImpulse;
          b.vx += nx * pushImpulse;
          b.vy += ny * pushImpulse;

          const hardMin = a.radius + b.radius + 2;
          if (dist < hardMin) {
            const corr = (hardMin - dist) * 0.22;
            a.x -= nx * corr;
            a.y -= ny * corr;
            b.x += nx * corr;
            b.y += ny * corr;
          }
        }
      }
    }

    for (let i = 0; i < state.nodes.length; i++) {
      const n = state.nodes[i];
      if (n.extracted || state.draggingNode === n) continue;

      const spd = Math.hypot(n.vx, n.vy);
      const maxSpd = n.speed * 1.35;
      if (spd > maxSpd) {
        n.vx = (n.vx / spd) * maxSpd;
        n.vy = (n.vy / spd) * maxSpd;
      }

      n.x += n.vx * dt;
      n.y += n.vy * dt;

      const pad = n.radius + 14;
      const minX = pad;
      const maxX = canvasWidth - pad;
      const minY = pad;
      const maxY = canvasHeight - pad;

      if (n.x < minX) {
        n.x = minX;
        n.vx = Math.abs(n.vx);
        n.zigDirX = 1;
        n.waveDirX = 1;
      } else if (n.x > maxX) {
        n.x = maxX;
        n.vx = -Math.abs(n.vx);
        n.zigDirX = -1;
        n.waveDirX = -1;
      }

      if (n.y < minY) {
        n.y = minY;
        n.vy = Math.abs(n.vy);
        n.zigDirY = 1;
      } else if (n.y > maxY) {
        n.y = maxY;
        n.vy = -Math.abs(n.vy);
        n.zigDirY = -1;
      }
    }

    // Post-step gentle separation so moving tiles never remain stacked on top of each other
    applyGentleSeparation(state.nodes, {
      width: canvasWidth,
      height: canvasHeight,
      dt,
      draggingNode: state.draggingNode,
      minGap: 4,
      edgeMargin: 12,
    });
  }

  // --- Particle & Floating Text Effects ---
  function getSemanticFeedbackColor(varName, fallback) {
    try {
      const val = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
      return val || fallback;
    } catch {
      return fallback;
    }
  }

  function spawnExtractParticles(x, y, color) {
    if (state.reducedMotion) return;
    for (let i = 0; i < 14; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 60 + Math.random() * 160;
      state.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 2 + Math.random() * 2.5,
        alpha: 1,
        color,
      });
    }
  }

  function spawnFloatingText(x, y, text, color) {
    if (state.reducedMotion) return;
    state.floatingTexts.push({
      x: Math.min(canvasWidth - 65, Math.max(65, x)),
      y: Math.min(canvasHeight - 30, Math.max(30, y)),
      text,
      color,
      alpha: 1,
      vy: -42,
    });
  }

  function updateEffects(dt) {
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.alpha -= dt * 2.3;
      if (p.alpha <= 0) state.particles.splice(i, 1);
    }

    for (let i = state.floatingTexts.length - 1; i >= 0; i--) {
      const ft = state.floatingTexts[i];
      ft.y += ft.vy * dt;
      ft.alpha -= dt * 1.5;
      if (ft.alpha <= 0) state.floatingTexts.splice(i, 1);
    }

    if (state.hintPulseTimer > 0) {
      state.hintPulseTimer = Math.max(0, state.hintPulseTimer - dt);
    }

    if (state.memoryPeekTimer > 0) {
      state.memoryPeekTimer = Math.max(0, state.memoryPeekTimer - dt);
      if (state.memoryPeekTimer === 0) {
        updateHUD();
      }
    }
  }

  // --- Ghost Trail Spawn & Centered HUD Peripheral Pulse ---
  function spawnGhostTarget(dropX, dropY, nextTargetNumber) {
    if (!ghostLayer || state.reducedMotion) return;

    const clampedX = Math.min(canvasWidth - 48, Math.max(48, dropX));
    const clampedY = Math.min(canvasHeight - 38, Math.max(38, dropY));

    const ghostEl = document.createElement('div');
    ghostEl.className = 'ghost-target-spawn';
    ghostEl.textContent = String(nextTargetNumber);
    ghostEl.style.left = `${clampedX}px`;
    ghostEl.style.top = `${clampedY}px`;

    ghostLayer.appendChild(ghostEl);

    const cleanup = () => {
      if (ghostEl.parentNode) {
        ghostEl.parentNode.removeChild(ghostEl);
      }
    };
    ghostEl.addEventListener('animationend', cleanup, { once: true });
    setTimeout(cleanup, 650);
  }

  function triggerTargetHudPulse() {
    if (!targetHudCard || state.reducedMotion) return;
    targetHudCard.classList.remove('target-pulse');
    void targetHudCard.offsetWidth;
    targetHudCard.classList.add('target-pulse');
  }

  // --- Helper: Dynamic Tray Hint (Phase 6.1) ---
  function formatUpcomingQueueText() {
    if (state.memoryMode) {
      return 'Skip the decoys';
    }
    return 'Skip the decoys';
  }

  function syncRoundInputInstruction() {
    document.body.classList.toggle('input-tap-mode', Boolean(state.tapMode));
    if (extractionModeInstruction) {
      extractionModeInstruction.textContent = state.tapMode
        ? 'TAP IN ORDER'
        : 'FLICK TO THE DROP ZONE';
    }
  }

  // --- Extraction Logic ---
  function isOutsideExtractionBoundary(x, y, radius) {
    const borderZone = Math.max(28, radius * 1.5);
    return (
      x <= borderZone ||
      x >= canvasWidth - borderZone ||
      y <= borderZone ||
      y >= canvasHeight - borderZone
    );
  }

  function completeNodeExtraction(node) {
    if (node.extracted) return;
    node.extracted = true;
    node.trail = [];
    state.draggingNode = null;
    extractionFrame.classList.remove('dragging-active');

    if (!state.reducedMotion) {
      extractionFrame.classList.add('extraction-flash');
      setTimeout(() => extractionFrame.classList.remove('extraction-flash'), 180);
    }

    const nowSec = performance.now() / 1000;
    const splitSec = Math.max(0.05, nowSec - state.lastExtractTimestamp);
    state.splits.push({ number: node.value, split: splitSec });
    state.lastExtractTimestamp = nowSec;

    const dropX = node.x;
    const dropY = node.y;

    state.currentStepIndex += 1;
    state.streak += 1;
    state.maxStreak = Math.max(state.maxStreak || 0, state.streak);
    if (!state.isOfflineMode && !state.isPracticeRound) {
      state.roundEventLog.push([node.value, Math.max(0, Math.round(state.roundActiveElapsedMs)), 1]);
    }
    sound.playExtract(state.streak, state.isOfflineMode ? 30 : state.targetCount);
    const activeTheme = getActiveThemeColors();
    const successColor = getSemanticFeedbackColor('--feedback-success', activeTheme.primary);
    spawnExtractParticles(dropX, dropY, successColor);

    // Plan 010 Step 3: Game feel (DOM pixel burst, combo counter at 3+, tiny haptic — all disabled in Reduced Motion)
    if (!state.reducedMotion) {
      if (ghostLayer) {
        for (let i = 0; i < 6; i++) {
          const p = document.createElement('span');
          p.className = 'extract-burst-particle';
          const angle = (Math.PI * 2 * i) / 6;
          const dist = 24 + (i % 2) * 14;
          p.style.left = `${dropX}px`;
          p.style.top = `${dropY}px`;
          p.style.setProperty('--bx', `${Math.round(Math.cos(angle) * dist)}px`);
          p.style.setProperty('--by', `${Math.round(Math.sin(angle) * dist)}px`);
          ghostLayer.appendChild(p);
          setTimeout(() => p.remove(), 360);
        }
      }
      if (state.streak >= 3) {
        const comboEl = document.getElementById('arenaComboCounter');
        if (comboEl) {
          comboEl.textContent = `${state.streak}x COMBO!`;
          comboEl.hidden = false;
          comboEl.style.animation = 'none';
          void comboEl.offsetWidth;
          comboEl.style.animation = '';
        }
      }
      if (navigator && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(15);
        } catch {
          // ignore unsupported vibrate
        }
      }
    }

    const badge = document.createElement('span');
    badge.className = 'extracted-badge';
    badge.textContent = node.value;
    extractedSlots.appendChild(badge);
    // Keep extracted badge DOM list bounded in endless mode so DOM never bloats
    while (extractedSlots.children.length > 40) {
      extractedSlots.removeChild(extractedSlots.firstChild);
    }
    extractedSlots.scrollLeft = extractedSlots.scrollWidth;

    if (state.isOfflineMode) {
      // --- Offline "Survival Sweep" Endless Spawning Logic (Zero Memory Leaks) ---
      // 1. Remove the extracted target node from state.nodes array immediately
      const idx = state.nodes.indexOf(node);
      if (idx !== -1) {
        state.nodes.splice(idx, 1);
      }

      // 2. Advance to next sequential target (1 -> 2 -> 3 -> 4...)
      state.nextTarget = state.currentStepIndex + 1;

      // 3. Ensure no existing distractor has the same value as the new sequential target
      const usedValues = new Set([state.nextTarget]);
      for (const n of state.nodes) {
        if (n.value !== state.nextTarget) {
          usedValues.add(n.value);
        }
      }
      for (const n of state.nodes) {
        if (n.isDistractor && n.value === state.nextTarget) {
          n.value = pickUniqueDistractorNumber(state.nextTarget, usedValues);
        }
      }

      // Also cycle one random distractor value to keep the number range advancing with the player
      const distractors = state.nodes.filter((n) => n.isDistractor);
      if (distractors.length > 0) {
        const randomDist = distractors[Math.floor(Math.random() * distractors.length)];
        usedValues.delete(randomDist.value);
        randomDist.value = pickUniqueDistractorNumber(state.nextTarget, usedValues);
      }
      state.distractorSet = new Set(
        state.nodes.filter((n) => n.isDistractor).map((n) => n.value)
      );

      // 4. Spawn the new sequential target in the arena
      const cfg = OFFLINE_SURVIVAL_CONFIG;
      const radius = computeOptimalRadius(cfg.activePoolSize, cfg.maxRadius);
      const speedBoost = Math.min(35, state.currentStepIndex * 0.8);
      const newTargetNode = buildSingleNodeObject(
        state.nextTarget,
        false,
        state.nextTarget + 7,
        cfg.activePoolSize,
        cfg.baseSpeed + speedBoost,
        radius,
        false
      );
      state.nodes.push(newTargetNode);

      // 5. Spawn the 0.6s Ghost Trail of the next sequential number at the drop point
      spawnGhostTarget(dropX, dropY, state.nextTarget);
      trayStatusText.textContent = formatUpcomingQueueText();
      updateHUD();
      return;
    }

    // Check if all targetCount targets (12, 20, or 25 — or 5 in practice) have been found!
    if (state.currentStepIndex >= state.targetCount) {
      if (state.isPracticeRound) {
        spawnFloatingText(dropX, dropY, 'PRACTICE CLEAR!', activeTheme.accent);
        updateHUD();
        completePracticeRound();
        return;
      }
      spawnFloatingText(dropX, dropY, `#${node.value} CLEAR!`, activeTheme.accent);
      updateHUD();
      finishGame(true);
    } else {
      state.nextTarget = state.targetNumbers[state.currentStepIndex];

      spawnGhostTarget(dropX, dropY, state.nextTarget);
      triggerTargetHudPulse();

      if (state.memoryMode) {
        state.memoryPeekTimer = 1.3;
        showArenaToast(`Next Target: #${state.nextTarget} (Memorize!)`, '#1c0a00');
      }
      trayStatusText.textContent = formatUpcomingQueueText();
      updateHUD();
    }
  }

  // --- Pointer / Touch Interaction ---
  function getCanvasCoords(e) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvasWidth / rect.width : 1;
    const scaleY = rect.height > 0 ? canvasHeight / rect.height : 1;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  function findNodeAt(x, y) {
    // 1. High-sensitivity target priority: generous touch magnetic radius (+20px) for the active nextTarget
    for (let i = state.nodes.length - 1; i >= 0; i--) {
      const n = state.nodes[i];
      if (n.extracted || n.value !== state.nextTarget) continue;
      const dist = Math.hypot(x - n.x, y - n.y);
      if (dist <= n.radius + 20) {
        return n;
      }
    }

    // 2. Fallback: find closest non-target node within standard touch radius (+10px)
    let bestCandidate = null;
    let bestDist = Infinity;

    for (let i = state.nodes.length - 1; i >= 0; i--) {
      const n = state.nodes[i];
      if (n.extracted) continue;
      const dist = Math.hypot(x - n.x, y - n.y);
      const hitRadius = n.radius + 10;

      if (dist <= hitRadius && dist < bestDist) {
        bestDist = dist;
        bestCandidate = n;
      }
    }
    return bestCandidate;
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (state.status !== 'playing') return;
    e.preventDefault();
    const pos = getCanvasCoords(e);
    const hitNode = findNodeAt(pos.x, pos.y);

    if (!hitNode) return;

    if (hitNode.value === state.nextTarget) {
      if (state.tapMode) {
        completeNodeExtraction(hitNode);
        return;
      }
      state.draggingNode = hitNode;
      state.pointerId = e.pointerId;
      state.pointerX = pos.x;
      state.pointerY = pos.y;
      state.dragStartX = pos.x;
      state.dragStartY = pos.y;
      state.dragVelX = 0;
      state.dragVelY = 0;
      state.peakFlickSpeed = 0;

      hitNode.x = pos.x;
      hitNode.y = pos.y;
      hitNode.trail = [{ x: pos.x, y: pos.y }];

      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }

      sound.playGrab();
      extractionFrame.classList.add('dragging-active');
    } else {
      state.mistakes += 1;
      state.streak = 0;
      hitNode.errorFlash = 1.0;
      sound.playError();

      if (!state.reducedMotion) {
        extractionFrame.classList.add('error-flash', 'decoy-shake');
        setTimeout(() => extractionFrame.classList.remove('error-flash', 'decoy-shake'), 220);
      }

      if (state.isOfflineMode) {
        // Apply -2s decoy timer penalty in Offline Survival Sweep
        state.timeRemaining = Math.max(
          0,
          state.timeRemaining - OFFLINE_SURVIVAL_CONFIG.distractorPenaltySec
        );
        updateTimerDisplay();
        showArenaToast(
          `Decoy! -2.0s Penalty (Find #${state.nextTarget})`,
          '#3b0712'
        );
        spawnFloatingText(hitNode.x, hitNode.y, '-2.0s!', '#ff4d6d');
        updateHUD();
        if (state.timeRemaining <= 0) {
          finishGame(false);
        }
        return;
      }

      const isGapDistractor = state.distractorSet.has(hitNode.value);
      if (isGapDistractor) {
        sound.playDecoy();
        // Phase 6.2: Online decoy penalty (-1.0s Easy, -1.5s Medium, -2.0s Hard)
        const penaltySec = DIFFICULTIES[state.difficulty].decoyPenaltySec || 1.0;
        if (!state.isPracticeRound) {
          state.roundPenaltyMs += Math.round(penaltySec * 1000);
          state.roundEventLog.push([
            hitNode.value,
            Math.max(0, Math.round(state.roundActiveElapsedMs)),
            0,
          ]);
        }
        state.timeRemaining = Math.max(0, state.timeRemaining - penaltySec);
        updateTimerDisplay();
        const msg = state.memoryMode
          ? `#${hitNode.value} is a Decoy! -${penaltySec.toFixed(1)}s`
          : `Decoy! -${penaltySec.toFixed(1)}s (Find #${state.nextTarget})`;
        showArenaToast(msg, '#3b0712');
        spawnFloatingText(hitNode.x, hitNode.y, `-${penaltySec.toFixed(1)}s!`, '#ff4d6d');
        updateHUD();
        if (state.timeRemaining <= 0) {
          finishGame(false);
        }
        return;
      }

      const msg = state.memoryMode
        ? `Out of order! Not #${hitNode.value}`
        : `Find #${state.nextTarget} first!`;

      showArenaToast(msg, '#3b0712');
      spawnFloatingText(hitNode.x, hitNode.y, `Need #${state.nextTarget}`, '#ff4d6d');
      updateHUD();
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (state.status !== 'playing' || !state.draggingNode) return;
    if (state.pointerId !== null && e.pointerId !== state.pointerId) return;

    const pos = getCanvasCoords(e);
    state.dragVelX = pos.x - state.pointerX;
    state.dragVelY = pos.y - state.pointerY;
    const stepSpeed = Math.hypot(state.dragVelX, state.dragVelY);
    state.peakFlickSpeed = Math.max(state.peakFlickSpeed || 0, stepSpeed);
    state.pointerX = pos.x;
    state.pointerY = pos.y;

    const node = state.draggingNode;
    node.x = pos.x;
    node.y = pos.y;
    node.trail.push({ x: pos.x, y: pos.y });
    if (node.trail.length > 8) node.trail.shift();

    const dragDist = Math.hypot(pos.x - state.dragStartX, pos.y - state.dragStartY);

    if (
      (dragDist >= 8 && isOutsideExtractionBoundary(node.x, node.y, node.radius)) ||
      (state.quickFlick && dragDist >= 34)
    ) {
      completeNodeExtraction(node);
    }
  });

  function handlePointerRelease(e) {
    if (!state.draggingNode) return;
    if (state.pointerId !== null && e.pointerId !== state.pointerId) return;

    const node = state.draggingNode;
    const pos = getCanvasCoords(e);
    const dragDist = Math.hypot(pos.x - state.dragStartX, pos.y - state.dragStartY);
    const flickSpeed = Math.max(
      state.peakFlickSpeed || 0,
      Math.hypot(state.dragVelX, state.dragVelY)
    );

    if (
      isOutsideExtractionBoundary(node.x, node.y, node.radius) ||
      (state.quickFlick && (dragDist >= 18 || (dragDist >= 9 && flickSpeed >= 3.2)))
    ) {
      completeNodeExtraction(node);
    } else {
      node.trail = [];
      state.draggingNode = null;
      extractionFrame.classList.remove('dragging-active');
      showArenaToast('Flick or drag slightly to extract!', '#1c0a00');
    }
    state.pointerId = null;
  }

  canvas.addEventListener('pointerup', handlePointerRelease);
  canvas.addEventListener('pointercancel', handlePointerRelease);

  // --- Toast Helper ---
  let toastTimeout = null;
  function showArenaToast(text, bgColor = '') {
    const t = getActiveThemeColors();
    arenaFeedback.textContent = text;
    arenaFeedback.style.background = bgColor && bgColor !== '#1c0a00' ? bgColor : t.bg;
    arenaFeedback.style.color = t.primary;
    arenaFeedback.classList.add('show');
    if (toastTimeout) clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
      arenaFeedback.classList.remove('show');
    }, 1300);
  }

  // --- Clean, Eye-Friendly Rendering (Dynamic Theme Colors) ---
  function drawBackgroundGrid() {
    const t = getActiveThemeColors();
    ctx.save();
    ctx.strokeStyle = hexToRgba(t.border, 0.08);
    ctx.lineWidth = 1;

    const step = 56;
    for (let x = step; x < canvasWidth; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvasHeight);
      ctx.stroke();
    }
    for (let y = step; y < canvasHeight; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvasWidth, y);
      ctx.stroke();
    }

    const borderZone = 20;
    ctx.strokeStyle = state.draggingNode
      ? hexToRgba(t.border, 0.88)
      : hexToRgba(t.border, 0.28);
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = state.draggingNode ? 2 : 1;
    ctx.strokeRect(
      borderZone,
      borderZone,
      canvasWidth - borderZone * 2,
      canvasHeight - borderZone * 2
    );
    ctx.restore();
  }

  function nearestEdgePoint(x, y) {
    const distLeft = x;
    const distRight = canvasWidth - x;
    const distTop = y;
    const distBottom = canvasHeight - y;
    const min = Math.min(distLeft, distRight, distTop, distBottom);

    if (min === distLeft) return { x: 4, y };
    if (min === distRight) return { x: canvasWidth - 4, y };
    if (min === distTop) return { x, y: 4 };
    return { x, y: canvasHeight - 4 };
  }

  function render() {
    const t = getActiveThemeColors();
    ctx.clearRect(0, 0, canvasWidth, canvasHeight);
    drawBackgroundGrid();

    if (state.draggingNode) {
      const dn = state.draggingNode;
      const edgePt = nearestEdgePoint(dn.x, dn.y);

      ctx.save();
      if (dn.trail.length > 1) {
        ctx.beginPath();
        ctx.moveTo(dn.trail[0].x, dn.trail[0].y);
        for (let idx = 1; idx < dn.trail.length; idx++) {
          ctx.lineTo(dn.trail[idx].x, dn.trail[idx].y);
        }
        ctx.strokeStyle = hexToRgba(t.accent, 0.65);
        ctx.lineWidth = 3;
        ctx.stroke();
      }

      ctx.strokeStyle = hexToRgba(t.primary, 0.85);
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(dn.x, dn.y);
      ctx.lineTo(edgePt.x, edgePt.y);
      ctx.stroke();

      if (state.quickFlick) {
        const dragDist = Math.hypot(dn.x - state.dragStartX, dn.y - state.dragStartY);
        const progress = Math.min(1, dragDist / 34);
        ctx.setLineDash([]);
        ctx.strokeStyle =
          progress >= 1 ? t.accent : hexToRgba(t.primary, 0.45);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(state.dragStartX, state.dragStartY, 34, 0, Math.PI * 2 * progress);
        ctx.stroke();
      }
      ctx.restore();
    }

    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < state.nodes.length; i++) {
        const n = state.nodes[i];
        if (n.extracted) continue;

        const isPriority = n === state.draggingNode || n.value === state.nextTarget;
        if ((pass === 0 && isPriority) || (pass === 1 && !isPriority)) continue;

        const isTarget = n.value === state.nextTarget;
        const isDragging = state.draggingNode === n;
        const isHinting = isTarget && state.hintPulseTimer > 0;

        if (isHinting) {
          const pulseRadius = n.radius + 7 + ((1.5 - state.hintPulseTimer) * 34) % 30;
          ctx.save();
          ctx.strokeStyle = t.accent;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(n.x, n.y, pulseRadius, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        } else if (isTarget && !isDragging && !state.reducedMotion && !state.memoryMode) {
          // Subtle pulse on the active next target (disabled under Reduced Motion or Memory Mode)
          const wave = (Math.sin(performance.now() * 0.006) + 1) * 0.5;
          const haloRadius = n.radius + 3 + wave * 3.5;
          ctx.save();
          ctx.strokeStyle = hexToRgba(t.accent, 0.2 + wave * 0.22);
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(n.x, n.y, haloRadius, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        ctx.save();
        const r = isDragging ? n.radius * 1.2 : n.radius;

        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);

        if (n.errorFlash > 0) {
          const errColor = getSemanticFeedbackColor('--feedback-error', '#ff5c77');
          ctx.fillStyle = '#4c0514';
          ctx.strokeStyle = errColor;
          ctx.lineWidth = 2.4;
        } else if (isDragging) {
          ctx.fillStyle = t.primary;
          ctx.strokeStyle = t.accent;
          ctx.lineWidth = 2.5;
        } else if (isHinting) {
          ctx.fillStyle = t.primary;
          ctx.strokeStyle = t.accent;
          ctx.lineWidth = 2.5;
        } else {
          ctx.fillStyle = t.bg;
          ctx.strokeStyle = t.border;
          ctx.lineWidth = 1.8;
        }

        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = isDragging || isHinting ? t.bg : t.primary;
        const useClearFont = state.theme === 'clear' || state.largeNumbers;
        const fontSize = useClearFont
          ? Math.max(12, Math.round(r * 0.92))
          : Math.max(8, Math.round(r * 0.56));
        ctx.font = useClearFont
          ? `800 ${fontSize}px system-ui, -apple-system, "Segoe UI", sans-serif`
          : `${fontSize}px "Press Start 2P", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(n.value), n.x, n.y + (useClearFont ? 0.5 : 1));

        ctx.restore();
      }
    }

    for (const p of state.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.alpha);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.radius, p.y - p.radius, p.radius * 2, p.radius * 2);
      ctx.restore();
    }

    for (const ft of state.floatingTexts) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, ft.alpha);
      ctx.font = '10px "Press Start 2P", monospace';
      ctx.fillStyle = ft.color;
      ctx.textAlign = 'center';
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }
  }

  // --- HUD & Game Loop ---
  function updateHUD() {
    const extractedCount = state.currentStepIndex;

    if (state.isOfflineMode) {
      // Offline Survival Sweep: prominent Extracted count + next target
      hudExtracted.textContent = String(extractedCount);
      hudStreakBadge.textContent = `Next: #${state.nextTarget}`;
      return;
    }

    const hideTarget = state.memoryMode && state.memoryPeekTimer <= 0;
    hudNextTarget.textContent = hideTarget ? '?' : `#${state.nextTarget}`;
    hudTotalTarget.textContent = `(${Math.min(state.targetCount, extractedCount + 1)}/${state.targetCount})`;
    hudExtracted.textContent = `${extractedCount}/${state.targetCount}`;
    hudStreakBadge.textContent = `${state.streak}x`;

    if (extractedCount > 0) {
      const elapsed = state.totalDuration - state.timeRemaining;
      const avg = elapsed / extractedCount;
      hudPace.textContent = avg.toFixed(2);
    } else {
      hudPace.textContent = '—';
    }
  }

  function updateTimerDisplay() {
    if (state.isPracticeRound) {
      hudTimer.textContent = 'PRACTICE';
      hudTimer.className = 'hud-value mono';
      timerProgressBar.style.width = '100%';
      timerProgressBar.style.background = 'var(--text-main)';
      const timerCardEl = document.getElementById('timerHudCard');
      if (timerCardEl) timerCardEl.classList.remove('timer-urgent-pulse');
      return;
    }
    const t = Math.max(0, state.timeRemaining);
    const mins = Math.floor(t / 60);
    const secs = (t % 60).toFixed(1).padStart(4, '0');
    hudTimer.textContent = `0${mins}:${secs}`;

    const pct = Math.max(0, Math.min(100, (t / state.totalDuration) * 100));
    timerProgressBar.style.width = `${pct}%`;

    const timerCardEl = document.getElementById('timerHudCard');
    if (t <= 10) {
      hudTimer.className = 'hud-value mono accent-rose';
      timerProgressBar.style.background = 'var(--accent-rose)';
      if (timerCardEl) timerCardEl.classList.toggle('timer-urgent-pulse', !state.reducedMotion && t > 0);
    } else if (t <= 25) {
      hudTimer.className = 'hud-value mono accent-amber';
      timerProgressBar.style.background = 'var(--accent-amber)';
      if (timerCardEl) timerCardEl.classList.remove('timer-urgent-pulse');
    } else {
      hudTimer.className = 'hud-value mono';
      timerProgressBar.style.background = 'var(--text-main)';
      if (timerCardEl) timerCardEl.classList.remove('timer-urgent-pulse');
    }
  }

  function hideArenaOverlays() {
    if (tapToPlayOverlay) tapToPlayOverlay.hidden = true;
    if (tutorialOverlay) tutorialOverlay.hidden = true;
    if (pauseMenuOverlay) pauseMenuOverlay.hidden = true;
  }

  function syncPauseSoundLabel() {
    if (btnPauseSound) {
      btnPauseSound.textContent = sound.enabled ? 'Sound: ON' : 'Sound: OFF';
    }
  }

  function openPauseMenu() {
    if (state.status !== 'playing') return;
    state.status = 'paused';
    state.draggingNode = null;
    extractionFrame.classList.remove('dragging-active');
    if (pauseTimerReadout && hudTimer) {
      pauseTimerReadout.textContent = hudTimer.textContent;
    }
    syncPauseSoundLabel();
    if (btnPauseHome) {
      btnPauseHome.hidden = Boolean(state.isEmbed);
    }
    if (pauseMenuOverlay) {
      pauseMenuOverlay.hidden = false;
    }
  }

  function closePauseMenu({ resume = false } = {}) {
    if (pauseMenuOverlay) {
      pauseMenuOverlay.hidden = true;
    }
    if (resume && state.status === 'paused') {
      state.status = 'playing';
      state.lastFrameTime = performance.now();
    }
  }

  function hasSeenTutorial() {
    try {
      return localStorage.getItem(TUTORIAL_SEEN_KEY) === '1';
    } catch {
      return true;
    }
  }

  function markTutorialSeen() {
    try {
      localStorage.setItem(TUTORIAL_SEEN_KEY, '1');
    } catch {
      // ignore storage errors
    }
  }

  function hasCompletedPractice() {
    try {
      return localStorage.getItem(STORAGE_KEYS.PRACTICE_DONE) === '1';
    } catch {
      return true;
    }
  }

  function markPracticeDone() {
    try {
      localStorage.setItem(STORAGE_KEYS.PRACTICE_DONE, '1');
    } catch {
      // ignore storage errors
    }
  }

  function getCompletedRoundsCount() {
    try {
      return parseInt(localStorage.getItem('brainsweep_completed_rounds_v1') || '0', 10) || 0;
    } catch {
      return 0;
    }
  }

  function startPracticeRound({ daily = false } = {}) {
    state.isPracticeRound = true;
    state.pendingAfterPractice = { daily: Boolean(daily) };
    state.isDailyMode = false;
    state.isDailyPractice = false;
    state.serverRound = { roundId: '', token: '', verified: false };
    state.totalDuration = 60;
    state.timeRemaining = 60;
    state.streak = 0;
    state.maxStreak = 0;
    state.mistakes = 0;
    state.hintsUsed = 0;
    state.hintPulseTimer = 0;
    state.splits = [];
    state.particles = [];
    state.floatingTexts = [];
    state.draggingNode = null;
    state.quickFlick = chkQuickFlick ? chkQuickFlick.checked : true;
    state.memoryMode = false;

    extractedSlots.innerHTML = '';
    if (ghostLayer) ghostLayer.innerHTML = '';
    closeAllOverlayModals();
    hideArenaOverlays();
    document.body.classList.remove('results-active');
    document.body.classList.add('playing-active');
    if (btnSkipPractice) btnSkipPractice.hidden = false;
    if (targetHudLabel) targetHudLabel.textContent = 'PRACTICE';

    resizeCanvas();
    const count = 5;
    state.totalNumbers = count;
    state.targetCount = count;
    state.distractorCount = 0;
    state.targetNumbers = [1, 2, 3, 4, 5];
    state.distractorNumbers = [];
    state.distractorSet = new Set();
    state.currentStepIndex = 0;
    state.nextTarget = 1;

    const { radius, positions } = placeTilesNonOverlapping({
      count,
      width: canvasWidth,
      height: canvasHeight,
      maxRadius: 28,
      minGap: 8,
      edgeMargin: 16,
      rng: Math.random,
    });
    state.nodes = [];
    for (let i = 1; i <= count; i++) {
      const pos = positions[i - 1];
      const angle = i * 1.25;
      const speed = 28 * (state.reducedMotion ? 0.6 : 1);
      state.nodes.push({
        value: i,
        isTarget: true,
        isDistractor: false,
        x: pos.x,
        y: pos.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius,
        speed,
        pattern: 'random',
        preferredRing: 0.5,
        orbitDir: 1,
        zigTimer: 0,
        zigPeriod: 1.2,
        zigDirX: 1,
        zigDirY: 1,
        wavePhase: i,
        waveFreq: 1.4,
        waveDirX: 1,
        wanderPhase: i,
        wanderRate: 0.4,
        trail: [],
        errorFlash: 0,
        extracted: false,
      });
    }

    syncRoundInputInstruction();
    trayStatusText.textContent = 'Practice · 5 tiles, no timer';
    updateHUD();
    updateTimerDisplay();
    state.status = 'playing';
    state.lastFrameTime = performance.now();
    state.lastExtractTimestamp = state.lastFrameTime / 1000;
  }

  function completePracticeRound() {
    const nextCfg = state.pendingAfterPractice || { daily: false };
    state.isPracticeRound = false;
    state.pendingAfterPractice = null;
    markPracticeDone();
    markTutorialSeen();
    if (btnSkipPractice) btnSkipPractice.hidden = true;
    if (targetHudLabel) targetHudLabel.textContent = 'NEXT TARGET';
    startGame({ daily: nextCfg.daily, skipTutorial: true, skipPractice: true });
    showArenaToast('Nice! Your 60s round begins now.', '#1c0a00');
  }

  function prepareRoundBoard({ daily = false } = {}) {
    state.isPracticeRound = false;
    if (btnSkipPractice) btnSkipPractice.hidden = true;
    if (targetHudLabel) targetHudLabel.textContent = 'NEXT TARGET';
    syncNetworkModeUI();
    state.isDailyMode = Boolean(daily) && !state.isOfflineMode;
    state.dailyDateKey = getLagosDateString();
    state.isDailyPractice = state.isDailyMode && hasCompletedDailyToday(state.difficulty);
    state.roundId = createRoundId();

    const durationSec = state.isOfflineMode
      ? OFFLINE_SURVIVAL_CONFIG.durationSec
      : DIFFICULTIES[state.difficulty].durationSec;

    state.totalDuration = durationSec;
    state.timeRemaining = durationSec;
    state.streak = 0;
    state.maxStreak = 0;
    state.mistakes = 0;
    state.roundEventLog = [];
    state.roundPenaltyMs = 0;
    state.roundActiveElapsedMs = 0;
    state.hintsUsed = 0;
    state.hintPulseTimer = 0;
    state.splits = [];
    state.particles = [];
    state.floatingTexts = [];
    state.draggingNode = null;
    state.quickFlick = chkQuickFlick ? chkQuickFlick.checked : true;
    state.memoryMode = chkMemoryMode ? chkMemoryMode.checked : false;

    extractedSlots.innerHTML = '';
    if (ghostLayer) ghostLayer.innerHTML = '';

    closeAllOverlayModals();
    document.body.classList.remove('results-active');
    document.body.classList.add('playing-active');

    resizeCanvas();
    createNodes();
    syncRoundInputInstruction();
    trayStatusText.textContent = formatUpcomingQueueText();
    updateHUD();
    updateTimerDisplay();
  }

  function prepareArenaWithTapOverlay({ daily = false, mode = 'embed' } = {}) {
    if (!state.embedLicensed) return;
    prepareRoundBoard({ daily });
    state.status = 'ready';
    hideArenaOverlays();
    if (tapToPlayOverlay) {
      const puzzleNum = getDailyPuzzleNumber(state.dailyDateKey);
      if (tapOverlayBadge) {
        tapOverlayBadge.textContent = state.isOfflineMode
          ? 'OFFLINE MODE // SURVIVAL SWEEP'
          : state.isDailyMode
            ? `DAILY SWEEP #${puzzleNum}`
            : `60-SECOND NUMBER RUSH // ${DIFFICULTIES[state.difficulty].label.toUpperCase()}`;
      }
      if (tapOverlayTitle) {
        tapOverlayTitle.textContent = 'TAP TO PLAY';
      }
      if (tapOverlaySub) {
        tapOverlaySub.textContent = state.isOfflineMode
          ? 'Offline endless mode! Spot #1, #2, #3... Skip decoys (−2.0s).'
          : state.tapMode
            ? `Tap the NEXT TARGET (#${state.nextTarget}) in order, and skip the decoys!`
            : `Spot the NEXT TARGET (#${state.nextTarget}), skip the decoys, and flick targets out before 60s runs out!`;
      }
      if (btnTapToPlayAction) {
        btnTapToPlayAction.textContent = 'TAP TO PLAY';
      }
      tapToPlayOverlay.hidden = false;
    }
    state.lastFrameTime = performance.now();
  }

  function pauseGameWithOverlay() {
    if (state.status !== 'playing') return;
    state.status = 'paused';
    state.draggingNode = null;
    extractionFrame.classList.remove('dragging-active');
    if (tapToPlayOverlay) {
      if (tapOverlayBadge) tapOverlayBadge.textContent = 'GAME PAUSED';
      if (tapOverlayTitle) tapOverlayTitle.textContent = 'PAUSED — TAP TO RESUME';
      if (tapOverlaySub) {
        tapOverlaySub.textContent = `Timer paused at ${hudTimer ? hudTimer.textContent : ''}. Tap below to continue your round.`;
      }
      if (btnTapToPlayAction) btnTapToPlayAction.textContent = 'TAP TO RESUME';
      tapToPlayOverlay.hidden = false;
    }
  }

  function beginActivePlay() {
    if (!state.embedLicensed) return;
    hideArenaOverlays();
    state.status = 'playing';

    if (!state.isOfflineMode) {
      triggerTargetHudPulse();
      if (state.memoryMode) {
        state.memoryPeekTimer = 1.5;
        showArenaToast(`First Target: #${state.nextTarget} (Memorize!)`, '#1c0a00');
      } else {
        state.memoryPeekTimer = 0;
      }
    } else {
      state.memoryPeekTimer = 0;
      spawnGhostTarget(canvasWidth / 2, canvasHeight / 2, 1);
    }

    const now = performance.now();
    state.lastFrameTime = now;
    state.lastExtractTimestamp = now / 1000;

    try {
      if (!localStorage.getItem(FIRST_PLAY_KEY)) {
        localStorage.setItem(FIRST_PLAY_KEY, '1');
        trackEvent('first_play', {
          difficulty: state.difficulty,
          is_daily: state.isDailyMode,
          is_offline: state.isOfflineMode,
        });
      }
    } catch {
      // ignore storage errors
    }

    trackEvent('game_start', {
      difficulty: state.difficulty,
      pattern: state.pattern,
      theme: state.theme,
      is_daily: state.isDailyMode,
      is_offline: state.isOfflineMode,
    });
    postEmbedEvent('start', {
      difficulty: state.difficulty,
      pattern: state.pattern,
      isDaily: state.isDailyMode,
    });

    // Plan 005 Step 5: Non-blocking server round start token (unverified fallback if offline/failed)
    state.serverRound = { roundId: '', token: '', verified: false };
    if (!state.isOfflineMode && navigator.onLine) {
      const apiBase = typeof getAppConfig().apiBase === 'string' ? getAppConfig().apiBase.replace(/\/$/, '') : '';
      fetchWithTimeout(
        `${apiBase}/api/round/start`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            playerId: getOrCreatePlayerId(),
            difficulty: state.difficulty,
            isDaily: state.isDailyMode,
            seed: state.roundSeed,
            pub: state.publisherKey || undefined,
          }),
        },
        6000
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data && data.roundId && data.token) {
            state.serverRound = { roundId: data.roundId, token: data.token, verified: true };
          }
        })
        .catch(() => {
          state.serverRound = { roundId: '', token: '', verified: false };
        });
    }
  }

  function startGame(options = {}) {
    if (!state.embedLicensed) return;
    const isDaily = options && typeof options.daily === 'boolean' ? options.daily : state.isDailyMode;
    const skipTutorialCheck = Boolean(options && options.skipTutorial);
    const skipPracticeCheck = Boolean(options && options.skipPractice);

    // Part D: Offer untimed 5-tile practice round once for brand-new players (0 completed rounds)
    if (
      !skipPracticeCheck &&
      !skipTutorialCheck &&
      !state.isEmbedMode &&
      !state.isOfflineMode &&
      !hasCompletedPractice() &&
      !hasSeenTutorial() &&
      getCompletedRoundsCount() === 0
    ) {
      startPracticeRound({ daily: isDaily });
      return;
    }

    prepareRoundBoard({ daily: isDaily });

    // One-time skippable 5-second tutorial for first-time players
    if (!skipTutorialCheck && !hasSeenTutorial() && tutorialOverlay) {
      state.status = 'tutorial';
      if (tutorialDemoNode) {
        tutorialDemoNode.textContent = `#${state.nextTarget}`;
      }
      hideArenaOverlays();
      tutorialOverlay.hidden = false;
      state.lastFrameTime = performance.now();
      return;
    }

    beginActivePlay();
  }

  function syncResultsLayoutFit() {
    const card = document.getElementById('resultsCard');
    const flexSlot = document.getElementById('resultsFlexSlot');
    const rankFallbackCell = document.getElementById('resRankFallbackCell');
    if (!card || !resultsModal || !resultsModal.classList.contains('active')) return;

    const promoIds = [
      'embedRewardCard',
      'zeroScoreHelpWrap',
      'btnEmbedSponsorCta',
      'reminderOfferCard',
      'btnInstallAppResult',
    ];
    let hasPromo = false;
    for (let i = 0; i < promoIds.length; i++) {
      const el = document.getElementById(promoIds[i]);
      if (el && !el.hidden) {
        if (!hasPromo) {
          hasPromo = true;
        } else {
          el.hidden = true;
        }
      }
    }
    card.classList.toggle('has-promo-strip', hasPromo);

    card.classList.remove('chart-hidden');
    if (rankFallbackCell) rankFallbackCell.hidden = true;

    if (!hasPromo && flexSlot) {
      const slotHeight = flexSlot.getBoundingClientRect().height;
      const overflows = card.scrollHeight > card.clientHeight + 1;
      if (slotHeight < 56 || overflows) {
        card.classList.add('chart-hidden');
        if (rankFallbackCell) rankFallbackCell.hidden = false;
      }
    }
  }

  function announceResultsScore(text) {
    const srEl = document.getElementById('resSrAnnouncement');
    if (!srEl) return;
    srEl.textContent = '';
    requestAnimationFrame(() => {
      srEl.textContent = text;
    });
  }

  function finishGame(completedAll) {
    state.status = 'ended';
    hideArenaOverlays();
    document.body.classList.remove('playing-active');
    document.body.classList.add('results-active');
    document.documentElement.classList.add('results-active');
    state.draggingNode = null;
    extractionFrame.classList.remove('dragging-active');

    const resultBadge = document.getElementById('resultBadge');
    const resultHeadline = document.getElementById('resultHeadline');
    const resultSubheadline = document.getElementById('resultSubheadline');
    const resSessionScoreBanner = document.getElementById('resSessionScoreBanner');
    const resTotalScoreBanner = document.getElementById('resTotalScoreBanner');
    const resRankInlineEl = document.getElementById('resCognitiveRankInline');

    let shareScore = 0;
    let shareTargetTotal = state.targetCount;
    let shareTimeTaken = 60;
    let shareRank = '—';

    if (state.isOfflineMode) {
      const extractedCount = state.currentStepIndex;
      const bestOffline = saveOfflineBestScore(extractedCount);
      shareScore = extractedCount;
      shareTimeTaken = 60;

      if (extractedCount > 0) {
        sound.playVictory();
      } else {
        sound.playError();
      }

      resultBadge.textContent = 'OFFLINE · SURVIVAL';
      resultHeadline.textContent = `${extractedCount} extracted`;
      if (resultSubheadline) {
        resultSubheadline.textContent = '';
        resultSubheadline.hidden = true;
      }

      const resComparisonWrap = document.getElementById('resComparisonWrap');
      const resComparisonLine = document.getElementById('resComparisonLine');
      const resRankLine = document.getElementById('resRankLine');
      if (resComparisonWrap && resComparisonLine) {
        resComparisonLine.textContent = `Best offline ${bestOffline}`;
        resComparisonLine.classList.toggle('is-new-best', extractedCount > 0 && extractedCount >= bestOffline);
        resComparisonWrap.hidden = false;
      }
      if (resRankLine) {
        resRankLine.textContent = '';
        resRankLine.hidden = true;
      }

      if (zeroScoreHelpWrap) zeroScoreHelpWrap.hidden = extractedCount > 0;
      if (resSecondStatLabel) resSecondStatLabel.textContent = 'BEST OFFLINE';

      if (resSessionScoreBanner) {
        resSessionScoreBanner.textContent = `Session Score: ${extractedCount}`;
      }
      if (resTotalScoreBanner) {
        resTotalScoreBanner.textContent = `Best Offline: ${bestOffline}`;
      }

      document.getElementById('resExtracted').textContent = String(extractedCount);
      document.getElementById('resTime').textContent = String(bestOffline);
      const avgSpeed = extractedCount > 0 ? `${(60 / extractedCount).toFixed(2)}s/#` : '—';
      document.getElementById('resAvgSpeed').textContent = avgSpeed;

      const totalAttempts = extractedCount + state.mistakes;
      const accuracyText =
        totalAttempts > 0 ? `${Math.round((extractedCount / totalAttempts) * 100)}%` : '—';
      document.getElementById('resAccuracy').textContent = accuracyText;
      const rankChipEl = document.getElementById('resCognitiveRank');
      if (rankChipEl) {
        rankChipEl.textContent = `Best ${bestOffline}`;
        rankChipEl.setAttribute('aria-label', `Best Offline: ${bestOffline}`);
      }
      if (resRankInlineEl) resRankInlineEl.textContent = `${bestOffline}`;

      announceResultsScore(`Offline survival complete. ${extractedCount} extracted. Best offline ${bestOffline}.`);

      state.lastResultSummary = {
        mode: 'offline',
        score: extractedCount,
        bestOffline,
      };
    } else {
      const sessionScore = completedAll ? state.targetCount : state.currentStepIndex;
      const timeTaken = Math.min(
        state.totalDuration,
        Math.max(0.1, state.totalDuration - state.timeRemaining)
      );
      const timeTakenMs = Math.round(timeTaken * 1000);
      const headlineScore = computeHeadlineScore({
        found: sessionScore,
        targetCount: state.targetCount,
        timeTakenMs,
        maxStreak: state.maxStreak,
        mistakes: state.mistakes,
        totalDurationMs: state.totalDuration * 1000,
      });
      shareScore = headlineScore;
      shareTargetTotal = state.targetCount;
      shareTimeTaken = timeTaken;

      if (completedAll) {
        sound.playVictory();
      } else {
        sound.playError();
      }

      const highScoreRes = saveHighScore(
        state.difficulty,
        sessionScore,
        state.targetCount,
        timeTaken,
        headlineScore
      );
      const localCumulativeTotal = highScoreRes.cumulativeTotal;
      const isNewPersonalBest = highScoreRes.isBetter;

      const resComparisonWrap = document.getElementById('resComparisonWrap');
      const resComparisonLine = document.getElementById('resComparisonLine');
      const resRankLine = document.getElementById('resRankLine');
      const initialCmp = computeEndScreenComparison({
        score: headlineScore,
        previousBest: highScoreRes.previousBestPoints,
        leaderboardEntries: null,
      });
      if (resComparisonWrap && resComparisonLine) {
        resComparisonLine.textContent = initialCmp.compactComparisonText;
        resComparisonLine.classList.toggle('is-new-best', initialCmp.isNewBest);
        resComparisonWrap.hidden = false;
      }
      if (resRankLine) {
        resRankLine.textContent = '';
        resRankLine.hidden = true;
      }
      if (!state.isOfflineMode && navigator.onLine !== false && headlineScore > 0 && resRankLine) {
        const boardScope = state.isDailyMode ? 'today' : 'alltime';
        fetchLeaderboardEntries(boardScope, state.difficulty)
          .then((entries) => {
            if (state.status !== 'ended' || state.isOfflineMode) return;
            const rankCmp = computeEndScreenComparison({
              score: headlineScore,
              previousBest: highScoreRes.previousBestPoints,
              leaderboardEntries: entries,
            });
            if (rankCmp.compactRankText) {
              resRankLine.textContent = rankCmp.compactRankText;
              resRankLine.hidden = false;
            }
          })
          .catch(() => {
            // Keep rank line hidden when offline or leaderboard unavailable
          });
      }

      recordGameStatistics(
        state.difficulty,
        sessionScore,
        state.targetCount,
        timeTaken,
        state.timeRemaining,
        completedAll
      );

      const totalAttempts = sessionScore + state.mistakes;
      const accuracyNum =
        totalAttempts > 0 ? Math.round((sessionScore / totalAttempts) * 100) : null;
      const accuracyText = accuracyNum !== null ? `${accuracyNum}%` : '—';

      const completionRatio = sessionScore / state.targetCount;
      let rank = 'C';
      if (sessionScore === 0) rank = '—';
      else if (completedAll && (accuracyNum === null || accuracyNum >= 95)) rank = 'S+ Elite';
      else if (completedAll) rank = 'S';
      else if (completionRatio >= 0.8) rank = 'A';
      else if (completionRatio >= 0.55) rank = 'B';
      shareRank = rank;

      if (state.isDailyMode && sessionScore > 0) {
        recordDailyCompletion(state.difficulty, sessionScore, timeTaken, rank);
        trackEvent('daily_sweep_complete', {
          difficulty: state.difficulty,
          score: sessionScore,
          time_sec: Number(timeTaken.toFixed(1)),
          completed_all: completedAll,
          practice: state.isDailyPractice,
        });
      }

      checkAchievements({
        sessionScore,
        difficulty: state.difficulty,
        completedAll,
        timeRemaining: state.timeRemaining,
        memoryMode: state.memoryMode,
        pattern: state.pattern,
        notify: true,
      });

      const cfg = DIFFICULTIES[state.difficulty];
      const puzzleNum = getDailyPuzzleNumber(state.dailyDateKey);
      const diffUpper = cfg.label.toUpperCase();

      if (state.isDailyMode) {
        resultBadge.textContent = state.isDailyPractice
          ? `DAILY #${puzzleNum} · PRACTICE`
          : `DAILY #${puzzleNum} · ${diffUpper}`;
      } else {
        resultBadge.textContent = completedAll
          ? `${diffUpper} · CLEARED`
          : `${diffUpper} · TIME EXPIRED`;
      }

      if (completedAll) {
        resultHeadline.textContent = `Cleared in ${timeTaken.toFixed(1)}s`;
      } else {
        resultHeadline.textContent = `${sessionScore}/${state.targetCount} extracted`;
      }
      if (resultSubheadline) {
        resultSubheadline.textContent = '';
        resultSubheadline.hidden = true;
      }

      if (zeroScoreHelpWrap) zeroScoreHelpWrap.hidden = sessionScore > 0;
      if (resSecondStatLabel) resSecondStatLabel.textContent = 'FOUND · TIME';

      if (resSessionScoreBanner) {
        resSessionScoreBanner.textContent = `Score: ${headlineScore} pts`;
      }
      if (resTotalScoreBanner) {
        resTotalScoreBanner.textContent = `Best: ${highScoreRes.bestPoints} pts`;
      }

      let scoreCountUpRafId = 0;
      let scoreCountUpCancelled = false;
      const resExtractedEl = document.getElementById('resExtracted');
      if (resExtractedEl) {
        resExtractedEl.classList.toggle('is-new-best', Boolean(isNewPersonalBest));
        if (!state.reducedMotion && headlineScore > 0) {
          let frame = 0;
          const totalFrames = 12;
          const stepCountUp = () => {
            if (scoreCountUpCancelled) return;
            frame += 1;
            const val = Math.round((headlineScore * frame) / totalFrames);
            resExtractedEl.textContent = String(val);
            if (frame < totalFrames) {
              scoreCountUpRafId = requestAnimationFrame(stepCountUp);
            } else {
              scoreCountUpRafId = 0;
            }
          };
          scoreCountUpRafId = requestAnimationFrame(stepCountUp);
        } else {
          resExtractedEl.textContent = `${headlineScore}`;
        }
      }
      document.getElementById('resTime').textContent = `${sessionScore}/${state.targetCount} · ${timeTaken.toFixed(1)}s`;
      const avgSpeed = sessionScore > 0 ? `${(timeTaken / sessionScore).toFixed(2)}s/#` : '—';
      document.getElementById('resAvgSpeed').textContent = avgSpeed;
      document.getElementById('resAccuracy').textContent = accuracyText;
      const rankChipEl = document.getElementById('resCognitiveRank');
      if (rankChipEl) {
        rankChipEl.textContent = `Rank ${rank}`;
        rankChipEl.setAttribute('aria-label', `Sweep Rank: ${rank}`);
      }
      if (resRankInlineEl) resRankInlineEl.textContent = rank;

      announceResultsScore(
        `${resultHeadline.textContent}. Score ${headlineScore} points. ${initialCmp.compactComparisonText || ''}`
      );

      state.lastResultSummary = {
        mode: state.isDailyMode ? 'daily' : 'standard',
        dailyNum: puzzleNum,
        difficulty: state.difficulty,
        diffLabel: cfg.label,
        score: headlineScore,
        foundCount: sessionScore,
        targetCount: state.targetCount,
        timeTaken,
        previousBest: highScoreRes.previousBestPoints,
        completedAll,
        rank,
        streak: getActiveStreakCount(),
      };

      trackEvent('game_end', {
        difficulty: state.difficulty,
        score: headlineScore,
        found_count: sessionScore,
        target_count: state.targetCount,
        time_sec: Number(timeTaken.toFixed(1)),
        completed_all: completedAll,
        rank,
        is_daily: state.isDailyMode,
      });
      postEmbedEvent('end', {
        difficulty: state.difficulty,
        score: headlineScore,
        foundCount: sessionScore,
        targetCount: state.targetCount,
        timeTakenMs,
        rank,
        completedAll,
        isDaily: state.isDailyMode,
      });

      const resSaveNotice = document.getElementById('resSaveNotice');
      if (resSaveNotice) {
        resSaveNotice.textContent = '';
        resSaveNotice.hidden = true;
      }

      // Server-authoritative finish: send compact event log (never client-computed points)
      if (state.serverRound && state.serverRound.verified && state.serverRound.roundId && state.serverRound.token) {
        const savedUser = getSavedUser();
        const apiBase = typeof getAppConfig().apiBase === 'string' ? getAppConfig().apiBase.replace(/\/$/, '') : '';
        const roundSnapshot = { ...state.serverRound };
        const eventsSnapshot = state.roundEventLog.slice();
        const penaltyMsSnapshot = state.roundPenaltyMs;
        fetchWithTimeout(
          `${apiBase}/api/round/finish`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              roundId: roundSnapshot.roundId,
              token: roundSnapshot.token,
              score: sessionScore,
              events: eventsSnapshot,
              penaltyMs: penaltyMsSnapshot,
              timeTakenMs,
              username: (savedUser && savedUser.username) || '',
              email: (savedUser && savedUser.email) || '',
              marketingOptIn: Boolean(savedUser && savedUser.marketingOptIn),
              streakDays: getActiveStreakCount(),
            }),
          },
          8000
        )
          .then(async (r) => {
            if (r.status === 422) {
              if (resSaveNotice && state.status === 'ended') {
                resSaveNotice.textContent = 'Score not saved';
                resSaveNotice.hidden = false;
              }
              return null;
            }
            return r.ok ? r.json() : null;
          })
          .then((data) => {
            if (!data) return;
            // Sync end screen and local best to authoritative server-computed points
            if (typeof data.points === 'number' && Number.isFinite(data.points) && state.status === 'ended') {
              const serverPoints = Math.max(0, Math.round(data.points));
              scoreCountUpCancelled = true;
              if (scoreCountUpRafId) {
                cancelAnimationFrame(scoreCountUpRafId);
                scoreCountUpRafId = 0;
              }
              if (resExtractedEl) {
                resExtractedEl.textContent = String(serverPoints);
              }
              if (resSessionScoreBanner) {
                resSessionScoreBanner.textContent = `Score: ${serverPoints} pts`;
              }
              if (state.lastResultSummary) {
                state.lastResultSummary.score = serverPoints;
              }
              const updatedHigh = saveHighScore(
                state.difficulty,
                typeof data.found === 'number' ? data.found : sessionScore,
                state.targetCount,
                typeof data.timeMs === 'number' ? data.timeMs / 1000 : timeTaken,
                serverPoints
              );
              if (resComparisonLine) {
                const syncedCmp = computeEndScreenComparison({
                  score: serverPoints,
                  previousBest: highScoreRes.previousBestPoints,
                  leaderboardEntries: null,
                });
                resComparisonLine.textContent = syncedCmp.compactComparisonText;
                resComparisonLine.classList.toggle('is-new-best', syncedCmp.isNewBest);
                announceResultsScore(
                  `${resultHeadline.textContent}. Verified score ${serverPoints} points. ${syncedCmp.compactComparisonText || ''}`
                );
              }
              if (resTotalScoreBanner) {
                resTotalScoreBanner.textContent = `Best: ${updatedHigh.bestPoints} pts`;
              }
            }
            if (data.reward && data.reward.label && data.reward.token) {
              const card = document.getElementById('embedRewardCard');
              const labelEl = document.getElementById('embedRewardLabel');
              if (card && labelEl) {
                labelEl.textContent = data.reward.code
                  ? `${data.reward.label} — Code: ${data.reward.code}`
                  : data.reward.label;
                card.hidden = false;
                syncResultsLayoutFit();
              }
              trackEvent('reward_claimed', { difficulty: state.difficulty });
              postEmbedEvent('reward', {
                id: data.reward.id || '',
                label: data.reward.label,
                token: data.reward.token,
              });
            }
          })
          .catch(() => {
            // Keep local mirror offline fallback silently
          });
      }

      // Submit score (with smart registration timing & daily practice guard)
      handleGameEndLeaderboardSubmission({
        difficulty: state.difficulty,
        sessionScore: headlineScore,
        foundCount: sessionScore,
        targetCount: state.targetCount,
        timeTakenMs,
        isDaily: state.isDailyMode,
        isDailyPractice: state.isDailyPractice,
        roundId: state.roundId,
        isNewPersonalBest,
      });
    }

    syncDailyAndStreakUI();

    // Phase 5.3: Hide Share button when round score is 0
    if (btnShareResult) {
      btnShareResult.hidden = shareScore <= 0;
    }

    // Plan 009 Step 2: Smart install prompt (only after 2nd round, never in embed, 14-day cooldown)
    state.completedRoundsSession += 1;
    let totalCompletedStored = state.completedRoundsSession;
    try {
      const prev = parseInt(localStorage.getItem('brainsweep_completed_rounds_v1') || '0', 10) || 0;
      totalCompletedStored = prev + 1;
      localStorage.setItem('brainsweep_completed_rounds_v1', String(totalCompletedStored));
    } catch {
      // ignore storage errors
    }
    const btnInstallAppResult = document.getElementById('btnInstallAppResult');
    if (btnInstallAppResult) {
      let lastShownTs = 0;
      try {
        lastShownTs = parseInt(localStorage.getItem('brainsweep_install_prompt_ts_v1') || '0', 10) || 0;
      } catch {
        lastShownTs = 0;
      }
      const canShowInstall = shouldShowInstallPrompt({
        completedRounds: totalCompletedStored,
        isEmbedMode: state.isEmbedMode,
        lastShownTs,
        nowMs: Date.now(),
        hasDeferredPrompt: Boolean(deferredInstallPrompt),
      });
      btnInstallAppResult.hidden = !canShowInstall;
      if (canShowInstall) {
        state.installPromptShownThisSession = true;
        try {
          localStorage.setItem('brainsweep_install_prompt_ts_v1', String(Date.now()));
        } catch {
          // ignore
        }
        trackEvent('install_prompt_shown', { completed_rounds: totalCompletedStored });
      }
    }

    // Part D: One-time dismissible Daily Reminder offer after 2nd completed round (never stacks with install prompt)
    if (reminderOfferCard) {
      let alreadyOffered = false;
      let lastInstallTs = 0;
      try {
        alreadyOffered = localStorage.getItem(STORAGE_KEYS.REMINDER_OFFERED) === '1';
        lastInstallTs = parseInt(localStorage.getItem('brainsweep_install_prompt_ts_v1') || '0', 10) || 0;
      } catch {
        alreadyOffered = true;
      }
      const canOfferReminder = shouldShowReminderOffer({
        completedRounds: totalCompletedStored,
        reminderEnabled: state.dailyReminder,
        alreadyOffered,
        isEmbedMode: state.isEmbedMode,
        installPromptShownThisSession: state.installPromptShownThisSession,
        lastInstallPromptTs: lastInstallTs,
        nowMs: Date.now(),
      });
      reminderOfferCard.hidden = !canOfferReminder;
    }

    // Part D: Choose smart primary next action button label & behavior
    const todayKeyEnd = getLagosDateString();
    const dailyHistoryEnd = loadDailyHistory();
    const playedDailyTodayEnd = Boolean(
      dailyHistoryEnd && dailyHistoryEnd[todayKeyEnd] && Object.keys(dailyHistoryEnd[todayKeyEnd]).length > 0
    );
    const nextAction = choosePostRoundAction({
      difficulty: state.difficulty,
      completedAll,
      score: state.lastResultSummary ? state.lastResultSummary.score : 0,
      previousBest: state.lastResultSummary ? state.lastResultSummary.previousBest || 0 : 0,
      playedDailyToday: playedDailyTodayEnd,
      isDailyMode: state.isDailyMode,
      isOfflineMode: state.isOfflineMode,
    });
    state.nextRoundAction = nextAction.action;
    if (btnPlayAgain) {
      const span = btnPlayAgain.querySelector('span');
      if (span) span.textContent = nextAction.label;
      else btnPlayAgain.textContent = nextAction.label;
    }

    if (btnEmbedSponsorCta) {
      btnEmbedSponsorCta.hidden = !(state.ctaUrl && state.ctaText);
    }
    const embedRewardCardEl = document.getElementById('embedRewardCard');
    if (embedRewardCardEl) {
      embedRewardCardEl.hidden = true;
    }

    const splitContainer = document.getElementById('splitBarsContainer');
    splitContainer.innerHTML = '';
    if (state.splits.length > 0) {
      const maxSplit = Math.max(...state.splits.map((s) => s.split), 1.5);
      state.splits.forEach((s) => {
        const bar = document.createElement('div');
        bar.className = 'split-bar';
        const heightPct = Math.max(10, Math.min(100, (s.split / maxSplit) * 100));
        bar.style.height = `${heightPct}%`;
        bar.setAttribute('data-tooltip', `#${s.number}: ${s.split.toFixed(2)}s`);
        splitContainer.appendChild(bar);
      });
    } else {
      splitContainer.innerHTML =
        '<span style="color: var(--text-muted); font-size: 0.78rem;">Extract numbers to record speed splits.</span>';
    }

    setModalOpen(resultsModal, true);
    requestAnimationFrame(() => syncResultsLayoutFit());
  }

  // --- Viewport & Tab Visibility Observer (Pauses timer when scrolled offscreen or backgrounded) ---
  let isArenaInViewport = true;
  if ('IntersectionObserver' in window && arenaContainer) {
    const arenaObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          isArenaInViewport = entry.isIntersecting;
          if (!isArenaInViewport && state.status === 'playing') {
            pauseGameWithOverlay();
          } else if (isArenaInViewport) {
            state.lastFrameTime = performance.now();
          }
        }
      },
      { threshold: 0.05 }
    );
    arenaObserver.observe(arenaContainer);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.status === 'playing') {
      pauseGameWithOverlay();
    } else if (!document.hidden) {
      state.lastFrameTime = performance.now();
    }
  });

  function tick(now) {
    if (!isArenaInViewport || document.hidden) {
      state.lastFrameTime = now;
      requestAnimationFrame(tick);
      return;
    }

    const dt = Math.min(0.033, Math.max(0.001, (now - state.lastFrameTime) / 1000));
    state.lastFrameTime = now;

    if (state.status === 'playing' && !state.isPracticeRound) {
      state.roundActiveElapsedMs += dt * 1000;
      state.timeRemaining -= dt;
      if (state.timeRemaining <= 0) {
        state.timeRemaining = 0;
        updateTimerDisplay();
        finishGame(false);
      } else {
        updateTimerDisplay();
      }
    }

    if (state.status !== 'paused' && state.status !== 'tutorial') {
      updateNodes(dt);
      updateEffects(dt);
    }
    render();

    requestAnimationFrame(tick);
  }

  // --- Persistent Settings, Color Themes, Accessibility & Focus-Trapped Modals ---
  const SETTINGS_STORAGE_KEY = 'brainsweep_settings_v1';
  const THEME_STORAGE_KEY = 'brainsweep_theme';

  const COLOR_THEMES = {
    amber: {
      id: 'amber',
      label: 'DEFAULT',
      bg: '#050200',
      primary: '#FC6200',
      border: '#FC6200',
      accent: '#FFA347',
    },
    green: {
      id: 'green',
      label: 'PHOSPHOR GREEN',
      bg: '#001100',
      primary: '#39FF14',
      border: '#00A819',
      accent: '#FFFFFF',
    },
    cyan: {
      id: 'cyan',
      label: 'CYBERPUNK CYAN',
      bg: '#0B0C10',
      primary: '#00E5FF',
      border: '#00E5FF',
      accent: '#FF4D9E',
    },
    magenta: {
      id: 'magenta',
      label: 'VAPORWAVE MAGENTA',
      bg: '#1A0B1F',
      primary: '#FF33D4',
      border: '#FF33D4',
      accent: '#FFE600',
    },
    clear: {
      id: 'clear',
      label: 'CLEAR (HIGH CONTRAST)',
      bg: '#0A0E14',
      primary: '#FFFFFF',
      border: '#38BDF8',
      accent: '#FACC15',
    },
  };

  function hexToRgba(hex, alpha = 1) {
    const clean = String(hex || '#FF8C00').replace('#', '');
    const num = parseInt(clean, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function getActiveThemeColors() {
    const base = COLOR_THEMES[state.theme] || COLOR_THEMES.amber;
    if (state.brandColor && /^#[0-9a-fA-F]{6}$/.test(state.brandColor)) {
      return {
        ...base,
        primary: state.brandColor,
        border: state.brandColor,
      };
    }
    return base;
  }

  function applyColorTheme(themeId, persist = true) {
    const validKey = COLOR_THEMES[themeId] ? themeId : 'amber';
    const theme = COLOR_THEMES[validKey];
    state.theme = validKey;

    const root = document.documentElement;
    root.setAttribute('data-theme', validKey);
    root.style.setProperty('--bg-color', theme.bg);
    root.style.setProperty('--primary-text', state.brandColor || theme.primary);
    root.style.setProperty('--border-color', state.brandColor || theme.border);
    root.style.setProperty('--accent-color', theme.accent);

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', state.brandColor || theme.primary);
    }

    if (persist) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, validKey);
      } catch {
        // ignore storage errors
      }
    }
    if (state.nodes.length > 0) {
      resizeCanvas();
    }
  }

  function applyAccessibilityFlags() {
    const root = document.documentElement;
    root.setAttribute('data-large-numbers', state.largeNumbers ? 'true' : 'false');
    root.setAttribute('data-reduced-motion', state.reducedMotion ? 'true' : 'false');
    if (state.nodes.length > 0) {
      resizeCanvas();
    }
  }

  const PATTERN_LABELS = {
    spiral: 'SPIRAL VORTEX',
    zigzag: 'ZIG-ZAG SWEEP',
    random: 'RANDOM DRIFT',
    wave: 'HARMONIC WAVE',
    mixed: 'HYBRID CHAOS',
  };

  const levelSelectModal = document.getElementById('levelSelectModal');
  const settingsModal = document.getElementById('settingsModal');
  const trajectoryModal = document.getElementById('trajectoryModal');
  const themeModal = document.getElementById('themeModal');
  const themeGrid = document.getElementById('themeGrid');
  const bottomNav = document.getElementById('bottomNav');

  const btnCloseLevelSelect = document.getElementById('btnCloseLevelSelect');
  const btnCloseSettings = document.getElementById('btnCloseSettings');
  const btnCancelSettings = document.getElementById('btnCancelSettings');
  const btnCloseTrajectory = document.getElementById('btnCloseTrajectory');
  const btnCancelTrajectory = document.getElementById('btnCancelTrajectory');
  const btnCloseTheme = document.getElementById('btnCloseTheme');
  const btnCancelTheme = document.getElementById('btnCancelTheme');

  let returnToResultsOnClose = false;

  const btnSettingSound = document.getElementById('btnSettingSound');
  const btnSettingDifficulty = document.getElementById('btnSettingDifficulty');
  const btnSettingTrajectory = document.getElementById('btnSettingTrajectory');
  const btnSettingTheme = document.getElementById('btnSettingTheme');
  const btnSettingLargeNumbers = document.getElementById('btnSettingLargeNumbers');
  const btnSettingReducedMotion = document.getElementById('btnSettingReducedMotion');
  const btnSettingTapMode = document.getElementById('btnSettingTapMode');
  const btnSettingDailyReminder = document.getElementById('btnSettingDailyReminder');

  const settingSoundIconBox = document.getElementById('settingSoundIconBox');
  const settingSoundSvgOn = document.getElementById('settingSoundSvgOn');
  const settingSoundSvgOff = document.getElementById('settingSoundSvgOff');
  const settingSoundValue = document.getElementById('settingSoundValue');
  const settingDifficultyValue = document.getElementById('settingDifficultyValue');
  const settingTrajectoryValue = document.getElementById('settingTrajectoryValue');
  const settingThemeValue = document.getElementById('settingThemeValue');
  const settingLargeNumbersValue = document.getElementById('settingLargeNumbersValue');
  const settingLargeNumbersIconBox = document.getElementById('settingLargeNumbersIconBox');
  const settingReducedMotionValue = document.getElementById('settingReducedMotionValue');
  const settingReducedMotionIconBox = document.getElementById('settingReducedMotionIconBox');
  const settingTapModeValue = document.getElementById('settingTapModeValue');
  const settingTapModeIconBox = document.getElementById('settingTapModeIconBox');
  const settingDailyReminderValue = document.getElementById('settingDailyReminderValue');
  const settingDailyReminderIconBox = document.getElementById('settingDailyReminderIconBox');
  let deferredInstallPrompt = null;
  const homeStartDiffLabel = document.getElementById('homeStartDiffLabel');

  // --- Accessible Modal Management (inert + aria-hidden + focus trap/restore) ---
  const modalTriggerStack = new WeakMap();
  const FOCUSABLE_SELECTOR =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function getOpenModals() {
    return Array.from(document.querySelectorAll('.modal-backdrop.active'));
  }

  function setModalOpen(modalEl, shouldOpen) {
    if (!modalEl) return;
    if (shouldOpen) {
      if (!modalEl.classList.contains('active') && document.activeElement instanceof HTMLElement) {
        modalTriggerStack.set(modalEl, document.activeElement);
      }
      modalEl.removeAttribute('inert');
      modalEl.setAttribute('aria-hidden', 'false');
      modalEl.classList.add('active');
      if (modalEl === resultsModal) {
        document.documentElement.classList.add('results-active');
        document.body.classList.add('results-active');
        requestAnimationFrame(() => syncResultsLayoutFit());
      }
      const focusable = Array.from(modalEl.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
        (el) => el.offsetParent !== null && !el.closest('[hidden]') && !el.closest('[inert]')
      );
      if (focusable.length > 0 && modalEl !== setupModal) {
        const preferred =
          modalEl === resultsModal && btnPlayAgain && btnPlayAgain.offsetParent !== null
            ? btnPlayAgain
            : focusable[0];
        setTimeout(() => {
          try {
            preferred.focus();
          } catch {
            // ignore focus errors
          }
        }, 30);
      }
    } else {
      const wasOpen = modalEl.classList.contains('active');
      modalEl.classList.remove('active');
      modalEl.setAttribute('aria-hidden', 'true');
      modalEl.setAttribute('inert', '');
      if (modalEl === resultsModal) {
        document.documentElement.classList.remove('results-active');
        document.body.classList.remove('results-active');
      }
      if (wasOpen) {
        const prevEl = modalTriggerStack.get(modalEl);
        modalTriggerStack.delete(modalEl);
        if (prevEl && document.contains(prevEl) && typeof prevEl.focus === 'function') {
          const stillHasModal = getOpenModals().length > 0;
          if (!stillHasModal || prevEl.closest('.modal-backdrop.active')) {
            try {
              prevEl.focus();
            } catch {
              // ignore focus errors
            }
          }
        }
      }
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const openModals = getOpenModals();
    if (openModals.length === 0) return;
    const topModal = openModals[openModals.length - 1];
    const focusables = Array.from(topModal.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
      (el) => el.offsetParent !== null && !el.closest('[hidden]') && !el.closest('[inert]')
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first || !topModal.contains(document.activeElement)) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last || !topModal.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    }
  });

  function loadPersistedSettings() {
    try {
      const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
      applyColorTheme(savedTheme || 'amber', false);
    } catch {
      applyColorTheme('amber', false);
    }

    const prefersReduced =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    state.reducedMotion = Boolean(prefersReduced);

    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          if (typeof parsed.soundEnabled === 'boolean') {
            sound.enabled = parsed.soundEnabled;
          }
          if (parsed.difficulty && DIFFICULTIES[parsed.difficulty]) {
            state.difficulty = parsed.difficulty;
          }
          if (parsed.pattern && PATTERN_LABELS[parsed.pattern]) {
            state.pattern = parsed.pattern;
          }
          if (typeof parsed.quickFlick === 'boolean' && chkQuickFlick) {
            chkQuickFlick.checked = parsed.quickFlick;
            state.quickFlick = parsed.quickFlick;
          }
          if (typeof parsed.memoryMode === 'boolean' && chkMemoryMode) {
            chkMemoryMode.checked = parsed.memoryMode;
            state.memoryMode = parsed.memoryMode;
          }
          if (typeof parsed.largeNumbers === 'boolean') {
            state.largeNumbers = parsed.largeNumbers;
          }
          if (typeof parsed.reducedMotion === 'boolean') {
            state.reducedMotion = parsed.reducedMotion;
          }
          if (typeof parsed.tapMode === 'boolean') {
            state.tapMode = parsed.tapMode;
          }
          if (typeof parsed.dailyReminder === 'boolean') {
            state.dailyReminder = parsed.dailyReminder;
          }
        }
      }
    } catch {
      // ignore storage errors
    }
    applyAccessibilityFlags();
  }

  function savePersistedSettings() {
    try {
      const payload = {
        soundEnabled: sound.enabled,
        difficulty: state.difficulty,
        pattern: state.pattern,
        quickFlick: chkQuickFlick ? chkQuickFlick.checked : true,
        memoryMode: chkMemoryMode ? chkMemoryMode.checked : false,
        largeNumbers: state.largeNumbers,
        reducedMotion: state.reducedMotion,
        tapMode: state.tapMode,
        dailyReminder: state.dailyReminder,
      };
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage errors
    }
  }

  // Part E: Collapsible Settings Groups (Play, Comfort, Reminders) with persisted open/closed state
  function initSettingsGroupsAccordion() {
    const defaultOpen = { play: true, comfort: true, reminders: true };
    let groupState = { ...defaultOpen };
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.SETTINGS_GROUPS) || 'null');
      if (saved && typeof saved === 'object') {
        groupState = {
          play: typeof saved.play === 'boolean' ? saved.play : true,
          comfort: typeof saved.comfort === 'boolean' ? saved.comfort : true,
          reminders: typeof saved.reminders === 'boolean' ? saved.reminders : true,
        };
      }
    } catch {
      groupState = { ...defaultOpen };
    }

    const persistGroups = () => {
      try {
        localStorage.setItem(STORAGE_KEYS.SETTINGS_GROUPS, JSON.stringify(groupState));
      } catch {
        // ignore storage errors
      }
    };

    const groups = document.querySelectorAll('#settingsModal .settings-group[data-settings-group]');
    groups.forEach((groupEl) => {
      const key = groupEl.getAttribute('data-settings-group');
      const toggleBtn = groupEl.querySelector('.settings-group-toggle');
      const panel = groupEl.querySelector('.settings-group-panel');
      const chev = groupEl.querySelector('.settings-group-chevron');
      if (!key || !toggleBtn || !panel) return;

      const apply = () => {
        const isOpen = Boolean(groupState[key]);
        toggleBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        panel.hidden = !isOpen;
        if (chev) chev.textContent = isOpen ? '▾' : '▸';
      };

      apply();
      toggleBtn.addEventListener('click', () => {
        groupState[key] = !groupState[key];
        apply();
        persistGroups();
      });
    });
  }

  initSettingsGroupsAccordion();

  function syncSettingsUI() {
    // 1. Sync Sound UI
    if (btnSound) {
      btnSound.style.opacity = sound.enabled ? '1' : '0.45';
    }
    syncPauseSoundLabel();
    syncRoundInputInstruction();
    if (settingSoundValue) {
      settingSoundValue.textContent = sound.enabled ? 'ON' : 'OFF';
      settingSoundValue.classList.toggle('off', !sound.enabled);
    }
    if (settingSoundIconBox) {
      settingSoundIconBox.classList.toggle('muted', !sound.enabled);
    }
    if (settingSoundSvgOn && settingSoundSvgOff) {
      settingSoundSvgOn.hidden = !sound.enabled;
      settingSoundSvgOff.hidden = sound.enabled;
    }

    // 2. Sync Accessibility Toggles (Large Numbers & Reduced Motion)
    if (settingLargeNumbersValue) {
      settingLargeNumbersValue.textContent = state.largeNumbers ? 'ON' : 'OFF';
      settingLargeNumbersValue.classList.toggle('off', !state.largeNumbers);
    }
    if (settingLargeNumbersIconBox) {
      settingLargeNumbersIconBox.classList.toggle('muted', !state.largeNumbers);
    }
    if (settingReducedMotionValue) {
      settingReducedMotionValue.textContent = state.reducedMotion ? 'ON' : 'OFF';
      settingReducedMotionValue.classList.toggle('off', !state.reducedMotion);
    }
    if (settingReducedMotionIconBox) {
      settingReducedMotionIconBox.classList.toggle('muted', !state.reducedMotion);
    }
    if (settingTapModeValue) {
      settingTapModeValue.textContent = state.tapMode ? 'ON' : 'OFF';
      settingTapModeValue.classList.toggle('off', !state.tapMode);
    }
    if (settingTapModeIconBox) {
      settingTapModeIconBox.classList.toggle('muted', !state.tapMode);
    }
    if (settingDailyReminderValue) {
      settingDailyReminderValue.textContent = state.dailyReminder ? 'ON' : 'OFF';
      settingDailyReminderValue.classList.toggle('off', !state.dailyReminder);
    }
    if (settingDailyReminderIconBox) {
      settingDailyReminderIconBox.classList.toggle('muted', !state.dailyReminder);
    }

    // 3. Sync Difficulty, Trajectory & Theme UI
    const diffUpper = DIFFICULTIES[state.difficulty].label.toUpperCase();
    const patUpper = PATTERN_LABELS[state.pattern] || 'SPIRAL VORTEX';
    const activeTheme = getActiveThemeColors();

    if (settingDifficultyValue) {
      settingDifficultyValue.textContent = diffUpper;
    }
    if (settingTrajectoryValue) {
      settingTrajectoryValue.textContent = patUpper;
    }
    if (settingThemeValue) {
      settingThemeValue.textContent = activeTheme.label;
    }
    if (homeStartDiffLabel) {
      homeStartDiffLabel.textContent = state.isOfflineMode
        ? `OFFLINE // ${patUpper}`
        : `${diffUpper} // ${patUpper}`;
    }

    if (difficultyGrid) {
      difficultyGrid.querySelectorAll('.diff-card').forEach((c) => {
        c.classList.toggle('active', c.dataset.difficulty === state.difficulty);
      });
    }

    if (patternGrid) {
      patternGrid.querySelectorAll('.pattern-chip').forEach((c) => {
        c.classList.toggle('active', c.dataset.pattern === state.pattern);
      });
    }

    if (themeGrid) {
      themeGrid.querySelectorAll('.theme-chip').forEach((c) => {
        c.classList.toggle('active', c.dataset.themeId === state.theme);
      });
    }

    updateHighScoreBadges();
    updateHomeOptionsDot();
  }

  function setBottomNavActiveTab(tabName) {
    if (!bottomNav) return;
    bottomNav.querySelectorAll('.bottom-nav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.nav === tabName);
    });
  }

  function closeAllOverlayModals() {
    setModalOpen(setupModal, false);
    if (levelSelectModal) setModalOpen(levelSelectModal, false);
    if (settingsModal) setModalOpen(settingsModal, false);
    if (trajectoryModal) setModalOpen(trajectoryModal, false);
    if (themeModal) setModalOpen(themeModal, false);
    if (infoModal) setModalOpen(infoModal, false);
    if (leaderboardModal) setModalOpen(leaderboardModal, false);
    const statsModalEl = document.getElementById('statisticsModal');
    if (statsModalEl) setModalOpen(statsModalEl, false);
    const achModalEl = document.getElementById('achievementsModal');
    if (achModalEl) setModalOpen(achModalEl, false);
    if (resultsModal) setModalOpen(resultsModal, false);
  }

  function navigateToScreen(tabName) {
    hideArenaOverlays();
    document.body.classList.remove('playing-active');
    document.body.classList.remove('results-active');
    if (state.status === 'playing' || state.status === 'paused' || state.status === 'ready' || state.status === 'tutorial') {
      state.status = 'menu';
      state.draggingNode = null;
      extractionFrame.classList.remove('dragging-active');
    }

    if (tabName === 'leaderboard') {
      closeAllOverlayModals();
      setBottomNavActiveTab('leaderboard');
      syncPlayerProfileUI();
      setModalOpen(leaderboardModal, true);
      loadLeaderboardTab(state.difficulty || 'easy', activeLeaderboardBoard);
      return;
    }

    closeAllOverlayModals();
    setBottomNavActiveTab(tabName);

    if (tabName === 'levels' && levelSelectModal) {
      syncSettingsUI();
      setModalOpen(levelSelectModal, true);
    } else if (tabName === 'help' && infoModal) {
      setModalOpen(infoModal, true);
    } else if (tabName === 'settings' && settingsModal) {
      syncSettingsUI();
      setModalOpen(settingsModal, true);
    } else {
      // Default: 'home'
      setBottomNavActiveTab('home');
      syncNetworkModeUI();
      syncSettingsUI();
      setModalOpen(setupModal, true);
    }
  }

  // --- UI Event Listeners ---
  if (bottomNav) {
    bottomNav.addEventListener('click', (e) => {
      const btn = e.target.closest('.bottom-nav-btn');
      if (!btn) return;
      navigateToScreen(btn.dataset.nav);
    });
  }

  difficultyGrid.addEventListener('click', (e) => {
    const playBtn = e.target.closest('[data-play-diff]');
    if (playBtn) {
      state.difficulty = playBtn.dataset.playDiff;
      savePersistedSettings();
      syncSettingsUI();
      sound.init();
      startGame({ daily: false });
      return;
    }

    const card = e.target.closest('.diff-card');
    if (!card) return;
    state.difficulty = card.dataset.difficulty;
    savePersistedSettings();
    syncSettingsUI();
  });

  patternGrid.addEventListener('click', (e) => {
    const chip = e.target.closest('.pattern-chip');
    if (!chip) return;
    state.pattern = chip.dataset.pattern;
    savePersistedSettings();
    syncSettingsUI();
    if (trajectoryModal) {
      setModalOpen(trajectoryModal, false);
    }
  });

  const HOME_OPTIONS_OPEN_KEY = 'bsHomeOptionsOpen';
  const btnHomeOptionsToggle = document.getElementById('btnHomeOptionsToggle');
  const homeOptionsPanel = document.getElementById('homeOptionsPanel');
  const homeOptionsDot = document.getElementById('homeOptionsDot');
  const homeOptionsChevron = document.getElementById('homeOptionsChevron');

  function updateHomeOptionsDot() {
    const isCustom =
      (chkQuickFlick ? !chkQuickFlick.checked : false) ||
      (chkMemoryMode ? chkMemoryMode.checked : false);
    if (homeOptionsDot) {
      homeOptionsDot.hidden = !isCustom;
    }
    if (btnHomeOptionsToggle) {
      btnHomeOptionsToggle.setAttribute(
        'aria-label',
        isCustom ? 'Options, custom settings on' : 'Options'
      );
    }
  }

  function setHomeOptionsOpen(isOpen, persist = true) {
    if (!btnHomeOptionsToggle || !homeOptionsPanel) return;
    const open = Boolean(isOpen);
    btnHomeOptionsToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (homeOptionsChevron) {
      homeOptionsChevron.textContent = open ? '▴' : '▾';
    }
    homeOptionsPanel.classList.toggle('is-open', open);
    homeOptionsPanel.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (open) {
      homeOptionsPanel.removeAttribute('inert');
    } else {
      homeOptionsPanel.setAttribute('inert', '');
    }
    if (persist) {
      try {
        localStorage.setItem(HOME_OPTIONS_OPEN_KEY, open ? '1' : '0');
      } catch {
        // ignore storage errors
      }
    }
  }

  function initHomeOptionsAccordion() {
    let savedOpen = false;
    try {
      savedOpen = localStorage.getItem(HOME_OPTIONS_OPEN_KEY) === '1';
    } catch {
      savedOpen = false;
    }
    setHomeOptionsOpen(savedOpen, false);
    updateHomeOptionsDot();
  }

  if (btnHomeOptionsToggle) {
    btnHomeOptionsToggle.addEventListener('click', () => {
      const currentlyOpen = btnHomeOptionsToggle.getAttribute('aria-expanded') === 'true';
      setHomeOptionsOpen(!currentlyOpen, true);
    });
  }

  if (chkQuickFlick) {
    chkQuickFlick.addEventListener('change', () => {
      state.quickFlick = chkQuickFlick.checked;
      savePersistedSettings();
      updateHomeOptionsDot();
    });
  }

  if (chkMemoryMode) {
    chkMemoryMode.addEventListener('change', () => {
      state.memoryMode = chkMemoryMode.checked;
      savePersistedSettings();
      updateHomeOptionsDot();
    });
  }

  function wireHomeInfoToggle(btnId, noteId) {
    const btn = document.getElementById(btnId);
    const note = document.getElementById(noteId);
    if (!btn || !note) return;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const willShow = note.hidden;
      note.hidden = !willShow;
      btn.setAttribute('aria-expanded', willShow ? 'true' : 'false');
    });
  }

  wireHomeInfoToggle('btnHomeInfoQuickFlick', 'homeQuickFlickDesc');
  wireHomeInfoToggle('btnHomeInfoMemoryMode', 'homeMemoryModeDesc');

  if (btnSettingSound) {
    btnSettingSound.addEventListener('click', () => {
      sound.enabled = !sound.enabled;
      if (sound.enabled) sound.playGrab();
      savePersistedSettings();
      syncSettingsUI();
    });
  }

  if (btnSettingDifficulty) {
    btnSettingDifficulty.addEventListener('click', () => {
      const order = ['easy', 'medium', 'hard'];
      const nextIdx = (order.indexOf(state.difficulty) + 1) % order.length;
      state.difficulty = order[nextIdx];
      savePersistedSettings();
      syncSettingsUI();
    });
  }

  if (btnSettingTrajectory) {
    btnSettingTrajectory.addEventListener('click', () => {
      syncSettingsUI();
      if (trajectoryModal) {
        setModalOpen(trajectoryModal, true);
      }
    });
  }

  if (btnCloseTrajectory) {
    btnCloseTrajectory.addEventListener('click', () => {
      setModalOpen(trajectoryModal, false);
    });
  }

  if (btnCancelTrajectory) {
    btnCancelTrajectory.addEventListener('click', () => {
      setModalOpen(trajectoryModal, false);
    });
  }

  if (btnSettingTheme) {
    btnSettingTheme.addEventListener('click', () => {
      syncSettingsUI();
      if (themeModal) {
        setModalOpen(themeModal, true);
      }
    });
  }

  if (btnSettingLargeNumbers) {
    btnSettingLargeNumbers.addEventListener('click', () => {
      state.largeNumbers = !state.largeNumbers;
      applyAccessibilityFlags();
      savePersistedSettings();
      syncSettingsUI();
    });
  }

  if (btnSettingReducedMotion) {
    btnSettingReducedMotion.addEventListener('click', () => {
      state.reducedMotion = !state.reducedMotion;
      applyAccessibilityFlags();
      savePersistedSettings();
      syncSettingsUI();
    });
  }

  if (btnSettingTapMode) {
    btnSettingTapMode.addEventListener('click', () => {
      state.tapMode = !state.tapMode;
      savePersistedSettings();
      syncSettingsUI();
    });
  }

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const out = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i++) out[i] = rawData.charCodeAt(i);
    return out;
  }

  async function syncWebPushSubscription(enable) {
    if (state.isEmbedMode) return;
    const cfg = getAppConfig();
    const apiBase = typeof cfg.apiBase === 'string' ? cfg.apiBase.replace(/\/$/, '') : '';
    const vapidPublicKey = typeof cfg.vapidPublicKey === 'string' ? cfg.vapidPublicKey.trim() : '';

    if (!enable) {
      try {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          const sub = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null;
          if (sub) await sub.unsubscribe();
        }
        await fetch(`${apiBase}/api/push/subscribe`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playerId: getOrCreatePlayerId() }),
        });
      } catch {
        // ignore unsubscribe errors
      }
      return;
    }

    // Only request permission AFTER the player explicitly enables Daily reminder
    if (!vapidPublicKey || !('Notification' in window) || !('serviceWorker' in navigator)) return;
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return;
      const reg = await navigator.serviceWorker.ready;
      if (!reg || !reg.pushManager) return;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
      await fetch(`${apiBase}/api/push/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerId: getOrCreatePlayerId(),
          subscription: sub.toJSON(),
          preferredHour: 18,
        }),
      });
    } catch {
      // ignore push errors; local in-game reminder still works
    }
  }

  if (btnSettingDailyReminder) {
    btnSettingDailyReminder.addEventListener('click', () => {
      state.dailyReminder = !state.dailyReminder;
      savePersistedSettings();
      syncSettingsUI();
      syncWebPushSubscription(state.dailyReminder);
    });
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    if (state.isEmbedMode) return;
    e.preventDefault();
    deferredInstallPrompt = e;
  });

  const btnInstallAppResultEl = document.getElementById('btnInstallAppResult');
  if (btnInstallAppResultEl) {
    btnInstallAppResultEl.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      try {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === 'accepted') {
          trackEvent('install_accepted', {});
        }
      } catch {
        // ignore prompt errors
      } finally {
        deferredInstallPrompt = null;
        btnInstallAppResultEl.hidden = true;
        syncResultsLayoutFit();
      }
    });
  }

  function maybeShowLocalDailyReminder() {
    const banner = document.getElementById('dailyReminderBanner');
    if (!banner) return;
    const params = new URLSearchParams(window.location.search || '');
    const hostRemindersAllowed =
      params.get('reminders') === '1' && Boolean(state.entitlement && state.entitlement.features);
    const activeStreak = getActiveStreakCount();
    const todayKey = getLagosDateString();
    const history = loadDailyHistory();
    const playedDailyToday = Boolean(history && history[todayKey]);

    const show = shouldShowLocalDailyReminder({
      reminderEnabled: state.dailyReminder,
      isEmbedMode: state.isEmbedMode,
      hostRemindersAllowed,
      activeStreak,
      playedDailyToday,
    });
    banner.hidden = !show;
  }

  const btnPlayDailyReminder = document.getElementById('btnPlayDailyReminder');
  if (btnPlayDailyReminder) {
    btnPlayDailyReminder.addEventListener('click', () => {
      const banner = document.getElementById('dailyReminderBanner');
      if (banner) banner.hidden = true;
      startGame({ daily: true });
    });
  }
  const btnDismissDailyReminder = document.getElementById('btnDismissDailyReminder');
  if (btnDismissDailyReminder) {
    btnDismissDailyReminder.addEventListener('click', () => {
      const banner = document.getElementById('dailyReminderBanner');
      if (banner) banner.hidden = true;
    });
  }

  if (themeGrid) {
    themeGrid.addEventListener('click', (e) => {
      const chip = e.target.closest('.theme-chip');
      if (!chip) return;
      const selectedTheme = chip.dataset.themeId;
      applyColorTheme(selectedTheme, true);
      syncSettingsUI();
      if (themeModal) {
        setModalOpen(themeModal, false);
      }
    });
  }

  if (btnCloseTheme) {
    btnCloseTheme.addEventListener('click', () => {
      setModalOpen(themeModal, false);
    });
  }

  if (btnCancelTheme) {
    btnCancelTheme.addEventListener('click', () => {
      setModalOpen(themeModal, false);
    });
  }

  if (btnCloseLevelSelect) {
    btnCloseLevelSelect.addEventListener('click', () => {
      navigateToScreen('home');
    });
  }

  function closeSettingsAndReturn() {
    if (returnToResultsOnClose) {
      returnToResultsOnClose = false;
      if (settingsModal) setModalOpen(settingsModal, false);
      document.body.classList.add('results-active');
      setModalOpen(resultsModal, true);
    } else {
      navigateToScreen('home');
    }
  }

  if (btnCloseSettings) {
    btnCloseSettings.addEventListener('click', closeSettingsAndReturn);
  }

  if (btnCancelSettings) {
    btnCancelSettings.addEventListener('click', closeSettingsAndReturn);
  }

  btnStartGame.addEventListener('click', () => {
    sound.init();
    startGame({ daily: false });
  });

  if (btnStartDailySweep) {
    btnStartDailySweep.addEventListener('click', () => {
      sound.init();
      startGame({ daily: true });
    });
  }

  if (btnTapToPlayAction) {
    btnTapToPlayAction.addEventListener('click', () => {
      sound.init();
      if (state.status === 'paused') {
        hideArenaOverlays();
        state.status = 'playing';
        state.lastFrameTime = performance.now();
      } else {
        // From 'ready' state (embed/offline/daily landing), check tutorial once or begin play
        if (!hasSeenTutorial() && tutorialOverlay && !state.isEmbedMode) {
          state.status = 'tutorial';
          if (tutorialDemoNode) tutorialDemoNode.textContent = `#${state.nextTarget}`;
          hideArenaOverlays();
          tutorialOverlay.hidden = false;
        } else {
          beginActivePlay();
        }
      }
    });
  }

  if (btnSkipTutorial) {
    btnSkipTutorial.addEventListener('click', () => {
      markTutorialSeen();
      beginActivePlay();
    });
  }

  if (btnStartFromTutorial) {
    btnStartFromTutorial.addEventListener('click', () => {
      sound.init();
      markTutorialSeen();
      beginActivePlay();
    });
  }

  if (btnZeroScoreHowToPlay) {
    btnZeroScoreHowToPlay.addEventListener('click', () => {
      returnToResultsOnClose = true;
      setModalOpen(resultsModal, false);
      setModalOpen(infoModal, true);
    });
  }

  function buildShareText() {
    const siteUrl = (getAppConfig().siteUrl || 'https://brainsweep-tau.vercel.app').replace(/\/+$/, '');
    const s = state.lastResultSummary;
    if (!s) {
      return `Play BrainSweep — 60-Second Number Rush!\n${siteUrl}`;
    }
    if (s.mode === 'offline') {
      return `BrainSweep Survival Sweep ⚡ ${s.score} numbers in 60s (Best: ${s.bestOffline})\n${siteUrl}`;
    }
    if (s.mode === 'daily') {
      return `BrainSweep Daily #${s.dailyNum} ⚡ ${s.score}/${s.targetCount} in ${s.timeTaken.toFixed(1)}s · Rank ${s.rank} · 🔥${s.streak}\n${siteUrl}?daily=1`;
    }
    return `BrainSweep (${s.diffLabel}) ⚡ ${s.score}/${s.targetCount} in ${s.timeTaken.toFixed(1)}s · Rank ${s.rank}\n${siteUrl}`;
  }

  if (btnShareResult) {
    btnShareResult.addEventListener('click', async () => {
      const shareText = buildShareText();
      trackEvent('share_click', {
        mode: state.lastResultSummary ? state.lastResultSummary.mode : 'standard',
        difficulty: state.difficulty,
      });

      const originalLabel = btnShareResult.textContent;
      const summary = state.lastResultSummary || {};
      const siteUrl = getAppConfig().siteUrl || 'https://brainsweep-tau.vercel.app';

      // Plan 009 Step 1: 1080x1080 PNG Share Card (files share -> PNG download -> text fallback)
      try {
        const pngBlob = await renderShareCardBlob({
          score: summary.score ?? 0,
          foundCount: summary.foundCount,
          targetCount: summary.targetCount ?? state.targetCount,
          timeTaken: summary.timeTaken,
          difficultyLabel: summary.diffLabel || state.difficulty,
          isDaily: summary.mode === 'daily',
          dailyNum: summary.dailyNum || 1,
          streak: summary.streak || 0,
          siteUrl,
          themeColors: getActiveThemeColors(),
        });

        if (pngBlob) {
          const cardFile = new File([pngBlob], 'brainsweep-result.png', { type: 'image/png' });
          if (
            navigator.share &&
            typeof navigator.canShare === 'function' &&
            navigator.canShare({ files: [cardFile] })
          ) {
            try {
              await navigator.share({
                files: [cardFile],
                text: shareText,
                url: siteUrl,
              });
              return;
            } catch (err) {
              if (err && err.name === 'AbortError') return;
            }
          } else if (!navigator.share) {
            const url = URL.createObjectURL(pngBlob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'brainsweep-result.png';
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }
        }
      } catch {
        // Fall through to text share / clipboard
      }

      if (navigator.share) {
        try {
          await navigator.share({
            title: 'BrainSweep',
            text: shareText,
          });
          return;
        } catch (err) {
          // Phase 5.2: If user dismissed the share sheet (AbortError), do nothing
          if (err && err.name === 'AbortError') {
            return;
          }
          // Non-abort error: fall through to clipboard copy
        }
      }

      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(shareText);
        } else {
          const ta = document.createElement('textarea');
          ta.value = shareText;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
        }
        btnShareResult.textContent = 'COPIED TO CLIPBOARD!';
        setTimeout(() => {
          btnShareResult.textContent = originalLabel;
        }, 2000);
      } catch {
        btnShareResult.textContent = 'COPY FAILED';
        setTimeout(() => {
          btnShareResult.textContent = originalLabel;
        }, 1800);
      }
    });
  }

  if (btnEmbedSponsorCta) {
    btnEmbedSponsorCta.addEventListener('click', () => {
      trackEvent('embed_cta_click', {
        cta_label: state.ctaText || 'sponsor',
      });
      postEmbedEvent('cta_click', {
        url: state.ctaUrl || '',
        text: state.ctaText || '',
      });
    });
  }

  // Phase 5.6: "Show tutorial again" buttons in Help & Settings
  function replayInteractiveTutorial() {
    try {
      localStorage.removeItem(TUTORIAL_SEEN_KEY);
    } catch {
      // ignore storage errors
    }
    returnToResultsOnClose = false;
    sound.init();
    startGame({ daily: false, skipTutorial: false });
  }

  const btnHelpShowTutorial = document.getElementById('btnHelpShowTutorial');
  if (btnHelpShowTutorial) {
    btnHelpShowTutorial.addEventListener('click', replayInteractiveTutorial);
  }
  const btnSettingShowTutorial = document.getElementById('btnSettingShowTutorial');
  if (btnSettingShowTutorial) {
    btnSettingShowTutorial.addEventListener('click', replayInteractiveTutorial);
  }

  btnPlayAgain.addEventListener('click', () => {
    sound.init();
    if (state.nextRoundAction === 'try_medium') {
      state.difficulty = 'medium';
      savePersistedSettings();
      syncSettingsUI();
      startGame({ daily: false, skipTutorial: true, skipPractice: true });
      return;
    }
    if (state.nextRoundAction === 'play_daily') {
      startGame({ daily: true, skipTutorial: true, skipPractice: true });
      return;
    }
    startGame({ daily: state.isDailyMode, skipTutorial: true, skipPractice: true });
  });

  if (btnSkipPractice) {
    btnSkipPractice.addEventListener('click', () => {
      if (state.isPracticeRound) {
        completePracticeRound();
      }
    });
  }

  if (btnAcceptReminderOffer) {
    btnAcceptReminderOffer.addEventListener('click', () => {
      state.dailyReminder = true;
      savePersistedSettings();
      syncSettingsUI();
      try {
        localStorage.setItem(STORAGE_KEYS.REMINDER_OFFERED, '1');
      } catch {
        // ignore
      }
      if (reminderOfferCard) reminderOfferCard.hidden = true;
      syncResultsLayoutFit();
      showArenaToast('Daily reminder turned on!', '#1c0a00');
    });
  }

  if (btnDismissReminderOffer) {
    btnDismissReminderOffer.addEventListener('click', () => {
      try {
        localStorage.setItem(STORAGE_KEYS.REMINDER_OFFERED, '1');
      } catch {
        // ignore
      }
      if (reminderOfferCard) reminderOfferCard.hidden = true;
      syncResultsLayoutFit();
    });
  }

  btnChangeConfig.addEventListener('click', () => {
    navigateToScreen('home');
  });

  btnMenu.addEventListener('click', () => {
    navigateToScreen('home');
  });

  btnReset.addEventListener('click', () => {
    sound.init();
    setModalOpen(infoModal, false);
    startGame({ daily: state.isDailyMode, skipTutorial: true });
    showArenaToast('Round Reset!', '#1c0a00');
  });

  let prevStatusBeforeInfo = 'menu';
  btnInfo.addEventListener('click', () => {
    if (infoModal.classList.contains('active')) {
      btnCloseInfo.click();
      return;
    }
    prevStatusBeforeInfo = state.status;
    if (state.status === 'playing') {
      state.status = 'paused';
      state.draggingNode = null;
      extractionFrame.classList.remove('dragging-active');
      setModalOpen(infoModal, true);
    } else {
      navigateToScreen('help');
    }
  });

  btnCloseInfo.addEventListener('click', () => {
    setModalOpen(infoModal, false);
    if (returnToResultsOnClose) {
      returnToResultsOnClose = false;
      document.body.classList.add('results-active');
      setModalOpen(resultsModal, true);
    } else if (prevStatusBeforeInfo === 'playing' && state.status === 'paused') {
      state.status = 'playing';
      document.body.classList.add('playing-active');
      state.lastFrameTime = performance.now();
    } else {
      navigateToScreen('home');
    }
  });

  btnHint.addEventListener('click', () => {
    if (state.status !== 'playing') return;
    state.hintsUsed += 1;
    state.hintPulseTimer = 1.5;
    showArenaToast(`Locating #${state.nextTarget}...`, '#1c0a00');
  });

  btnSound.addEventListener('click', () => {
    sound.enabled = !sound.enabled;
    savePersistedSettings();
    syncSettingsUI();
  });

  if (btnPauseRound) {
    btnPauseRound.addEventListener('click', () => {
      if (state.status === 'playing') {
        openPauseMenu();
      } else if (state.status === 'paused' && pauseMenuOverlay && !pauseMenuOverlay.hidden) {
        closePauseMenu({ resume: true });
      }
    });
  }

  if (btnPauseResume) {
    btnPauseResume.addEventListener('click', () => {
      closePauseMenu({ resume: true });
    });
  }

  if (btnPauseLocate) {
    btnPauseLocate.addEventListener('click', () => {
      closePauseMenu({ resume: true });
      btnHint.click();
    });
  }

  if (btnPauseSound) {
    btnPauseSound.addEventListener('click', () => {
      btnSound.click();
    });
  }

  if (btnPauseInfo) {
    btnPauseInfo.addEventListener('click', () => {
      if (pauseMenuOverlay) pauseMenuOverlay.hidden = true;
      prevStatusBeforeInfo = 'playing';
      setModalOpen(infoModal, true);
    });
  }

  if (btnPauseReset) {
    btnPauseReset.addEventListener('click', () => {
      closePauseMenu({ resume: false });
      btnReset.click();
    });
  }

  if (btnPauseHome) {
    btnPauseHome.addEventListener('click', () => {
      closePauseMenu({ resume: false });
      navigateToScreen('home');
    });
  }

  window.addEventListener('keydown', (e) => {
    const tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      if (e.key === 'Escape' && registerModal && registerModal.classList.contains('active')) {
        btnCancelRegister.click();
      }
      return;
    }

    if (e.key === 'h' || e.key === 'H') {
      btnHint.click();
    } else if (e.key === 'p' || e.key === 'P') {
      if (btnPauseRound && (state.status === 'playing' || state.status === 'paused')) {
        btnPauseRound.click();
      }
    } else if (e.key === 'm' || e.key === 'M') {
      btnSound.click();
    } else if (e.key === 'r' || e.key === 'R') {
      btnReset.click();
    } else if (e.key === 'i' || e.key === 'I') {
      btnInfo.click();
    } else if (e.key === 'Escape') {
      if (registerModal && registerModal.classList.contains('active')) {
        btnCancelRegister.click();
      } else if (trajectoryModal && trajectoryModal.classList.contains('active')) {
        setModalOpen(trajectoryModal, false);
      } else if (themeModal && themeModal.classList.contains('active')) {
        setModalOpen(themeModal, false);
      } else if (leaderboardModal && leaderboardModal.classList.contains('active')) {
        btnCloseLeaderboard.click();
      } else if (levelSelectModal && levelSelectModal.classList.contains('active')) {
        btnCloseLevelSelect.click();
      } else if (settingsModal && settingsModal.classList.contains('active')) {
        btnCloseSettings.click();
      } else if (statisticsModal && statisticsModal.classList.contains('active')) {
        btnCloseStatistics.click();
      } else if (achievementsModal && achievementsModal.classList.contains('active')) {
        btnCloseAchievements.click();
      } else if (infoModal.classList.contains('active')) {
        btnCloseInfo.click();
      } else if (pauseMenuOverlay && !pauseMenuOverlay.hidden) {
        closePauseMenu({ resume: true });
      } else if (state.status === 'playing' || state.status === 'paused') {
        openPauseMenu();
      }
    }
  });

  // --- iOS PWA Installation Prompt ---
  const IOS_INSTALL_DISMISSED_KEY = 'brainsweep_ios_install_dismissed_v1';

  function initIosInstallPrompt() {
    const iosBanner = document.getElementById('iosInstallBanner');
    const btnCloseIos = document.getElementById('btnCloseIosBanner');
    if (!iosBanner || state.isEmbedMode) return;

    // 1. Check if user previously dismissed the prompt
    try {
      if (localStorage.getItem(IOS_INSTALL_DISMISSED_KEY) === 'true') {
        return;
      }
    } catch {
      // ignore storage errors
    }

    // 2. Detect iOS device (iPhone, iPad, iPod, including iPadOS 13+ desktop-class Safari)
    const ua = window.navigator.userAgent || '';
    const isIOS =
      (/iPad|iPhone|iPod/.test(ua) && !window.MSStream) ||
      (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);

    // 3. Detect if app is NOT running in standalone mode
    const isStandalone =
      window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);

    if (isIOS && !isStandalone) {
      iosBanner.hidden = false;
    }

    if (btnCloseIos) {
      btnCloseIos.addEventListener('click', () => {
        iosBanner.hidden = true;
        try {
          localStorage.setItem(IOS_INSTALL_DISMISSED_KEY, 'true');
        } catch {
          // ignore storage errors
        }
      });
    }
  }

  // --- Global Leaderboard (Today / Week / All-Time Best) & Smart Player Registration ---
  const registerModal = document.getElementById('registerModal');
  const registerForm = document.getElementById('registerForm');
  const regUsernameInput = document.getElementById('regUsername');
  const regEmailInput = document.getElementById('regEmail');
  const regMarketingOptIn = document.getElementById('regMarketingOptIn');
  const regErrorMsg = document.getElementById('regErrorMsg');
  const btnCancelRegister = document.getElementById('btnCancelRegister');
  const btnSubmitRegisterText = document.getElementById('btnSubmitRegisterText');

  const leaderboardModal = document.getElementById('leaderboardModal');
  const leaderboardBoardTabs = document.getElementById('leaderboardBoardTabs');
  const leaderboardTabs = document.getElementById('leaderboardTabs');
  const leaderboardTableBody = document.getElementById('leaderboardTableBody');
  const lbUserIndicator = document.getElementById('lbUserIndicator');
  const btnCloseLeaderboard = document.getElementById('btnCloseLeaderboard');
  const btnRefreshLeaderboard = document.getElementById('btnRefreshLeaderboard');
  const btnLbChangeUser = document.getElementById('btnLbChangeUser');

  const btnLeaderboardHome = document.getElementById('btnLeaderboardHome');
  const btnLeaderboardResults = document.getElementById('btnLeaderboardResults');
  const btnChangeUser = document.getElementById('btnChangeUser');
  const btnResultsChangeUser = document.getElementById('btnResultsChangeUser');
  const btnSetupMenuIcon = document.getElementById('btnSetupMenuIcon');
  const btnResultsMenuIcon = document.getElementById('btnResultsMenuIcon');
  const currentPlayerNameEl = document.getElementById('currentPlayerName');
  const resultsPlayerNameEl = document.getElementById('resultsPlayerName');

  let activeLeaderboardTab = 'easy';
  let activeLeaderboardBoard = 'alltime'; // 'today' | 'week' | 'alltime'
  let pendingPostRegistrationCallback = null;
  let pendingCancelRegistrationCallback = null;
  let pendingScorePayload = null;

  function getSavedUser() {
    try {
      const raw = localStorage.getItem(USER_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.username && parsed.email) {
        return {
          username: String(parsed.username).trim(),
          email: String(parsed.email).trim().toLowerCase(),
          marketingOptIn: Boolean(parsed.marketingOptIn),
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  function saveUserToLocalStorage(username, email, marketingOptIn = false) {
    const cleanUser = {
      username: String(username).trim(),
      email: String(email).trim().toLowerCase(),
      marketingOptIn: Boolean(marketingOptIn),
    };
    try {
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(cleanUser));
    } catch {
      // ignore storage errors
    }
    syncPlayerProfileUI();
    return cleanUser;
  }

  function syncPlayerProfileUI() {
    const user = getSavedUser();
    const displayName = user ? user.username : 'GUEST';
    if (currentPlayerNameEl) {
      currentPlayerNameEl.textContent = displayName;
    }
    if (resultsPlayerNameEl) {
      resultsPlayerNameEl.textContent = displayName;
    }
    if (lbUserIndicator) {
      lbUserIndicator.textContent = user ? `Playing as: ${user.username}` : 'Playing as: Guest';
    }
  }

  // Local leaderboard mirror helpers imported from ./leaderboard.js

  function applyBackendTotalToUI(diff, newTotal) {
    if (!Number.isFinite(newTotal)) return;
    try {
      const scores = loadHighScores();
      if (scores[diff]) {
        scores[diff].total = newTotal;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(scores));
        updateHighScoreBadges();
      }
      const diffStats = loadDifficultyStats(diff);
      if (diffStats && newTotal > (Number(diffStats.totalScore) || 0)) {
        diffStats.totalScore = newTotal;
        saveDifficultyStats(diff, diffStats);
      }
    } catch {
      // ignore
    }
  }

  // fetchWithTimeout and getOrCreatePlayerId imported from ./leaderboard.js and ./storage.js

  // Send POST request to Google Apps Script Web App
  async function postScoreToBackend({
    username,
    email,
    difficulty,
    sessionScore,
    timeTakenMs = 60000,
    isDaily = false,
    roundId = '',
    marketingOptIn = false,
    action = 'submit',
  }) {
    const cleanSessionScore = Math.max(0, parseInt(sessionScore, 10) || 0);
    const cleanTimeMs = Math.max(100, Math.min(60000, parseInt(timeTakenMs, 10) || 60000));

    if (!isApiUrlConfigured()) {
      return upsertLocalLeaderboardMirror({
        username,
        email,
        difficulty,
        sessionScore: cleanSessionScore,
        timeTakenMs: cleanTimeMs,
        isDaily,
      });
    }

    const apiUrl = getLeaderboardApiUrl();
    const response = await fetchWithTimeout(
      apiUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
        },
        body: JSON.stringify({
          action,
          username: username.trim(),
          nickname: username.trim(),
          playerId: getOrCreatePlayerId(),
          email: email ? email.trim().toLowerCase() : '',
          difficulty: isDaily ? `daily_${difficulty || 'easy'}` : difficulty || 'easy',
          isDaily: Boolean(isDaily),
          sessionScore: cleanSessionScore,
          score: cleanSessionScore,
          timeMs: cleanTimeMs,
          timeTakenMs: cleanTimeMs,
          roundId: roundId || createRoundId(),
          marketingOptIn: Boolean(marketingOptIn),
        }),
      },
      8000
    );

    const data = await response.json();
    if (data && (data.status === 'ok' || data.ok === true)) {
      const backendTotal =
        data.newTotal !== undefined
          ? parseInt(data.newTotal, 10)
          : data.bestScore !== undefined
            ? parseInt(data.bestScore, 10)
            : undefined;

      const mirrorResult = upsertLocalLeaderboardMirror({
        username,
        email,
        difficulty,
        sessionScore: cleanSessionScore,
        timeTakenMs: cleanTimeMs,
        isDaily,
        exactTotal: backendTotal,
      });
      if (data.newTotal === undefined) {
        data.newTotal = mirrorResult.newTotal;
      }
    }
    return data;
  }

  // Fetch Top 50 for a board & difficulty tab: try first-party /api/leaderboard first, fallback to Apps Script
  async function fetchLeaderboardEntries(board, difficulty) {
    const apiBase =
      typeof getAppConfig().apiBase === 'string' ? getAppConfig().apiBase.replace(/\/$/, '') : '';
    if (board === 'today' || board === 'alltime') {
      try {
        const usePub = Boolean(state.embedPub && state.entitlement && state.entitlement.features && state.entitlement.features.leaderboards);
        const scope = usePub ? 'publisher' : board === 'today' ? 'daily' : 'global';
        const params = new URLSearchParams({
          scope,
          difficulty,
          limit: '50',
        });
        if (usePub) params.set('pub', state.embedPub);
        const res = await fetchWithTimeout(`${apiBase}/api/leaderboard?${params.toString()}`, { method: 'GET' }, 5000);
        if (res.ok) {
          const json = await res.json();
          if (json && Array.isArray(json.entries) && json.entries.length > 0) {
            return json.entries;
          }
        }
      } catch {
        // Fallback to Apps Script / local mirror below
      }
    }

    if (!isApiUrlConfigured()) {
      return getLocalTop50ForBoard(board, difficulty);
    }

    // Phase 3.2: Strictly separate daily_* from normal difficulties
    const queryDifficulty = board === 'today' ? `daily_${difficulty}` : difficulty;
    const apiUrl = getLeaderboardApiUrl();
    const sep = apiUrl.includes('?') ? '&' : '?';
    const url = `${apiUrl}${sep}board=${encodeURIComponent(board)}&difficulty=${encodeURIComponent(queryDifficulty)}`;
    const response = await fetchWithTimeout(url, { method: 'GET' }, 8000);
    const data = await response.json();

    if (data && (data.status === 'ok' || data.ok === true) && Array.isArray(data.entries)) {
      return data.entries;
    }
    throw new Error((data && data.message) || 'Failed to load leaderboard');
  }

  function showRegistrationError(msg) {
    if (!regErrorMsg) return;
    regErrorMsg.textContent = msg;
    regErrorMsg.hidden = false;
  }

  function clearRegistrationError() {
    if (!regErrorMsg) return;
    regErrorMsg.textContent = '';
    regErrorMsg.hidden = true;
  }

  function openRegistrationModal({ prefill = true, onComplete = null, onCancel = null } = {}) {
    if (!registerModal) return;
    clearRegistrationError();
    pendingPostRegistrationCallback = onComplete;
    pendingCancelRegistrationCallback = onCancel;

    const existing = getSavedUser();
    if (prefill && existing) {
      regUsernameInput.value = existing.username;
      regEmailInput.value = existing.email;
      if (regMarketingOptIn) regMarketingOptIn.checked = Boolean(existing.marketingOptIn);
    } else {
      regUsernameInput.value = '';
      regEmailInput.value = '';
      if (regMarketingOptIn) regMarketingOptIn.checked = false;
    }

    setModalOpen(registerModal, true);
    setTimeout(() => regUsernameInput.focus(), 60);
  }

  function closeRegistrationModal() {
    if (!registerModal) return;
    setModalOpen(registerModal, false);
    clearRegistrationError();
  }

  function renderLeaderboardSkeleton() {
    if (!leaderboardTableBody) return;
    leaderboardTableBody.innerHTML = Array.from({ length: 5 })
      .map(
        () =>
          '<tr class="lb-skeleton-row"><td colspan="5"><div class="lb-skeleton-bar"></div></td></tr>'
      )
      .join('');
  }

  function renderLeaderboardRows(entries) {
    if (!leaderboardTableBody) return;
    leaderboardTableBody.innerHTML = '';

    if (!entries || entries.length === 0) {
      const emptyMsg =
        activeLeaderboardBoard === 'today'
          ? 'No Daily Sweep scores today yet. Play ⚡ DAILY SWEEP from Home to be #1!'
          : 'No scores recorded for this difficulty yet. Be #1!';
      leaderboardTableBody.innerHTML = `<tr><td colspan="5" class="lb-status-cell">${emptyMsg}</td></tr>`;
      return;
    }

    const currentUser = getSavedUser();
    const currentUsernameLower = currentUser ? currentUser.username.toLowerCase() : '';

    entries.slice(0, 50).forEach((item, index) => {
      const pos = item.position || index + 1;
      const tr = document.createElement('tr');

      if (pos <= 3) {
        tr.classList.add(`rank-${pos}`);
      }
      if (
        currentUsernameLower &&
        String(item.username || '').trim().toLowerCase() === currentUsernameLower
      ) {
        tr.classList.add('is-current-user');
      }

      const tdPos = document.createElement('td');
      tdPos.className = 'col-pos';
      tdPos.textContent = `#${pos}`;

      const tdName = document.createElement('td');
      tdName.className = 'col-name';
      tdName.textContent = String(item.username || 'Anonymous');

      const tdPts = document.createElement('td');
      tdPts.className = 'col-pts';
      tdPts.textContent = String(item.score ?? 0);

      const tdFound = document.createElement('td');
      tdFound.className = 'col-found';
      const foundVal = item.foundCount !== undefined && item.foundCount !== null ? item.foundCount : null;
      tdFound.textContent = foundVal !== null ? String(foundVal) : '—';

      const tdTime = document.createElement('td');
      tdTime.className = 'col-time';
      const timeMs = Number(item.timeMs);
      tdTime.textContent = Number.isFinite(timeMs) && timeMs > 0 ? `${(timeMs / 1000).toFixed(1)}s` : '—';

      tr.appendChild(tdPos);
      tr.appendChild(tdName);
      tr.appendChild(tdPts);
      tr.appendChild(tdFound);
      tr.appendChild(tdTime);
      leaderboardTableBody.appendChild(tr);
    });
  }

  let pendingSubmissionPromise = null;

  async function loadLeaderboardTab(difficulty = activeLeaderboardTab, board = activeLeaderboardBoard) {
    activeLeaderboardTab = difficulty;
    activeLeaderboardBoard = board;

    if (leaderboardBoardTabs) {
      leaderboardBoardTabs.querySelectorAll('.lb-board-tab').forEach((btn) => {
        const isMatch = btn.dataset.lbBoard === board;
        btn.classList.toggle('active', isMatch);
        btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
      });
    }

    if (leaderboardTabs) {
      leaderboardTabs.querySelectorAll('.lb-tab').forEach((btn) => {
        const isMatch = btn.dataset.lbDiff === difficulty;
        btn.classList.toggle('active', isMatch);
        btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
      });
    }

    renderLeaderboardSkeleton();

    // Wait briefly if a just-finished round score submission is still in flight
    if (pendingSubmissionPromise) {
      try {
        await Promise.race([
          pendingSubmissionPromise,
          new Promise((resolve) => setTimeout(resolve, 3500)),
        ]);
      } catch {
        // ignore submission wait error
      }
    }

    try {
      const entries = await fetchLeaderboardEntries(board, difficulty);
      renderLeaderboardRows(entries);
    } catch {
      const fallbackEntries = getLocalTop50ForBoard(board, difficulty);
      renderLeaderboardRows(fallbackEntries);
    }
  }

  function openLeaderboardModal(defaultDiff = state.difficulty, defaultBoard = activeLeaderboardBoard) {
    syncPlayerProfileUI();
    setModalOpen(leaderboardModal, true);
    loadLeaderboardTab(defaultDiff || 'easy', defaultBoard || 'alltime');
  }

  function handleGameEndLeaderboardSubmission({
    difficulty,
    sessionScore,
    foundCount,
    targetCount,
    timeTakenMs,
    isDaily,
    isDailyPractice,
    roundId,
    isNewPersonalBest,
  }) {
    // Do not submit 0-score rounds or repeat daily practice attempts
    if (sessionScore <= 0 || isDailyPractice) {
      return;
    }

    const user = getSavedUser();
    if (user) {
      const subPromise = postScoreToBackend({
        username: user.username,
        email: user.email,
        difficulty,
        sessionScore,
        foundCount,
        timeTakenMs,
        isDaily,
        roundId,
        marketingOptIn: user.marketingOptIn,
        action: 'submit_score',
      })
        .then((res) => {
          if (res && res.status === 'ok' && res.newTotal !== undefined) {
            applyBackendTotalToUI(difficulty, Number(res.newTotal));
          }
        })
        .catch(() => {
          // Ensure local mirror still captures the round if offline/timeout
          upsertLocalLeaderboardMirror({
            username: user.username,
            email: user.email,
            difficulty,
            sessionScore,
            foundCount,
            timeTakenMs,
            isDaily,
          });
        })
        .finally(() => {
          if (pendingSubmissionPromise === subPromise) {
            pendingSubmissionPromise = null;
          }
        });
      pendingSubmissionPromise = subPromise;
    } else if (!state.isEmbedMode) {
      // Phase 6.7 Smart Registration Timing:
      // Never prompt on 0 score. Only prompt when >= 50% targets cleared OR new personal best.
      const meetsHalfTargets = sessionScore >= Math.ceil((targetCount || 12) * 0.5);
      if (meetsHalfTargets || isNewPersonalBest) {
        pendingScorePayload = {
          difficulty,
          sessionScore,
          timeTakenMs,
          isDaily,
          roundId,
        };
        openRegistrationModal({
          prefill: false,
          onComplete: () => {
            pendingScorePayload = null;
          },
        });
      }
    }
  }

  if (registerForm) {
    registerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearRegistrationError();

      const username = (regUsernameInput.value || '').trim();
      const email = (regEmailInput.value || '').trim().toLowerCase();
      const marketingOptIn = Boolean(regMarketingOptIn && regMarketingOptIn.checked);

      if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
        showRegistrationError('Username must be 3–16 characters (letters, numbers, or underscore).');
        return;
      }

      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!email || !emailRegex.test(email)) {
        showRegistrationError('Please enter a valid email address.');
        return;
      }

      const prevBtnText = btnSubmitRegisterText ? btnSubmitRegisterText.textContent : 'SAVE SCORE';
      if (btnSubmitRegisterText) {
        btnSubmitRegisterText.textContent = 'VERIFYING...';
      }

      const diffToSubmit = pendingScorePayload ? pendingScorePayload.difficulty : state.difficulty;
      const sessionScoreToSubmit = pendingScorePayload ? pendingScorePayload.sessionScore : 0;
      const timeTakenMsToSubmit = pendingScorePayload ? pendingScorePayload.timeTakenMs : 60000;
      const isDailyToSubmit = pendingScorePayload ? pendingScorePayload.isDaily : false;
      const roundIdToSubmit = pendingScorePayload ? pendingScorePayload.roundId : createRoundId();

      try {
        const result = await postScoreToBackend({
          username,
          email,
          difficulty: diffToSubmit,
          sessionScore: sessionScoreToSubmit,
          timeTakenMs: timeTakenMsToSubmit,
          isDaily: isDailyToSubmit,
          roundId: roundIdToSubmit,
          marketingOptIn,
          action: 'register',
        });

        if (
          result &&
          (result.code === 'USERNAME_TAKEN' ||
            (result.status === 'error' &&
              String(result.message || '').toLowerCase().includes('already taken')))
        ) {
          showRegistrationError('Username already taken. Please choose another.');
          return;
        }

        if (result && result.status === 'error') {
          showRegistrationError(result.message || 'Registration failed. Please try again.');
          return;
        }

        if (result && result.newTotal !== undefined) {
          applyBackendTotalToUI(diffToSubmit, Number(result.newTotal));
        }

        saveUserToLocalStorage(username, email, marketingOptIn);
        trackEvent('leaderboard_register', { marketing_opt_in: marketingOptIn });
        pendingScorePayload = null;
        pendingCancelRegistrationCallback = null;
        closeRegistrationModal();

        if (typeof pendingPostRegistrationCallback === 'function') {
          const cb = pendingPostRegistrationCallback;
          pendingPostRegistrationCallback = null;
          cb();
        }
      } catch {
        const localCheck = upsertLocalLeaderboardMirror({
          username,
          email,
          difficulty: diffToSubmit,
          sessionScore: sessionScoreToSubmit,
          timeTakenMs: timeTakenMsToSubmit,
          isDaily: isDailyToSubmit,
        });
        if (localCheck.code === 'USERNAME_TAKEN') {
          showRegistrationError('Username already taken. Please choose another.');
          return;
        }
        if (localCheck.newTotal !== undefined) {
          applyBackendTotalToUI(diffToSubmit, Number(localCheck.newTotal));
        }
        saveUserToLocalStorage(username, email, marketingOptIn);
        trackEvent('leaderboard_register', { marketing_opt_in: marketingOptIn });
        pendingScorePayload = null;
        pendingCancelRegistrationCallback = null;
        closeRegistrationModal();
        if (typeof pendingPostRegistrationCallback === 'function') {
          const cb = pendingPostRegistrationCallback;
          pendingPostRegistrationCallback = null;
          cb();
        }
      } finally {
        if (btnSubmitRegisterText) {
          btnSubmitRegisterText.textContent = prevBtnText;
        }
      }
    });
  }

  if (btnCancelRegister) {
    btnCancelRegister.addEventListener('click', () => {
      const cancelCb = pendingCancelRegistrationCallback;
      pendingCancelRegistrationCallback = null;
      pendingPostRegistrationCallback = null;
      pendingScorePayload = null;
      closeRegistrationModal();
      if (typeof cancelCb === 'function') {
        cancelCb();
      }
    });
  }

  if (btnLeaderboardHome) {
    btnLeaderboardHome.addEventListener('click', () => {
      openLeaderboardModal(state.difficulty);
    });
  }

  if (btnLeaderboardResults) {
    btnLeaderboardResults.addEventListener('click', () => {
      returnToResultsOnClose = true;
      setModalOpen(resultsModal, false);
      openLeaderboardModal(state.difficulty, state.isDailyMode ? 'today' : activeLeaderboardBoard);
    });
  }

  if (btnChangeUser) {
    btnChangeUser.addEventListener('click', () => {
      openRegistrationModal({ prefill: true });
    });
  }

  if (btnResultsChangeUser) {
    btnResultsChangeUser.addEventListener('click', () => {
      openRegistrationModal({ prefill: true });
    });
  }

  if (btnSetupMenuIcon) {
    btnSetupMenuIcon.addEventListener('click', () => {
      btnInfo.click();
    });
  }

  if (btnResultsMenuIcon) {
    btnResultsMenuIcon.addEventListener('click', () => {
      returnToResultsOnClose = true;
      setModalOpen(resultsModal, false);
      syncSettingsUI();
      if (settingsModal) {
        setModalOpen(settingsModal, true);
      }
    });
  }

  if (btnLbChangeUser) {
    btnLbChangeUser.addEventListener('click', () => {
      const tabToRestore = activeLeaderboardTab;
      const boardToRestore = activeLeaderboardBoard;
      setModalOpen(leaderboardModal, false);
      openRegistrationModal({
        prefill: true,
        onComplete: () => openLeaderboardModal(tabToRestore, boardToRestore),
        onCancel: () => {
          syncPlayerProfileUI();
          setModalOpen(leaderboardModal, true);
        },
      });
    });
  }

  if (btnCloseLeaderboard) {
    btnCloseLeaderboard.addEventListener('click', () => {
      if (returnToResultsOnClose) {
        returnToResultsOnClose = false;
        setModalOpen(leaderboardModal, false);
        document.body.classList.add('results-active');
        setModalOpen(resultsModal, true);
      } else {
        navigateToScreen('home');
      }
    });
  }

  if (btnRefreshLeaderboard) {
    btnRefreshLeaderboard.addEventListener('click', () => {
      loadLeaderboardTab(activeLeaderboardTab, activeLeaderboardBoard);
    });
  }

  if (leaderboardBoardTabs) {
    leaderboardBoardTabs.addEventListener('click', (e) => {
      const tab = e.target.closest('.lb-board-tab');
      if (!tab) return;
      loadLeaderboardTab(activeLeaderboardTab, tab.dataset.lbBoard);
    });
  }

  if (leaderboardTabs) {
    leaderboardTabs.addEventListener('click', (e) => {
      const tab = e.target.closest('.lb-tab');
      if (!tab) return;
      loadLeaderboardTab(tab.dataset.lbDiff, activeLeaderboardBoard);
    });
  }

  // --- B2B Embed Mode (?embed=true), Sanitized Sponsor Params & Consent Banner ---
  const COOKIE_CONSENT_STORAGE_KEY = STORAGE_KEYS.COOKIE_CONSENT;

  function applyEmbedUrlParams() {
    applyEmbedUrlParamsModule({
      state,
      DIFFICULTIES,
      PATTERN_LABELS,
      COLOR_THEMES,
      applyColorTheme,
      closeAllOverlayModals,
      getAppConfig,
      trackEvent,
      postEmbedEvent,
      elements: {
        embedSponsorBar,
        embedBrandLogoImg,
        embedSponsorTextEl,
        btnEmbedSponsorCta,
        embedSponsorCtaText,
        unlicensedEmbedOverlay,
        unlicensedSiteLink,
      },
    });
  }

  function initCookieConsentBanner() {
    const banner = document.getElementById('cookieConsentBanner');
    const btnAccept = document.getElementById('btnAcceptCookies');
    const btnDecline = document.getElementById('btnDeclineCookies');
    if (!banner || !btnAccept) return;

    // Never show consent banner in embed mode (Phase 2 & 5.2)
    if (state.isEmbedMode) {
      banner.hidden = true;
      return;
    }

    let consentVal = '';
    try {
      consentVal = localStorage.getItem(COOKIE_CONSENT_STORAGE_KEY) || '';
    } catch {
      consentVal = '';
    }

    if (consentVal === 'accepted') {
      if (
        window.BrainSweepAnalytics &&
        typeof window.BrainSweepAnalytics.enableAfterConsent === 'function'
      ) {
        window.BrainSweepAnalytics.enableAfterConsent();
      }
    } else if (consentVal !== 'declined') {
      banner.hidden = false;
    }

    btnAccept.addEventListener('click', () => {
      banner.hidden = true;
      try {
        localStorage.setItem(COOKIE_CONSENT_STORAGE_KEY, 'accepted');
      } catch {
        // ignore storage errors
      }
      if (
        window.BrainSweepAnalytics &&
        typeof window.BrainSweepAnalytics.enableAfterConsent === 'function'
      ) {
        window.BrainSweepAnalytics.enableAfterConsent();
      }
    });

    if (btnDecline) {
      btnDecline.addEventListener('click', () => {
        banner.hidden = true;
        try {
          localStorage.setItem(COOKIE_CONSENT_STORAGE_KEY, 'declined');
        } catch {
          // ignore storage errors
        }
      });
    }
  }

  // --- Hamburger Menu & Single-Page Statistics Architecture (stats_easy, stats_medium, stats_hard) ---
  const STATS_DIFF_ORDER = ['easy', 'medium', 'hard'];
  let viewDifficulty = 'easy';

  const btnHamburgerMenu = document.getElementById('btnHamburgerMenu');
  const hamburgerDropdown = document.getElementById('hamburgerDropdown');
  const hamburgerMenuWrap = document.getElementById('hamburgerMenuWrap');
  const btnOpenStatistics = document.getElementById('btnOpenStatistics');

  const statisticsModal = document.getElementById('statisticsModal');
  const statisticsCard = document.getElementById('statisticsCard');
  const btnCloseStatistics = document.getElementById('btnCloseStatistics');
  const btnStatsPrevDiff = document.getElementById('btnStatsPrevDiff');
  const btnStatsNextDiff = document.getElementById('btnStatsNextDiff');
  const statsDifficultyTitle = document.getElementById('statsDifficultyTitle');

  function getStatsStorageKey(diff) {
    const cleanDiff = DIFFICULTIES[diff] ? diff : 'easy';
    return `stats_${cleanDiff}`;
  }

  function createDefaultDifficultyStats(diff) {
    const cfg = DIFFICULTIES[diff] || DIFFICULTIES.easy;
    // Seed from existing high score record if player has prior games before stats tracking
    const legacyScores = loadHighScores();
    const legacy = legacyScores[diff];
    const seedTotal = legacy ? parseInt(legacy.total, 10) || legacy.extracted || 0 : 0;
    const seedLast = legacy ? parseInt(legacy.extracted, 10) || 0 : 0;

    return {
      hasPlayed: seedTotal > 0,
      lastSessionScore: seedLast,
      lastTargetTotal: cfg.targetCount,
      lastPaceSec:
        legacy && seedLast > 0 && legacy.time > 0
          ? Number((Number(legacy.time) / seedLast).toFixed(2))
          : null,
      totalScore: seedTotal,
      gamesPlayed: seedTotal > 0 ? Math.max(1, Math.ceil(seedTotal / cfg.targetCount)) : 0,
      perfectRuns: seedLast >= cfg.targetCount ? 1 : 0,
      totalNumbersExtracted: seedTotal,
      totalTargetsAvailable:
        seedTotal > 0
          ? Math.max(cfg.targetCount, Math.ceil(seedTotal / cfg.targetCount) * cfg.targetCount)
          : 0,
      fastestPerfectTimeRemainingSec:
        seedLast >= cfg.targetCount && legacy && legacy.time < cfg.durationSec
          ? Number(Math.max(0, cfg.durationSec - Number(legacy.time)).toFixed(1))
          : null,
      totalTimePlayedSec:
        seedTotal > 0 && legacy && legacy.time
          ? Number(
              (
                Math.max(1, Math.ceil(seedTotal / cfg.targetCount)) * Number(legacy.time)
              ).toFixed(1)
            )
          : 0,
    };
  }

  function loadDifficultyStats(diff) {
    const cleanDiff = DIFFICULTIES[diff] ? diff : 'easy';
    const key = getStatsStorageKey(cleanDiff);
    try {
      const raw = localStorage.getItem(key);
      if (!raw) {
        return createDefaultDifficultyStats(cleanDiff);
      }
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') {
        return createDefaultDifficultyStats(cleanDiff);
      }
      return {
        ...createDefaultDifficultyStats(cleanDiff),
        ...parsed,
      };
    } catch {
      return createDefaultDifficultyStats(cleanDiff);
    }
  }

  function saveDifficultyStats(diff, statsObj) {
    const cleanDiff = DIFFICULTIES[diff] ? diff : 'easy';
    const key = getStatsStorageKey(cleanDiff);
    try {
      localStorage.setItem(key, JSON.stringify(statsObj));
    } catch {
      // ignore storage errors
    }
  }

  function recordGameStatistics(
    diff,
    sessionScore,
    targetTotal,
    timeTaken,
    timeRemaining,
    completedAll
  ) {
    const cleanDiff = DIFFICULTIES[diff] ? diff : 'easy';
    const stats = loadDifficultyStats(cleanDiff);
    const cleanScore = Math.max(0, parseInt(sessionScore, 10) || 0);
    const cleanTargetTotal = Math.max(1, parseInt(targetTotal, 10) || DIFFICULTIES[cleanDiff].targetCount);
    const cleanTimeTaken = Math.max(0.1, Number(timeTaken) || 60);
    const cleanTimeRem = Math.max(0, Number(timeRemaining) || 0);

    stats.hasPlayed = true;
    stats.lastSessionScore = cleanScore;
    stats.lastTargetTotal = cleanTargetTotal;
    stats.lastPaceSec =
      cleanScore > 0 ? Number((cleanTimeTaken / cleanScore).toFixed(2)) : null;

    stats.totalScore = (Number(stats.totalScore) || 0) + cleanScore;
    stats.gamesPlayed = (Number(stats.gamesPlayed) || 0) + 1;
    if (completedAll) {
      stats.perfectRuns = (Number(stats.perfectRuns) || 0) + 1;
      const remRounded = Number(cleanTimeRem.toFixed(1));
      stats.fastestPerfectTimeRemainingSec =
        stats.fastestPerfectTimeRemainingSec === null ||
        stats.fastestPerfectTimeRemainingSec === undefined
          ? remRounded
          : Math.max(Number(stats.fastestPerfectTimeRemainingSec), remRounded);
    }

    stats.totalNumbersExtracted = (Number(stats.totalNumbersExtracted) || 0) + cleanScore;
    stats.totalTargetsAvailable = (Number(stats.totalTargetsAvailable) || 0) + cleanTargetTotal;
    stats.totalTimePlayedSec = Number(
      ((Number(stats.totalTimePlayedSec) || 0) + cleanTimeTaken).toFixed(1)
    );

    saveDifficultyStats(cleanDiff, stats);
  }

  function formatPlayDuration(totalSeconds) {
    const secNum = Math.max(0, Math.round(Number(totalSeconds) || 0));
    const hours = Math.floor(secNum / 3600);
    const minutes = Math.floor((secNum % 3600) / 60);
    const seconds = secNum % 60;

    if (hours > 0) {
      return seconds > 0 ? `${hours}h ${minutes}m ${seconds}s` : `${hours}h ${minutes}m`;
    }
    if (minutes > 0) {
      return `${minutes}m ${seconds}s`;
    }
    return `0m ${seconds}s`;
  }

  function renderStatisticsView(diff = viewDifficulty) {
    const cleanDiff = DIFFICULTIES[diff] ? diff : state.difficulty || 'easy';
    viewDifficulty = cleanDiff;
    const cfg = DIFFICULTIES[cleanDiff];
    const stats = loadDifficultyStats(cleanDiff);
    const diffIdx = STATS_DIFF_ORDER.indexOf(cleanDiff);

    if (statsDifficultyTitle) {
      statsDifficultyTitle.textContent = cfg.label.toUpperCase();
    }
    if (btnStatsPrevDiff) {
      btnStatsPrevDiff.disabled = diffIdx <= 0;
    }
    if (btnStatsNextDiff) {
      btnStatsNextDiff.disabled = diffIdx >= STATS_DIFF_ORDER.length - 1;
    }

    // Card 1: LAST GAME
    const elLastScore = document.getElementById('statLastSessionScore');
    const elLastRate = document.getElementById('statLastExtractionRate');
    const elLastPace = document.getElementById('statLastPace');

    const lastScore = Number(stats.lastSessionScore) || 0;
    const lastTargets = Number(stats.lastTargetTotal) || cfg.targetCount;
    if (elLastScore) {
      elLastScore.textContent = `${lastScore} ${lastScore === 1 ? 'point' : 'points'}`;
    }
    if (elLastRate) {
      elLastRate.textContent = `${lastScore} / ${lastTargets} targets`;
    }
    if (elLastPace) {
      elLastPace.textContent =
        stats.lastPaceSec !== null &&
        stats.lastPaceSec !== undefined &&
        Number(stats.lastPaceSec) > 0
          ? `${Number(stats.lastPaceSec).toFixed(1)}s`
          : '—';
    }

    // Card 2: YOUR STATS
    const elTotalScore = document.getElementById('statTotalScore');
    const elGamesPlayed = document.getElementById('statGamesPlayed');
    const elPerfectRuns = document.getElementById('statPerfectRuns');
    const elOverallRate = document.getElementById('statOverallExtractionRate');
    const elTotalExtracted = document.getElementById('statTotalExtracted');
    const elFastestPerfect = document.getElementById('statFastestPerfectRun');
    const elAvgPace = document.getElementById('statAveragePace');
    const elTotalTime = document.getElementById('statTotalTimePlayed');

    const totalScore = Number(stats.totalScore) || 0;
    const gamesPlayed = Number(stats.gamesPlayed) || 0;
    const perfectRuns = Number(stats.perfectRuns) || 0;
    const totalExtracted = Number(stats.totalNumbersExtracted) || 0;
    const totalAvailable = Number(stats.totalTargetsAvailable) || 0;
    const totalTimeSec = Number(stats.totalTimePlayedSec) || 0;

    const overallRatePct =
      totalAvailable > 0
        ? Math.min(100, Math.round((totalExtracted / totalAvailable) * 100))
        : 0;

    if (elTotalScore) elTotalScore.textContent = String(totalScore);
    if (elGamesPlayed) elGamesPlayed.textContent = String(gamesPlayed);
    if (elPerfectRuns) elPerfectRuns.textContent = String(perfectRuns);
    if (elOverallRate) elOverallRate.textContent = `${overallRatePct}%`;
    if (elTotalExtracted) elTotalExtracted.textContent = String(totalExtracted);

    if (elFastestPerfect) {
      elFastestPerfect.textContent =
        stats.fastestPerfectTimeRemainingSec !== null &&
        stats.fastestPerfectTimeRemainingSec !== undefined
          ? `Cleared with ${Number(stats.fastestPerfectTimeRemainingSec).toFixed(1)}s remaining`
          : '—';
    }

    if (elAvgPace) {
      elAvgPace.textContent =
        totalExtracted > 0 && totalTimeSec > 0
          ? `${(totalTimeSec / totalExtracted).toFixed(1)}s`
          : '—';
    }

    if (elTotalTime) {
      elTotalTime.textContent = formatPlayDuration(totalTimeSec);
    }
  }

  function closeHamburgerDropdown() {
    if (!hamburgerDropdown || !btnHamburgerMenu) return;
    hamburgerDropdown.hidden = true;
    btnHamburgerMenu.setAttribute('aria-expanded', 'false');
  }

  function toggleHamburgerDropdown() {
    if (!hamburgerDropdown || !btnHamburgerMenu) return;
    const willOpen = hamburgerDropdown.hidden;
    hamburgerDropdown.hidden = !willOpen;
    btnHamburgerMenu.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  }

  function openStatisticsModal() {
    closeHamburgerDropdown();
    // Default State: open Statistics on the difficulty the user is currently set to
    viewDifficulty = DIFFICULTIES[state.difficulty] ? state.difficulty : 'easy';
    renderStatisticsView(viewDifficulty);
    closeAllOverlayModals();
    if (statisticsModal) {
      setModalOpen(statisticsModal, true);
    }
  }

  if (btnHamburgerMenu) {
    btnHamburgerMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleHamburgerDropdown();
    });
  }

  if (btnOpenStatistics) {
    btnOpenStatistics.addEventListener('click', () => {
      openStatisticsModal();
    });
  }

  document.addEventListener('click', (e) => {
    if (
      hamburgerDropdown &&
      !hamburgerDropdown.hidden &&
      hamburgerMenuWrap &&
      !hamburgerMenuWrap.contains(e.target)
    ) {
      closeHamburgerDropdown();
    }
  });

  if (btnCloseStatistics) {
    btnCloseStatistics.addEventListener('click', () => {
      navigateToScreen('home');
    });
  }

  if (btnStatsPrevDiff) {
    btnStatsPrevDiff.addEventListener('click', () => {
      const idx = STATS_DIFF_ORDER.indexOf(viewDifficulty);
      if (idx > 0) {
        viewDifficulty = STATS_DIFF_ORDER[idx - 1];
        renderStatisticsView(viewDifficulty);
      }
    });
  }

  if (btnStatsNextDiff) {
    btnStatsNextDiff.addEventListener('click', () => {
      const idx = STATS_DIFF_ORDER.indexOf(viewDifficulty);
      if (idx !== -1 && idx < STATS_DIFF_ORDER.length - 1) {
        viewDifficulty = STATS_DIFF_ORDER[idx + 1];
        renderStatisticsView(viewDifficulty);
      }
    });
  }

  // Horizontal swipe gesture on Statistics card to switch between Easy, Medium, and Hard
  if (statisticsCard) {
    let touchStartX = null;
    let touchStartY = null;
    statisticsCard.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches && e.touches.length === 1) {
          touchStartX = e.touches[0].clientX;
          touchStartY = e.touches[0].clientY;
        }
      },
      { passive: true }
    );
    statisticsCard.addEventListener(
      'touchend',
      (e) => {
        if (touchStartX === null || !e.changedTouches || e.changedTouches.length === 0) return;
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        touchStartX = null;
        touchStartY = null;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          const idx = STATS_DIFF_ORDER.indexOf(viewDifficulty);
          if (dx < 0 && idx < STATS_DIFF_ORDER.length - 1) {
            viewDifficulty = STATS_DIFF_ORDER[idx + 1];
            renderStatisticsView(viewDifficulty);
          } else if (dx > 0 && idx > 0) {
            viewDifficulty = STATS_DIFF_ORDER[idx - 1];
            renderStatisticsView(viewDifficulty);
          }
        }
      },
      { passive: true }
    );
  }

  // --- Achievements System (15 Achievements + Progress Bars + Unlock Toasts) ---
  const btnOpenAchievements = document.getElementById('btnOpenAchievements');
  const achievementsModal = document.getElementById('achievementsModal');
  const btnCloseAchievements = document.getElementById('btnCloseAchievements');
  const achievementsList = document.getElementById('achievementsList');
  const achievementsCountBadge = document.getElementById('achievementsCountBadge');
  const achievementToast = document.getElementById('achievementToast');
  const achievementToastText = document.getElementById('achievementToastText');

  function buildAchievementContext(storedMeta) {
    const easyStats = loadDifficultyStats('easy');
    const medStats = loadDifficultyStats('medium');
    const hardStats = loadDifficultyStats('hard');
    const legacyScores = loadHighScores();

    const totalGames =
      (Number(easyStats.gamesPlayed) || 0) +
      (Number(medStats.gamesPlayed) || 0) +
      (Number(hardStats.gamesPlayed) || 0);

    const totalExtracted =
      (Number(easyStats.totalNumbersExtracted) || 0) +
      (Number(medStats.totalNumbersExtracted) || 0) +
      (Number(hardStats.totalNumbersExtracted) || 0);

    const easyBestSingle = Math.max(
      Number(easyStats.lastSessionScore) || 0,
      Number(legacyScores.easy && legacyScores.easy.extracted) || 0
    );
    const medBestSingle = Math.max(
      Number(medStats.lastSessionScore) || 0,
      Number(legacyScores.medium && legacyScores.medium.extracted) || 0
    );
    const hardBestSingle = Math.max(
      Number(hardStats.lastSessionScore) || 0,
      Number(legacyScores.hard && legacyScores.hard.extracted) || 0
    );

    const maxSingleRoundExtracted = Math.max(
      Number(storedMeta.maxSingleRoundExtracted) || 0,
      easyBestSingle,
      medBestSingle,
      hardBestSingle
    );

    const maxHardRoundExtracted = Math.max(
      Number(storedMeta.maxHardRoundExtracted) || 0,
      hardBestSingle
    );

    const bestTimeRemaining = Math.max(
      Number(easyStats.fastestPerfectTimeRemainingSec) || 0,
      Number(medStats.fastestPerfectTimeRemainingSec) || 0,
      Number(hardStats.fastestPerfectTimeRemainingSec) || 0
    );

    const streakData = loadDailyStreak();
    return {
      totalGames,
      totalExtracted,
      maxSingleRoundExtracted,
      maxHardRoundExtracted,
      bestTimeRemaining,
      easyPerfectRuns: Number(easyStats.perfectRuns) || 0,
      hardPerfectRuns: Number(hardStats.perfectRuns) || 0,
      bestMemoryModeScore: Number(storedMeta.bestMemoryModeScore) || 0,
      playedHybridChaos: Boolean(storedMeta.playedHybridChaos),
      longestDailyStreak: Math.max(Number(streakData.longest) || 0, getActiveStreakCount()),
    };
  }

  let achievementToastTimer = null;
  function showAchievementUnlockToast(newlyUnlockedTitles) {
    if (!achievementToast || !achievementToastText || !newlyUnlockedTitles.length) return;
    const label =
      newlyUnlockedTitles.length === 1
        ? `Achievement Unlocked: ${newlyUnlockedTitles[0]}`
        : `${newlyUnlockedTitles.length} Achievements Unlocked! (${newlyUnlockedTitles[0]})`;

    achievementToastText.textContent = label;
    achievementToast.hidden = false;

    if (achievementToastTimer) {
      clearTimeout(achievementToastTimer);
    }
    achievementToastTimer = setTimeout(() => {
      achievementToast.hidden = true;
    }, 3400);
  }

  function checkAchievements(sessionContext = null) {
    const stored = loadAchievementsStorage();

    if (sessionContext && typeof sessionContext === 'object') {
      const score = Math.max(0, parseInt(sessionContext.sessionScore, 10) || 0);
      if (score > stored.maxSingleRoundExtracted) {
        stored.maxSingleRoundExtracted = score;
      }
      if (sessionContext.difficulty === 'hard' && score > stored.maxHardRoundExtracted) {
        stored.maxHardRoundExtracted = score;
      }
      if (sessionContext.memoryMode && score > stored.bestMemoryModeScore) {
        stored.bestMemoryModeScore = score;
      }
      if (sessionContext.pattern === 'mixed') {
        stored.playedHybridChaos = true;
      }
    }

    const ctx = buildAchievementContext(stored);
    const newlyUnlocked = [];

    ACHIEVEMENTS_LIST.forEach((ach) => {
      const currentVal = ach.getCurrent(ctx);
      const isNowUnlocked = Boolean(stored.unlockedIds[ach.id]) || currentVal >= ach.target;
      if (isNowUnlocked && !stored.unlockedIds[ach.id]) {
        stored.unlockedIds[ach.id] = true;
        newlyUnlocked.push(ach.title);
      }
      ach.unlocked = isNowUnlocked;
    });

    saveAchievementsStorage(stored);

    if (sessionContext && sessionContext.notify && newlyUnlocked.length > 0) {
      showAchievementUnlockToast(newlyUnlocked);
    }

    renderAchievementsList();
    return newlyUnlocked;
  }

  function renderAchievementsList() {
    if (!achievementsList) return;
    const stored = loadAchievementsStorage();
    const ctx = buildAchievementContext(stored);

    let unlockedCount = 0;
    achievementsList.innerHTML = '';

    ACHIEVEMENTS_LIST.forEach((ach) => {
      const currentVal = ach.getCurrent(ctx);
      const isUnlocked = Boolean(stored.unlockedIds[ach.id]) || currentVal >= ach.target;
      ach.unlocked = isUnlocked;
      if (isUnlocked) unlockedCount += 1;

      const row = document.createElement('div');
      row.className = `achievement-row${isUnlocked ? '' : ' locked'}`;
      row.setAttribute('role', 'listitem');

      // Left Circular Icon + Padlock Overlay if Locked
      const iconCircle = document.createElement('div');
      iconCircle.className = 'achievement-icon-circle';

      const glyph = document.createElement('span');
      glyph.className = 'achievement-glyph';
      glyph.textContent = ach.icon;
      iconCircle.appendChild(glyph);

      if (!isUnlocked) {
        const lockOverlay = document.createElement('span');
        lockOverlay.className = 'achievement-lock-overlay';
        lockOverlay.setAttribute('aria-label', 'Locked');
        lockOverlay.innerHTML =
          '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
        iconCircle.appendChild(lockOverlay);
      }

      // Right Content: Title, Status Pill, Description & Progress Bar
      const content = document.createElement('div');
      content.className = 'achievement-content';

      const titleRow = document.createElement('div');
      titleRow.className = 'achievement-title-row';

      const titleEl = document.createElement('strong');
      titleEl.className = 'achievement-title';
      titleEl.textContent = ach.title;

      const statusTag = document.createElement('span');
      statusTag.className = 'achievement-status-tag';
      statusTag.textContent = isUnlocked ? 'UNLOCKED' : 'LOCKED';

      titleRow.appendChild(titleEl);
      titleRow.appendChild(statusTag);

      const descEl = document.createElement('p');
      descEl.className = 'achievement-desc';
      descEl.textContent = ach.description;

      content.appendChild(titleRow);
      content.appendChild(descEl);

      // Show progress bar inside locked achievements when applicable
      if (!isUnlocked && ach.showProgress && ach.target > 1) {
        const clampedCurrent = Math.max(0, Math.min(ach.target, Math.floor(currentVal)));
        const pct = Math.max(0, Math.min(100, Math.round((clampedCurrent / ach.target) * 100)));

        const progWrap = document.createElement('div');
        progWrap.className = 'achievement-progress-wrap';

        const progTrack = document.createElement('div');
        progTrack.className = 'achievement-progress-track';

        const progFill = document.createElement('div');
        progFill.className = 'achievement-progress-fill';
        progFill.style.width = `${pct}%`;
        progTrack.appendChild(progFill);

        const progText = document.createElement('span');
        progText.className = 'achievement-progress-text';
        progText.textContent = `${clampedCurrent} / ${ach.target}`;

        progWrap.appendChild(progTrack);
        progWrap.appendChild(progText);
        content.appendChild(progWrap);
      }

      row.appendChild(iconCircle);
      row.appendChild(content);
      achievementsList.appendChild(row);
    });

    if (achievementsCountBadge) {
      achievementsCountBadge.textContent = `UNLOCKED: ${unlockedCount} / ${ACHIEVEMENTS_LIST.length}`;
    }
  }

  function openAchievementsModal() {
    closeHamburgerDropdown();
    checkAchievements({ notify: false });
    closeAllOverlayModals();
    if (achievementsModal) {
      setModalOpen(achievementsModal, true);
    }
  }

  if (btnOpenAchievements) {
    btnOpenAchievements.addEventListener('click', () => {
      openAchievementsModal();
    });
  }

  if (btnCloseAchievements) {
    btnCloseAchievements.addEventListener('click', () => {
      navigateToScreen('home');
    });
  }

  function initEmbedAutoResize() {
    initEmbedAutoResizeModule({ state, postEmbedEvent });
  }

  function initEmbedHostCommands() {
    initEmbedHostCommandsModule({
      state,
      COLOR_THEMES,
      DIFFICULTIES,
      applyColorTheme,
      syncSettingsUI,
      pauseGameWithOverlay,
      hideArenaOverlays,
      prepareArenaWithTapOverlay,
      postEmbedEvent,
    });
  }

  // --- Initial Boot ---
  const currentYearText = String(new Date().getFullYear());
  document.querySelectorAll('[data-year]').forEach((el) => {
    el.textContent = currentYearText;
  });
  loadPersistedSettings();
  initHomeOptionsAccordion();
  applyEmbedUrlParams();
  initEmbedAutoResize();
  initEmbedHostCommands();
  syncPlayerProfileUI();
  initIosInstallPrompt();
  initCookieConsentBanner();
  syncNetworkModeUI();
  function syncDesktopSideRail() {
    const streakEl = document.getElementById('desktopSideStreak');
    const lbList = document.getElementById('desktopMiniLbList');
    if (streakEl) {
      const s = getActiveStreakCount();
      streakEl.textContent = `🔥 ${s}-day streak`;
    }
    if (lbList) {
      const top5 = getLocalTop50ForBoard('today', state.difficulty).slice(0, 5);
      lbList.innerHTML = '';
      if (top5.length === 0) {
        const li = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = 'Play Daily to rank #1';
        const dash = document.createElement('span');
        dash.textContent = '—';
        li.appendChild(label);
        li.appendChild(dash);
        lbList.appendChild(li);
      } else {
        top5.forEach((row) => {
          const li = document.createElement('li');
          const nameSpan = document.createElement('span');
          nameSpan.textContent = `${row.position}. ${row.username}`;
          const scoreSpan = document.createElement('span');
          scoreSpan.textContent = `${row.score}`;
          li.appendChild(nameSpan);
          li.appendChild(scoreSpan);
          lbList.appendChild(li);
        });
      }
    }
  }

  const btnDesktopSideDaily = document.getElementById('btnDesktopSideDaily');
  if (btnDesktopSideDaily) {
    btnDesktopSideDaily.addEventListener('click', () => {
      sound.init();
      startGame({ daily: true });
    });
  }

  syncSettingsUI();
  syncDailyAndStreakUI();
  syncDesktopSideRail();
  maybeShowLocalDailyReminder();
  checkAchievements({ notify: false });
  resizeCanvas();
  createNodes();
  updateHUD();
  state.lastFrameTime = performance.now();

  // Phase 5.1: Never auto-start the timer on load.
  // In Embed Mode, Offline Mode, or ?daily=1 deep link, show the TAP TO PLAY overlay.
  if (!state.embedLicensed) {
    closeAllOverlayModals();
  } else if (state.isEmbedMode) {
    prepareArenaWithTapOverlay({ daily: state.isDailyMode, mode: 'embed' });
  } else if (!navigator.onLine) {
    prepareArenaWithTapOverlay({ daily: false, mode: 'offline' });
  } else if (state.isDailyMode) {
    prepareArenaWithTapOverlay({ daily: true, mode: 'daily' });
  } else {
    try {
      const bootParams = new URLSearchParams(window.location.search || '');
      if (bootParams.get('screen') === 'help' || window.location.hash === '#help') {
        navigateToScreen('help');
        if (window.history && window.history.replaceState) {
          window.history.replaceState({}, '', window.location.pathname);
        }
      } else {
        setModalOpen(setupModal, true);
      }
    } catch {
      setModalOpen(setupModal, true);
    }
  }

  window.addEventListener('resize', () => {
    if (resultsModal && resultsModal.classList.contains('active')) {
      syncResultsLayoutFit();
    }
  });

  window.__brainsweepInspect = () => ({
    status: state.status,
    nextTarget: state.nextTarget,
    tapMode: state.tapMode,
    timeRemaining: state.timeRemaining,
    nodes: state.nodes
      .filter((n) => !n.extracted)
      .map((n) => ({
        value: n.value,
        x: n.x,
        y: n.y,
        vx: n.vx,
        vy: n.vy,
        radius: n.radius,
        pattern: n.pattern,
      })),
    triggerTimeExpiredForTest: () => {
      if (state.status === 'playing') {
        state.timeRemaining = 0;
        finishGame(false);
      }
    },
    syncResultsLayoutFit,
  });

  requestAnimationFrame(tick);
})();
