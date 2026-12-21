/**
 * Plan 009 Step 1: 1080x1080 PNG Result Share Card (fixed strings + numbers only, no PII)
 */
const DEFAULT_SITE_HOST = 'brainsweep.madebykubo.com';

export async function renderShareCardBlob({
  score,
  foundCount,
  targetCount,
  timeTaken,
  difficultyLabel,
  isDaily,
  dailyNum,
  streak,
  siteUrl = DEFAULT_SITE_HOST,
  themeColors = {},
}) {
  const size = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const bg = themeColors.bg || '#050200';
  const primary = themeColors.primary || '#FC6200';
  const accent = themeColors.accent || '#FFA347';
  const border = themeColors.border || '#FC6200';

  // Background
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Subtle retro border frame
  ctx.strokeStyle = border;
  ctx.lineWidth = 14;
  ctx.strokeRect(48, 48, size - 96, size - 96);

  ctx.strokeStyle = accent;
  ctx.lineWidth = 4;
  ctx.strokeRect(72, 72, size - 144, size - 144);

  // Decorative grid dots
  ctx.fillStyle = primary;
  ctx.globalAlpha = 0.12;
  for (let gx = 120; gx < size - 100; gx += 60) {
    for (let gy = 120; gy < size - 100; gy += 60) {
      ctx.fillRect(gx, gy, 4, 4);
    }
  }
  ctx.globalAlpha = 1;

  // Title
  ctx.textAlign = 'center';
  ctx.fillStyle = primary;
  ctx.font = 'bold 64px "Press Start 2P", monospace';
  ctx.fillText('BRAINSWEEP', size / 2, 210);

  // Mode badge
  const modeText = isDaily ? `DAILY SWEEP #${Math.max(1, Number(dailyNum) || 1)}` : '60s NUMBER RUSH';
  ctx.fillStyle = accent;
  ctx.font = 'bold 34px "Press Start 2P", monospace';
  ctx.fillText(modeText, size / 2, 290);

  // Big unified headline Score (points) + supporting Found / Time line
  const safeScore = Math.max(0, parseInt(score, 10) || 0);
  const safeTotal = Math.max(1, parseInt(targetCount, 10) || 12);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 124px "Press Start 2P", monospace';
  ctx.fillText(`${safeScore}`, size / 2, 505);

  const supportParts = [];
  if (foundCount !== undefined && foundCount !== null) {
    supportParts.push(`${Math.max(0, parseInt(foundCount, 10) || 0)}/${safeTotal} FOUND`);
  }
  if (Number.isFinite(Number(timeTaken)) && Number(timeTaken) > 0) {
    supportParts.push(`${Number(timeTaken).toFixed(1)}s`);
  }
  ctx.fillStyle = accent;
  ctx.font = 'bold 30px "Press Start 2P", monospace';
  ctx.fillText(supportParts.length > 0 ? supportParts.join(' · ') : 'POINTS', size / 2, 575);

  // Difficulty pill
  const diffText = String(difficultyLabel || 'EASY').toUpperCase();
  ctx.fillStyle = primary;
  ctx.font = 'bold 42px "Press Start 2P", monospace';
  ctx.fillText(`${diffText} MODE`, size / 2, 650);

  // Streak line (if > 0)
  const safeStreak = Math.max(0, parseInt(streak, 10) || 0);
  if (safeStreak > 0) {
    ctx.fillStyle = accent;
    ctx.font = 'bold 34px "Press Start 2P", monospace';
    ctx.fillText(`${safeStreak}-DAY STREAK`, size / 2, 750);
  }

  // Site URL footer
  const cleanSite = String(siteUrl || DEFAULT_SITE_HOST)
    .replace(/^https?:\/\//i, '')
    .replace(/\/$/, '');
  ctx.fillStyle = primary;
  ctx.font = 'bold 28px "Press Start 2P", monospace';
  ctx.fillText(cleanSite, size / 2, 920);

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob || null), 'image/png');
  });
}
