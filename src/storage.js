import { createRoundId } from './rng.js';

export const STORAGE_KEYS = {
  USER: 'brainsweep_user',
  LOCAL_LB_MIRROR: 'brainsweep_local_lb_mirror_v1',
  LOCAL_ROUNDS_MIRROR: 'brainsweep_local_rounds_v1',
  DAILY_HISTORY: 'brainsweep_daily_history_v1',
  STREAK: 'brainsweep_streak_v1',
  TUTORIAL_SEEN: 'brainsweep_tutorial_seen_v1',
  FIRST_PLAY: 'brainsweep_first_play_v1',
  BEST_SCORES: 'brainsweep_best_v2',
  OFFLINE_BEST: 'brainsweep_offline_best_v1',
  THEME: 'brainsweep_theme',
  SETTINGS: 'brainsweep_settings_v1',
  PLAYER_ID: 'brainsweep_player_id_v1',
  COOKIE_CONSENT: 'brainsweep_cookie_consent_v1',
  IOS_INSTALL_DISMISSED: 'brainsweep_ios_install_dismissed_v1',
  ACHIEVEMENTS: 'brainsweep_achievements_v1',
  HOME_OPTIONS_OPEN: 'bsHomeOptionsOpen',
  PRACTICE_DONE: 'brainsweep_practice_done_v1',
  REMINDER_OFFERED: 'brainsweep_reminder_offered_v1',
  SETTINGS_GROUPS: 'brainsweep_settings_groups_v1',
};

function getStore(storage) {
  return storage || globalThis.localStorage;
}

export function readStorageString(key, fallback = null, storage) {
  try {
    const val = getStore(storage).getItem(key);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

export function writeStorageString(key, value, storage) {
  try {
    getStore(storage).setItem(key, String(value));
    return true;
  } catch {
    return false;
  }
}

export function readStorageJson(key, fallback = null, storage) {
  try {
    const raw = getStore(storage).getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeStorageJson(key, value, storage) {
  try {
    getStore(storage).setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeStorageKey(key, storage) {
  try {
    getStore(storage).removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function getOrCreatePlayerId(storage) {
  try {
    const store = getStore(storage);
    let pid = store.getItem(STORAGE_KEYS.PLAYER_ID);
    if (!pid) {
      pid = createRoundId();
      store.setItem(STORAGE_KEYS.PLAYER_ID, pid);
    }
    return pid;
  } catch {
    return createRoundId();
  }
}
