import { describe, it, expect } from 'vitest';
import { hashStringToSeed, mulberry32 } from '../../src/rng.js';
import { placeTilesNonOverlapping, applyGentleSeparation } from '../../src/layout.js';

describe('Part B: Non-overlapping seeded tile placement and gentle separation', () => {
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
});
