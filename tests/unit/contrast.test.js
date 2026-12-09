import { describe, it, expect } from 'vitest';
import { getContrastRatio, pickAccessibleTextColor } from '../../src/contrast.js';

describe('Plan 010: WCAG AA contrast helper across 10 sample brand colors', () => {
  const sampleColors = [
    '#2563EB', // Royal Blue
    '#FACC15', // Bright Yellow
    '#10B981', // Emerald
    '#EF4444', // Red
    '#7C3AED', // Violet
    '#F97316', // Orange
    '#0F172A', // Slate 900
    '#E2E8F0', // Slate 200
    '#EC4899', // Pink
    '#14B8A6', // Teal
  ];

  it('auto-picks black or white text achieving >= 4.5:1 WCAG AA contrast for every sample brand color', () => {
    for (const hex of sampleColors) {
      const textHex = pickAccessibleTextColor(hex);
      expect(['#000000', '#FFFFFF']).toContain(textHex);
      const ratio = getContrastRatio(hex, textHex);
      expect(ratio, `Contrast ratio for ${hex} with ${textHex}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
