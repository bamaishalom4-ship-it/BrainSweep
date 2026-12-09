/**
 * Plan 010 Step 2: WCAG 2.1 contrast helper for brand_color accessibility (>= 4.5:1 AA)
 */
export function parseHexRgb(hex) {
  const clean = String(hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

export function relativeLuminance(rgb) {
  const toLinear = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(rgb.r) + 0.7152 * toLinear(rgb.g) + 0.0722 * toLinear(rgb.b);
}

export function getContrastRatio(hexA, hexB) {
  const rgbA = parseHexRgb(hexA);
  const rgbB = parseHexRgb(hexB);
  if (!rgbA || !rgbB) return 1;
  const lumA = relativeLuminance(rgbA);
  const lumB = relativeLuminance(rgbB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Given any valid 6-digit hex background/accent color, returns '#000000' or '#FFFFFF'
 * guaranteeing >= 4.5:1 WCAG AA text contrast.
 */
export function pickAccessibleTextColor(bgHex) {
  const whiteRatio = getContrastRatio(bgHex, '#FFFFFF');
  const blackRatio = getContrastRatio(bgHex, '#000000');
  return whiteRatio >= blackRatio ? '#FFFFFF' : '#000000';
}
