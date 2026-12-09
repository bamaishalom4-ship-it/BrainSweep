import { describe, it, expect } from 'vitest';
import { hashStringToSeed, mulberry32 } from '../../src/rng.js';
import {
  placeTilesNonOverlapping,
  applyGentleSeparation,
  createTileMotionState,
  stepNodesMotion,
  measureFieldSpread,
} from '../../src/layout.js';

function buildHardSimulationNodes(pattern, seedStr = '2026-12-09:hard', width = 360, height = 560) {
  const rng = mulberry32(hashStringToSeed(seedStr));
  const count = 50;
  const { radius, positions } = placeTilesNonOverlapping({
    count,
    width,
    height,
    maxRadius: 17,
    minGap: 4,
    edgeMargin: 12,
    rng,
  });
  return positions.map((pos, idx) => ({
    value: idx + 1,
    x: pos.x,
    y: pos.y,
    radius,
    extracted: false,
    errorFlash: 0,
    ...createTileMotionState({
      index: idx,
      count,
      pos,
      width,
      height,
      baseSpeed: 98,
      motionFactor: 1.0,
      pattern,
      isHard: true,
      rng,
    }),
  }));
}

describe('Part B & Fix 2: Blue-noise placement, per-tile motion, density guard, and separation', () => {
  it('places Hard max tile count (50 pool) with zero overlapping tiles on desktop and compact arenas', () => {
    const arenas = [
      { width: 640, height: 520, maxRadius: 23 },
      { width: 320, height: 340, maxRadius: 23 },
    ];

    for (const arena of arenas) {
      const rng = mulberry32(hashStringToSeed('2026-12-09:hard'));
      const { radius, positions } = placeTilesNonOverlapping({
        count: 50,
        width: arena.width,
        height: arena.height,
        maxRadius: arena.maxRadius,
        minGap: 4,
        edgeMargin: 12,
        rng,
      });

      expect(positions).toHaveLength(50);
      expect(radius).toBeGreaterThanOrEqual(6);

      const minAllowedDist = radius * 2;
      for (let i = 0; i < positions.length; i++) {
        for (let j = i + 1; j < positions.length; j++) {
          const dist = Math.hypot(
            positions[j].x - positions[i].x,
            positions[j].y - positions[i].y
          );
          expect(dist).toBeGreaterThanOrEqual(minAllowedDist - 0.01);
        }
      }
    }
  });

  it('produces the exact same layout for the same Daily Sweep seed', () => {
    const seed = hashStringToSeed('2026-12-09:hard');
    const first = placeTilesNonOverlapping({
      count: 50,
      width: 500,
      height: 460,
      maxRadius: 23,
      rng: mulberry32(seed),
    });
    const second = placeTilesNonOverlapping({
      count: 50,
      width: 500,
      height: 460,
      maxRadius: 23,
      rng: mulberry32(seed),
    });

    expect(second).toEqual(first);
  });

  it('gently separates overlapping moving tiles within a few frames', () => {
    const nodes = [
      { x: 200, y: 200, vx: 10, vy: 0, radius: 20, extracted: false },
      { x: 205, y: 200, vx: -10, vy: 0, radius: 20, extracted: false },
    ];

    for (let step = 0; step < 5; step++) {
      applyGentleSeparation(nodes, { width: 400, height: 400, dt: 0.016, minGap: 4 });
    }

    const dist = Math.hypot(nodes[1].x - nodes[0].x, nodes[1].y - nodes[0].y);
    expect(dist).toBeGreaterThanOrEqual(40);
  });

  it('keeps 50-tile Hard field non-overlapping, in-bounds, and well-spread across t=0,15,30,45,60s for all 5 patterns', () => {
    const W = 360;
    const H = 560;
    const dt = 1 / 60;
    const checkSteps = new Set([0, 900, 1800, 2700, 3600]);

    for (const pattern of ['spiral', 'zigzag', 'wave', 'random', 'mixed']) {
      const nodes = buildHardSimulationNodes(pattern, '2026-12-09:hard', W, H);
      for (let step = 0; step <= 3600; step++) {
        if (step > 0) {
          stepNodesMotion(nodes, { width: W, height: H, dt, minGap: 4, edgeMargin: 12 });
        }
        if (checkSteps.has(step)) {
          const stats = measureFieldSpread(nodes, { width: W, height: H, cols: 4, rows: 6, edgeMargin: 12 });
          expect(stats.overlapCount, `${pattern} overlap at step ${step}`).toBe(0);
          expect(stats.outOfBoundsCount, `${pattern} out-of-bounds at step ${step}`).toBe(0);
          expect(stats.stdXRatio, `${pattern} stdXRatio at step ${step}`).toBeGreaterThanOrEqual(0.16);
          expect(stats.stdYRatio, `${pattern} stdYRatio at step ${step}`).toBeGreaterThanOrEqual(0.16);
          expect(stats.maxCellShare, `${pattern} maxCellShare at step ${step}`).toBeLessThanOrEqual(0.18);
          expect(stats.bboxCoverageX, `${pattern} bboxCoverageX at step ${step}`).toBeGreaterThanOrEqual(0.65);
          expect(stats.bboxCoverageY, `${pattern} bboxCoverageY at step ${step}`).toBeGreaterThanOrEqual(0.65);
        }
      }
    }
  });

  it('produces identical start layouts AND identical 30-second motion paths for the same seed', () => {
    const W = 360;
    const H = 560;
    const dt = 1 / 60;
    const runA = buildHardSimulationNodes('spiral', '2026-12-09:hard', W, H);
    const runB = buildHardSimulationNodes('spiral', '2026-12-09:hard', W, H);

    expect(runB.map((n) => [n.x, n.y])).toEqual(runA.map((n) => [n.x, n.y]));

    for (let step = 0; step < 1800; step++) {
      stepNodesMotion(runA, { width: W, height: H, dt, minGap: 4, edgeMargin: 12 });
      stepNodesMotion(runB, { width: W, height: H, dt, minGap: 4, edgeMargin: 12 });
    }

    expect(runB.map((n) => [n.x, n.y, n.vx, n.vy])).toEqual(
      runA.map((n) => [n.x, n.y, n.vx, n.vy])
    );
  });
});
