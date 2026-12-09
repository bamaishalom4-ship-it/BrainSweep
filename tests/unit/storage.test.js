import { describe, it, expect } from 'vitest';
import {
  STORAGE_KEYS,
  readStorageString,
  writeStorageString,
  readStorageJson,
  writeStorageJson,
  removeStorageKey,
  getOrCreatePlayerId,
} from '../../src/storage.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe('storage helpers', () => {
  it('round-trips strings and JSON objects via mocked localStorage', () => {
    const store = createMemoryStorage();
    expect(writeStorageString(STORAGE_KEYS.THEME, 'green', store)).toBe(true);
    expect(readStorageString(STORAGE_KEYS.THEME, 'amber', store)).toBe('green');

    expect(writeStorageJson(STORAGE_KEYS.SETTINGS, { tapMode: true, quickFlick: false }, store)).toBe(true);
    expect(readStorageJson(STORAGE_KEYS.SETTINGS, null, store)).toEqual({
      tapMode: true,
      quickFlick: false,
    });

    expect(removeStorageKey(STORAGE_KEYS.THEME, store)).toBe(true);
    expect(readStorageString(STORAGE_KEYS.THEME, 'amber', store)).toBe('amber');
  });

  it('returns fallback on malformed JSON or failing storage', () => {
    const store = createMemoryStorage();
    store.setItem(STORAGE_KEYS.SETTINGS, '{bad json');
    expect(readStorageJson(STORAGE_KEYS.SETTINGS, { fallback: true }, store)).toEqual({
      fallback: true,
    });

    const brokenStore = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(readStorageString('k', 'def', brokenStore)).toBe('def');
    expect(writeStorageString('k', 'v', brokenStore)).toBe(false);
    expect(removeStorageKey('k', brokenStore)).toBe(false);
  });

  it('persists and reuses player ID under brainsweep_player_id_v1', () => {
    const store = createMemoryStorage();
    const first = getOrCreatePlayerId(store);
    const second = getOrCreatePlayerId(store);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
    expect(store.getItem('brainsweep_player_id_v1')).toBe(first);
  });
});
