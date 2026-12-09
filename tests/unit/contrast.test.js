import { describe, it, expect } from 'vitest';
import { pickAccessibleTextColor, getContrastRatio } from '../../src/contrast.js';

describe('Plan 010 & Part E: WCAG AA contrast helpers & semantic feedback colors', () => {
  it('picks readable text color with >= 4.5 contrast against light, dark, and mid-tone brands', () => {
    const samples = ['#000000', '#FFFFFF', '#FC6200', '#2563EB', '#FACC15', '#10B981', '#EC4899'];
    for (const bg of samples) {
      const fg = pickAccessibleTextColor(bg);
      expect(getContrastRatio(bg, fg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('semantic feedback colors meet WCAG AA (>= 4.5:1) in Retro, Clean Light, and Clean Dark skins', () => {
    const checks = [
      // Retro on #050200 black
      { bg: '#050200', fg: '#4ade80' },
      { bg: '#050200', fg: '#ff5c77' },
      { bg: '#050200', fg: '#ffd166' },
      // Clean light on #ffffff white
      { bg: '#ffffff', fg: '#15803d' },
      { bg: '#ffffff', fg: '#b91c1c' },
      { bg: '#ffffff', fg: '#a16207' },
      // Clean dark on #0f172a slate
      { bg: '#0f172a', fg: '#4ade80' },
      { bg: '#0f172a', fg: '#fb7185' },
      { bg: '#0f172a', fg: '#facc15' },
    ];
    for (const c of checks) {
      expect(getContrastRatio(c.bg, c.fg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
