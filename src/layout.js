/**
 * Part B: Deterministic non-overlapping tile placement and gentle motion separation.
 * Uses the caller-provided PRNG so Daily Sweep layouts remain identical for all players.
 */

export function placeTilesNonOverlapping({
  count,
  width,
  height,
  maxRadius = 26,
  minGap = 4,
  edgeMargin = 10,
  rng = Math.random,
}) {
  const safeCount = Math.max(1, Math.floor(count));
  const safeW = Math.max(160, Number(width) || 320);
  const safeH = Math.max(160, Number(height) || 320);

  // Choose grid dimensions matching the arena aspect ratio with at least `safeCount` cells
  let bestCols = Math.max(1, Math.ceil(Math.sqrt(safeCount * (safeW / safeH))));
  let bestRows = Math.max(1, Math.ceil(safeCount / bestCols));
  let bestRadius = 0;

  for (let delta = -2; delta <= 2; delta++) {
    const c = Math.max(1, bestCols + delta);
    const r = Math.max(1, Math.ceil(safeCount / c));
    const usableW = Math.max(40, safeW - edgeMargin * 2);
    const usableH = Math.max(40, safeH - edgeMargin * 2);
    const pitch = Math.min(usableW / c, usableH / r);
    const candidateR = Math.min(maxRadius, Math.max(8, (pitch - minGap) * 0.5));
    if (candidateR > bestRadius) {
      bestRadius = candidateR;
      bestCols = c;
      bestRows = r;
    }
  }

  const radius = Math.floor(bestRadius * 10) / 10;
  const pad = radius + edgeMargin;
  const usableW = Math.max(20, safeW - pad * 2);
  const usableH = Math.max(20, safeH - pad * 2);

  // Place cell centers evenly across [pad, safeW - pad] so every adjacent pair is separated
  const stepX = bestCols > 1 ? usableW / (bestCols - 1) : 0;
  const stepY = bestRows > 1 ? usableH / (bestRows - 1) : 0;
  const minCenterDist = radius * 2 + minGap;

  // If the tightest grid step is still narrower than 2*radius + minGap (extreme tiny canvas), clamp radius
  const minStep = Math.min(
    bestCols > 1 ? stepX : Infinity,
    bestRows > 1 ? stepY : Infinity
  );
  const finalRadius =
    minStep < minCenterDist ? Math.max(6, (minStep - minGap) * 0.5) : radius;
  const finalMinDist = finalRadius * 2 + minGap;

  const slots = [];
  for (let r = 0; r < bestRows; r++) {
    for (let c = 0; c < bestCols; c++) {
      const cx = bestCols > 1 ? pad + c * stepX : safeW / 2;
      const cy = bestRows > 1 ? pad + r * stepY : safeH / 2;
      slots.push({ cx, cy });
    }
  }

  // Deterministic Fisher-Yates shuffle using caller PRNG
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = slots[i];
    slots[i] = slots[j];
    slots[j] = tmp;
  }

  // Bounded jitter strictly smaller than half the free margin so neighbors cannot overlap
  const maxJitterX = bestCols > 1 ? Math.max(0, (stepX - finalMinDist) * 0.42) : 0;
  const maxJitterY = bestRows > 1 ? Math.max(0, (stepY - finalMinDist) * 0.42) : 0;

  const positions = [];
  for (let i = 0; i < safeCount; i++) {
    const slot = slots[i];
    const jx = (rng() - 0.5) * 2 * maxJitterX;
    const jy = (rng() - 0.5) * 2 * maxJitterY;
    positions.push({
      x: Math.min(safeW - pad, Math.max(pad, slot.cx + jx)),
      y: Math.min(safeH - pad, Math.max(pad, slot.cy + jy)),
    });
  }

  // Safety relaxation pass guaranteeing zero overlap even on rounded coordinates
  for (let pass = 0; pass < 24; pass++) {
    let anyOverlap = false;
    for (let i = 0; i < positions.length; i++) {
      for (let j = i + 1; j < positions.length; j++) {
        const a = positions[i];
        const b = positions[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distSq = dx * dx + dy * dy;
        if (distSq < finalMinDist * finalMinDist) {
          anyOverlap = true;
          if (distSq < 0.0001) {
            dx = 1;
            dy = 0;
            distSq = 1;
          }
          const dist = Math.sqrt(distSq);
          const push = (finalMinDist - dist) * 0.52;
          const nx = dx / dist;
          const ny = dy / dist;
          a.x = Math.min(safeW - pad, Math.max(pad, a.x - nx * push));
          a.y = Math.min(safeH - pad, Math.max(pad, a.y - ny * push));
          b.x = Math.min(safeW - pad, Math.max(pad, b.x + nx * push));
          b.y = Math.min(safeH - pad, Math.max(pad, b.y + ny * push));
        }
      }
    }
    if (!anyOverlap) break;
  }

  return { radius: finalRadius, positions };
}

export function applyGentleSeparation(
  nodes,
  { width, height, dt = 0.016, draggingNode = null, minGap = 4, edgeMargin = 10 }
) {
  const safeW = Math.max(120, Number(width) || 320);
  const safeH = Math.max(120, Number(height) || 320);

  // Two light passes prevent tiles from lingering on top of one another during motion
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      if (a.extracted || a === draggingNode) continue;

      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        if (b.extracted || b === draggingNode) continue;

        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const minDist = a.radius + b.radius + minGap;
        let distSq = dx * dx + dy * dy;

        if (distSq < minDist * minDist) {
          if (distSq < 0.0001) {
            dx = 1;
            dy = 0;
            distSq = 1;
          }
          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = minDist - dist;

          // Smooth positional nudge + gentle velocity steering so trajectories stay fluid
          const posCorrection = overlap * 0.48;
          const padA = a.radius + edgeMargin;
          const padB = b.radius + edgeMargin;
          a.x = Math.min(safeW - padA, Math.max(padA, a.x - nx * posCorrection));
          a.y = Math.min(safeH - padA, Math.max(padA, a.y - ny * posCorrection));
          b.x = Math.min(safeW - padB, Math.max(padB, b.x + nx * posCorrection));
          b.y = Math.min(safeH - padB, Math.max(padB, b.y + ny * posCorrection));

          if (pass === 0) {
            const impulse = (overlap / minDist) * 140 * dt;
            a.vx -= nx * impulse;
            a.vy -= ny * impulse;
            b.vx += nx * impulse;
            b.vy += ny * impulse;
          }
        }
      }
    }
  }
}
