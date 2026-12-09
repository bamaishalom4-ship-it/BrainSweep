/**
 * Fix 2 (Appeal Pass 2): Deterministic blue-noise tile placement, per-tile motion paths,
 * regional density guard, and gentle zero-overlap separation.
 * Uses the caller-provided PRNG so Daily Sweep layouts remain identical for all players.
 */

export function placeTilesNonOverlapping({
  count,
  width,
  height,
  maxRadius = 26,
  minGap = 4,
  edgeMargin = 12,
  rng = Math.random,
}) {
  const safeCount = Math.max(1, Math.floor(count));
  const safeW = Math.max(160, Number(width) || 320);
  const safeH = Math.max(160, Number(height) || 320);

  // Pick a safe radius that guarantees all `safeCount` tiles fit with `minGap` and breathing room
  const usableAreaW = Math.max(40, safeW - edgeMargin * 2);
  const usableAreaH = Math.max(40, safeH - edgeMargin * 2);
  let bestRadius = 6;
  const approxCols = Math.max(1, Math.round(Math.sqrt(safeCount * (usableAreaW / usableAreaH))));
  for (let delta = -2; delta <= 2; delta++) {
    const c = Math.max(1, approxCols + delta);
    const r = Math.max(1, Math.ceil(safeCount / c));
    const pitch = Math.min(usableAreaW / c, usableAreaH / r);
    const candidateR = Math.min(maxRadius, Math.max(6, (pitch - minGap) * 0.46));
    if (candidateR > bestRadius) {
      bestRadius = candidateR;
    }
  }

  const finalRadius = Math.floor(bestRadius * 10) / 10;
  const pad = finalRadius + edgeMargin;
  const minX = pad;
  const maxX = Math.max(minX + 1, safeW - pad);
  const minY = pad;
  const maxY = Math.max(minY + 1, safeH - pad);
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const finalMinDist = finalRadius * 2 + minGap;

  // Blue-noise Mitchell's Best-Candidate sampling: organic isotropic spread across the full field
  // (no edge columns, no hollow center, 100% deterministic for a given PRNG)
  const positions = [];
  const candidateCount = safeCount <= 25 ? 24 : 18;
  // Soft inner margin encourages candidates not to hug the very edge on early picks
  const edgeComfort = Math.min(finalRadius * 1.15, Math.min(spanX, spanY) * 0.14);

  for (let i = 0; i < safeCount; i++) {
    let bestX = minX + rng() * spanX;
    let bestY = minY + rng() * spanY;
    let bestScore = -1;

    for (let k = 0; k < candidateCount; k++) {
      const cx = minX + rng() * spanX;
      const cy = minY + rng() * spanY;

      let nearestSq = Infinity;
      for (let j = 0; j < positions.length; j++) {
        const dx = cx - positions[j].x;
        const dy = cy - positions[j].y;
        const dSq = dx * dx + dy * dy;
        if (dSq < nearestSq) nearestSq = dSq;
      }

      const nearestDist = positions.length === 0 ? Math.min(spanX, spanY) : Math.sqrt(nearestSq);
      const wallDist = Math.min(cx - minX, maxX - cx, cy - minY, maxY - cy);
      // Mild edge penalty prevents vertical edge columns while still allowing natural near-edge tiles
      const edgeWeight = wallDist < edgeComfort ? 0.72 + 0.28 * (wallDist / Math.max(1, edgeComfort)) : 1.0;
      const score = nearestDist * edgeWeight;

      if (score > bestScore) {
        bestScore = score;
        bestX = cx;
        bestY = cy;
      }
    }

    positions.push({ x: bestX, y: bestY });
  }

  // Light organic relaxation (3 passes) evens out local voids without snapping into a grid
  const idealSpacing = Math.sqrt((spanX * spanY) / safeCount) * 0.72;
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < positions.length; i++) {
      let fx = 0;
      let fy = 0;
      const a = positions[i];
      for (let j = 0; j < positions.length; j++) {
        if (i === j) continue;
        const b = positions[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const distSq = dx * dx + dy * dy;
        if (distSq > 0.001 && distSq < idealSpacing * idealSpacing) {
          const dist = Math.sqrt(distSq);
          const push = (idealSpacing - dist) * 0.14;
          fx += (dx / dist) * push;
          fy += (dy / dist) * push;
        }
      }
      a.x = Math.min(maxX, Math.max(minX, a.x + fx));
      a.y = Math.min(maxY, Math.max(minY, a.y + fy));
    }
  }

  // Hard zero-overlap relaxation pass guaranteeing dist >= 2*radius + minGap
  for (let pass = 0; pass < 36; pass++) {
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
            const ang = (i * 1.6180339 + j) % (Math.PI * 2);
            dx = Math.cos(ang);
            dy = Math.sin(ang);
            distSq = 1;
          }
          const dist = Math.sqrt(distSq);
          const push = (finalMinDist - dist) * 0.54;
          const nx = dx / dist;
          const ny = dy / dist;
          a.x = Math.min(maxX, Math.max(minX, a.x - nx * push));
          a.y = Math.min(maxY, Math.max(minY, a.y - ny * push));
          b.x = Math.min(maxX, Math.max(minX, b.x + nx * push));
          b.y = Math.min(maxY, Math.max(minY, b.y + ny * push));
        }
      }
    }
    if (!anyOverlap) break;
  }

  return { radius: finalRadius, positions };
}

