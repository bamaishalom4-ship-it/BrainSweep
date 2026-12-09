import { describe, it, expect } from 'vitest';
import {
  hashStringToSeed,
  mulberry32,
  getLagosDateString,
  getPreviousLagosDateString,
  getDailyPuzzleNumber,
} from '../../src/rng.js';

describe('rng and Africa/Lagos daily helpers', () => {
  it('produces identical sequences for the same seed', () => {
    const seed = hashStringToSeed('2026-12-09:easy:spiral');
    const rngA = mulberry32(seed);
    const rngB = mulberry32(seed);
    const seqA = Array.from({ length: 12 }, () => rngA());
    const seqB = Array.from({ length: 12 }, () => rngB());
    expect(seqA).toEqual(seqB);
    expect(seqA.every((v) => v >= 0 && v < 1)).toBe(true);
  });

  it('produces distinct seeds for distinct inputs', () => {
    expect(hashStringToSeed('2026-12-09:easy')).not.toBe(
      hashStringToSeed('2026-12-10:easy')
    );
  });

  it('computes Africa/Lagos date key across UTC+1 midnight boundary', () => {
    // 2026-12-08 23:30 UTC is 2026-12-09 00:30 in Africa/Lagos (WAT, UTC+1)
    const fixedDate = new Date('2026-12-08T23:30:00Z');
    expect(getLagosDateString(fixedDate)).toBe('2026-12-09');
  });

  it('computes previous Lagos date string accurately', () => {
    expect(getPreviousLagosDateString('2026-12-01')).toBe('2026-11-30');
    expect(getPreviousLagosDateString('2026-01-01')).toBe('2025-12-31');
  });

  it('computes sequential daily puzzle numbers from launch date', () => {
    expect(getDailyPuzzleNumber('2026-11-22', '2026-11-22')).toBe(1);
    expect(getDailyPuzzleNumber('2026-12-04', '2026-11-22')).toBe(13);
    expect(getDailyPuzzleNumber('2026-11-01', '2026-11-22')).toBe(1);
  });
});