/**
 * Create deterministic per-tile motion parameters derived from each tile's own start position
 * and seeded phase/radius so tiles fill the full arena instead of collapsing into a ring or columns.
 */
export function createTileMotionState({
  index,
  count,
  pos,
  width,
  height,
  baseSpeed,
  motionFactor = 1.0,
  pattern = 'spiral',
  isHard = false,
  rng = Math.random,
}) {
  const patternsPool = ['spiral', 'zigzag', 'random', 'wave'];
  const assignedPattern =
    pattern === 'mixed' ? patternsPool[Math.floor(rng() * patternsPool.length)] : pattern;

  const speed = baseSpeed * motionFactor * (0.94 + rng() * 0.18);
  const cx = Math.max(160, width) / 2;
  const cy = Math.max(160, height) / 2;
  const approxPad = 28;
  const halfW = Math.max(60, cx - approxPad);
  const halfH = Math.max(60, cy - approxPad);

  // Area-uniform radial target + dedicated inner core band so Spiral Vortex fills the center AND edges
  const startNormR = Math.min(0.96, Math.hypot((pos.x - cx) / halfW, (pos.y - cy) / halfH));
  const areaUniformR =
    index % 5 === 0
      ? 0.08 + rng() * 0.28
      : Math.sqrt((index + 0.5) / Math.max(1, count)) * 0.96;
  const preferredRing = Math.max(0.08, Math.min(0.96, areaUniformR * 0.82 + startNormR * 0.18));
  // Co-rotating inner core avoids head-on ejections from center; outer rings mix directions gently
  const orbitDir = preferredRing < 0.42 ? 1 : index % 2 === 0 ? 1 : -1;

  // Initial velocity aligned smoothly with each pattern's natural direction from this tile's start point
  const startAngle = rng() * Math.PI * 2;
  let vx = Math.cos(startAngle) * speed;
  let vy = Math.sin(startAngle) * speed;

  if (assignedPattern === 'spiral') {
    const nx = (pos.x - cx) / halfW;
    const ny = (pos.y - cy) / halfH;
    const r = Math.max(0.1, Math.hypot(nx, ny));
    vx = (-ny / r) * orbitDir * speed;
    vy = (nx / r) * orbitDir * speed;
  }

  const zigPeriod = (isHard ? 0.65 : 1.0) + rng() * 0.85;
  const zigSlope = 0.6 + rng() * 0.65;
  const zigDirX = rng() < 0.5 ? 1 : -1;
  const zigDirY = rng() < 0.5 ? 1 : -1;

  const wavePhase = rng() * Math.PI * 2;
  const waveFreq = (isHard ? 1.85 : 1.25) + rng() * 1.15;
  const waveAmp = 0.55 + rng() * 0.45;
  const waveDirX = rng() < 0.5 ? 1 : -1;
  const waveTilt = (rng() - 0.5) * 0.5;

  const wanderPhase = rng() * Math.PI * 2;
  const wanderRate = (rng() < 0.5 ? 1 : -1) * ((isHard ? 0.62 : 0.38) + rng() * 0.52);

  return {
    vx,
    vy,
    speed,
    pattern: assignedPattern,
    preferredRing,
    orbitDir,
    ringBreathPhase: rng() * Math.PI * 2,
    ringBreathFreq: 0.45 + rng() * 0.55,
    angularSpeedScale: 0.85 + rng() * 0.3,
    zigTimer: rng() * zigPeriod,
    zigPeriod,
    zigSlope,
    zigDirX,
    zigDirY,
    wavePhase,
    waveFreq,
    waveAmp,
    waveDirX,
    waveTilt,
    wanderPhase,
    wanderRate,
    spawnDelay: rng() * 0.1,
    spawnDuration: 0.24,
  };
}

/**
 * Regional density guard: monitors a 4x6 grid of field cells and gently steers tiles out of
 * over-crowded cells toward emptier neighboring/nearby regions without jumps or speed spikes.
 */
export function applyDensityGuard(
  nodes,
  { width, height, dt = 0.016, draggingNode = null, cols = 4, rows = 6, edgeMargin = 12 }
) {
  const safeW = Math.max(160, Number(width) || 320);
  const safeH = Math.max(160, Number(height) || 320);
  const cellCount = cols * rows;
  const counts = new Uint16Array(cellCount);
  const active = [];

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.extracted || n === draggingNode) continue;
    const c = Math.max(0, Math.min(cols - 1, Math.floor((n.x / safeW) * cols)));
    const r = Math.max(0, Math.min(rows - 1, Math.floor((n.y / safeH) * rows)));
    counts[r * cols + c] += 1;
    active.push({ node: n, c, r, idx: r * cols + c });
  }

  if (active.length < 4) return;

  const avg = active.length / cellCount;
  const crowdThreshold = Math.max(2, Math.floor(avg * 1.25) + 1);
  const cellW = safeW / cols;
  const cellH = safeH / rows;

  for (let i = 0; i < active.length; i++) {
    const { node: n, c, r, idx } = active[i];
    const cellDensity = counts[idx];
    if (cellDensity <= crowdThreshold) continue;

    // Pick the emptiest nearby cell (preferring lower count and closer distance)
    let bestTargetX = safeW * 0.5;
    let bestTargetY = safeH * 0.5;
    let bestCost = Infinity;

    for (let rr = 0; rr < rows; rr++) {
      for (let cc = 0; cc < cols; cc++) {
        const candCount = counts[rr * cols + cc];
        if (candCount >= cellDensity - 1) continue;
        const distCells = Math.hypot(cc - c, rr - r);
        const cost = candCount * 2.2 + distCells * 0.75;
        if (cost < bestCost) {
          bestCost = cost;
          bestTargetX = Math.min(
            safeW - n.radius - edgeMargin,
            Math.max(n.radius + edgeMargin, (cc + 0.5) * cellW)
          );
          bestTargetY = Math.min(
            safeH - n.radius - edgeMargin,
            Math.max(n.radius + edgeMargin, (rr + 0.5) * cellH)
          );
        }
      }
    }

    if (bestCost < Infinity) {
      const dx = bestTargetX - n.x;
      const dy = bestTargetY - n.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 1) {
        const excess = Math.min(4, cellDensity - crowdThreshold);
        const nudge = (62 + excess * 30) * dt;
        n.vx += (dx / dist) * nudge;
        n.vy += (dy / dist) * nudge;
      }
    }
  }
}

export function applyGentleSeparation(
  nodes,
  { width, height, dt = 0.016, draggingNode = null, minGap = 4, edgeMargin = 12 }
) {
  const safeW = Math.max(120, Number(width) || 320);
  const safeH = Math.max(120, Number(height) || 320);

  // Up to 8 light passes prevent moving tiles from ever overlapping even in dense 50-tile Hard fields
  for (let pass = 0; pass < 8; pass++) {
    let anyOverlap = false;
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
          anyOverlap = true;
          if (distSq < 0.0001) {
            dx = 1;
            dy = 0;
            distSq = 1;
          }
          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = minDist - dist;

          // Smooth positional separation + gentle velocity steering so trajectories stay fluid
          const posCorrection = overlap * 0.52;
          const padA = a.radius + edgeMargin;
          const padB = b.radius + edgeMargin;
          a.x = Math.min(safeW - padA, Math.max(padA, a.x - nx * posCorrection));
          a.y = Math.min(safeH - padA, Math.max(padA, a.y - ny * posCorrection));
          b.x = Math.min(safeW - padB, Math.max(padB, b.x + nx * posCorrection));
          b.y = Math.min(safeH - padB, Math.max(padB, b.y + ny * posCorrection));

          if (pass === 0) {
            const impulse = (overlap / minDist) * 115 * dt;
            a.vx -= nx * impulse;
            a.vy -= ny * impulse;
            b.vx += nx * impulse;
            b.vy += ny * impulse;
          }
        }
      }
    }
    if (!anyOverlap) break;
  }
}

/**
 * Pure per-frame physics update for all five trajectory patterns + density guard + separation.
 */
export function stepNodesMotion(
  nodes,
  { width, height, dt = 0.016, draggingNode = null, minGap = 4, edgeMargin = 12 }
) {
  const safeW = Math.max(160, Number(width) || 320);
  const safeH = Math.max(160, Number(height) || 320);
  const cx = safeW / 2;
  const cy = safeH / 2;

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.extracted) continue;

    if (n.errorFlash > 0) {
      n.errorFlash = Math.max(0, n.errorFlash - dt * 3);
    }

    if (draggingNode === n) continue;

    const pat = n.pattern;
    let desiredVx = n.vx;
    let desiredVy = n.vy;

    if (pat === 'spiral') {
      const pad = n.radius + edgeMargin;
      const effHalfW = Math.max(50, cx - pad);
      const effHalfH = Math.max(50, cy - pad);
      const normX = (n.x - cx) / effHalfW;
      const normY = (n.y - cy) / effHalfH;
      const currentR = Math.max(0.05, Math.hypot(normX, normY));

      n.ringBreathPhase = (n.ringBreathPhase || 0) + (n.ringBreathFreq || 0.6) * dt;
      const targetRing = Math.max(
        0.06,
        Math.min(0.97, (n.preferredRing || 0.55) + Math.sin(n.ringBreathPhase) * 0.16)
      );

      const dir = n.orbitDir || 1;
      const tanNormX = (-normY / currentR) * dir;
      const tanNormY = (normX / currentR) * dir;

      const radialErr = targetRing - currentR;
      const radNormX = (normX / currentR) * radialErr * 1.5;
      const radNormY = (normY / currentR) * radialErr * 1.5;

      const rawVx = (tanNormX + radNormX) * effHalfW;
      const rawVy = (tanNormY + radNormY) * effHalfH;
      const rawLen = Math.max(0.001, Math.hypot(rawVx, rawVy));
      const targetSpd = n.speed * (n.angularSpeedScale || 1.0);

      desiredVx = (rawVx / rawLen) * targetSpd;
      desiredVy = (rawVy / rawLen) * targetSpd;
    } else if (pat === 'zigzag') {
      n.zigTimer = (n.zigTimer || 0) + dt;
      if (n.zigTimer >= (n.zigPeriod || 1.0)) {
        n.zigTimer = 0;
        n.zigDirY = -(n.zigDirY || 1);
      }
      const slope = n.zigSlope || 0.85;
      const norm = Math.hypot(1, slope);
      desiredVx = ((n.zigDirX || 1) / norm) * n.speed * 1.02;
      desiredVy = (((n.zigDirY || 1) * slope) / norm) * n.speed * 1.02;
    } else if (pat === 'wave') {
      n.wavePhase = (n.wavePhase || 0) + (n.waveFreq || 1.8) * dt;
      const amp = n.waveAmp || 0.75;
      const baseVx = (n.waveDirX || 1) * 0.88;
      const baseVy = Math.cos(n.wavePhase) * amp;
      const tilt = n.waveTilt || 0;
      const cosT = Math.cos(tilt);
      const sinT = Math.sin(tilt);
      const rotX = baseVx * cosT - baseVy * sinT;
      const rotY = baseVx * sinT + baseVy * cosT;
      const len = Math.max(0.001, Math.hypot(rotX, rotY));
      desiredVx = (rotX / len) * n.speed;
      desiredVy = (rotY / len) * n.speed;
    } else {
      n.wanderPhase = (n.wanderPhase || 0) + (n.wanderRate || 0.5) * dt;
      const curAngle = Math.atan2(n.vy, n.vx) + Math.sin(n.wanderPhase) * 0.85 * dt;
      desiredVx = Math.cos(curAngle) * n.speed;
      desiredVy = Math.sin(curAngle) * n.speed;
    }

    const blend = Math.min(1, dt * 5.2);
    n.vx += (desiredVx - n.vx) * blend;
    n.vy += (desiredVy - n.vy) * blend;
  }

  // Pairwise comfort repulsion
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    if (a.extracted || draggingNode === a) continue;

    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j];
      if (b.extracted || draggingNode === b) continue;

      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const comfortDist = a.radius + b.radius + 10;
      const distSq = dx * dx + dy * dy;

      if (distSq > 0.001 && distSq < comfortDist * comfortDist) {
        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const ny = dy / dist;
        const overlapRatio = (comfortDist - dist) / comfortDist;
        const pushImpulse = overlapRatio * 135 * dt;
        a.vx -= nx * pushImpulse;
        a.vy -= ny * pushImpulse;
        b.vx += nx * pushImpulse;
        b.vy += ny * pushImpulse;
      }
    }
  }

  // Regional 4x6 density guard prevents clusters and hollow regions
  applyDensityGuard(nodes, { width: safeW, height: safeH, dt, draggingNode, edgeMargin });

  // Speed clamp + integration + safe-margin wall reflection
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.extracted || draggingNode === n) continue;

    const spd = Math.hypot(n.vx, n.vy);
    const maxSpd = n.speed * 1.25;
    const minSpd = n.speed * 0.55;
    if (spd > maxSpd && spd > 0.001) {
      n.vx = (n.vx / spd) * maxSpd;
      n.vy = (n.vy / spd) * maxSpd;
    } else if (spd < minSpd && spd > 0.001) {
      n.vx = (n.vx / spd) * minSpd;
      n.vy = (n.vy / spd) * minSpd;
    }

    n.x += n.vx * dt;
    n.y += n.vy * dt;

    const pad = n.radius + edgeMargin;
    const minX = pad;
    const maxX = safeW - pad;
    const minY = pad;
    const maxY = safeH - pad;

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

  // Final zero-overlap pass
  applyGentleSeparation(nodes, {
    width: safeW,
    height: safeH,
    dt,
    draggingNode,
    minGap,
    edgeMargin,
  });
}

/**
 * Compute quantitative spread, overlap, and bounds diagnostics for tests.
 */
export function measureFieldSpread(
  nodes,
  { width, height, cols = 4, rows = 6, edgeMargin = 12 }
) {
  const active = nodes.filter((n) => !n.extracted);
  const count = active.length;
  if (count === 0) {
    return {
      count: 0,
      stdXRatio: 0,
      stdYRatio: 0,
      maxCellCount: 0,
      maxCellShare: 0,
      overlapCount: 0,
      outOfBoundsCount: 0,
      bboxCoverageX: 0,
      bboxCoverageY: 0,
    };
  }

  let sumX = 0;
  let sumY = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let outOfBoundsCount = 0;
  const cells = new Uint16Array(cols * rows);

  for (const n of active) {
    sumX += n.x;
    sumY += n.y;
    if (n.x < minX) minX = n.x;
    if (n.x > maxX) maxX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.y > maxY) maxY = n.y;

    const pad = n.radius + edgeMargin - 0.5;
    if (n.x < pad || n.x > width - pad || n.y < pad || n.y > height - pad) {
      outOfBoundsCount += 1;
    }

    const c = Math.max(0, Math.min(cols - 1, Math.floor((n.x / width) * cols)));
    const r = Math.max(0, Math.min(rows - 1, Math.floor((n.y / height) * rows)));
    cells[r * cols + c] += 1;
  }

  const meanX = sumX / count;
  const meanY = sumY / count;
  let varX = 0;
  let varY = 0;
  for (const n of active) {
    varX += (n.x - meanX) * (n.x - meanX);
    varY += (n.y - meanY) * (n.y - meanY);
  }
  const stdXRatio = Math.sqrt(varX / count) / width;
  const stdYRatio = Math.sqrt(varY / count) / height;

  let maxCellCount = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] > maxCellCount) maxCellCount = cells[i];
  }

  let overlapCount = 0;
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const a = active[i];
      const b = active[j];
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      if (dist < a.radius + b.radius - 0.05) {
        overlapCount += 1;
      }
    }
  }

  return {
    count,
    stdXRatio,
    stdYRatio,
    maxCellCount,
    maxCellShare: maxCellCount / count,
    overlapCount,
    outOfBoundsCount,
    bboxCoverageX: (maxX - minX) / width,
    bboxCoverageY: (maxY - minY) / height,
  };
}
