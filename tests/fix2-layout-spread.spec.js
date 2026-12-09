import { test, expect } from '@playwright/test';

test.describe('Fix 2: Blue-noise start spread, mid-round motion coverage, and entrance animation', () => {
  test('Hard Spiral Vortex covers most of the field at t=0 and t=20s with zero overlaps and timer starts after entrance', async ({
    page,
  }, testInfo) => {
    if (testInfo.project.name === 'mobile') test.skip();

    await page.setViewportSize({ width: 360, height: 800 });
    await page.addInitScript(() => {
      localStorage.setItem('brainsweep_tutorial_seen_v1', '1');
      localStorage.setItem('brainsweep_practice_done_v1', '1');
      localStorage.setItem(
        'brainsweep_settings_v1',
        JSON.stringify({ largeNumbers: false, reducedMotion: false, tapMode: true, dailyReminder: false })
      );
    });

    await page.route('**/api/round/start', (route) =>
      route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
    );
    await page.route('**/api/leaderboard*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries: [] }) })
    );

    await page.goto('/?difficulty=hard&pattern=spiral&input=tap');
    await page.click('#btnStartGame');
    await expect(page.locator('body')).toHaveClass(/playing-active/);

    // During 340ms entrance, 60s timer stays at 60.0s (no time lost)
    const duringEntrance = await page.evaluate(() => {
      const info = window.__brainsweepInspect();
      return { timeRemaining: info.timeRemaining, entranceActive: info.entranceActive };
    });
    expect(duringEntrance.timeRemaining).toBeGreaterThanOrEqual(59.9);

    // Wait for entrance to complete (~400ms) so all 50 tiles are at full opacity/scale
    await page.waitForFunction(() => !window.__brainsweepInspect().entranceActive, { timeout: 3000 });

    const measure = async () =>
      page.evaluate(() => {
        const info = window.__brainsweepInspect();
        const W = info.canvasWidth;
        const H = info.canvasHeight;
        const nodes = info.nodes;
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let centerCount = 0;
        let overlaps = 0;

        for (let i = 0; i < nodes.length; i++) {
          const a = nodes[i];
          if (a.x < minX) minX = a.x;
          if (a.x > maxX) maxX = a.x;
          if (a.y < minY) minY = a.y;
          if (a.y > maxY) maxY = a.y;
          if (a.x >= W * 0.28 && a.x <= W * 0.72 && a.y >= H * 0.28 && a.y <= H * 0.72) {
            centerCount += 1;
          }
          for (let j = i + 1; j < nodes.length; j++) {
            const b = nodes[j];
            if (Math.hypot(b.x - a.x, b.y - a.y) < a.radius + b.radius - 0.5) {
              overlaps += 1;
            }
          }
        }
        return {
          count: nodes.length,
          bboxCoverageX: (maxX - minX) / W,
          bboxCoverageY: (maxY - minY) / H,
          centerCount,
          overlaps,
        };
      });

    // t = 0 screenshot & coverage check
    const startMetrics = await measure();
    expect(startMetrics.count).toBe(50);
    expect(startMetrics.overlaps).toBe(0);
    expect(startMetrics.bboxCoverageX).toBeGreaterThanOrEqual(0.65);
    expect(startMetrics.bboxCoverageY).toBeGreaterThanOrEqual(0.65);
    expect(startMetrics.centerCount).toBeGreaterThanOrEqual(4);
    await page.screenshot({ path: 'tests/__screenshots__/field-hard-spiral-t0-360x800.png' });

    // Advance physics by 20 simulated seconds (1200 frames at 60Hz) and capture t = 20s screenshot
    await page.evaluate(() => window.__brainsweepInspect().stepPhysicsForTest(20));
    const midMetrics = await measure();
    expect(midMetrics.count).toBe(50);
    expect(midMetrics.overlaps).toBe(0);
    expect(midMetrics.bboxCoverageX).toBeGreaterThanOrEqual(0.65);
    expect(midMetrics.bboxCoverageY).toBeGreaterThanOrEqual(0.65);
    expect(midMetrics.centerCount).toBeGreaterThanOrEqual(3);
    await page.screenshot({ path: 'tests/__screenshots__/field-hard-spiral-t20-360x800.png' });
  });

  test('Reduced Motion skips entrance animation immediately', async ({ page }, testInfo) => {
    if (testInfo.project.name === 'mobile') test.skip();

    await page.setViewportSize({ width: 360, height: 800 });
    await page.addInitScript(() => {
      localStorage.setItem('brainsweep_tutorial_seen_v1', '1');
      localStorage.setItem('brainsweep_practice_done_v1', '1');
      localStorage.setItem(
        'brainsweep_settings_v1',
        JSON.stringify({ largeNumbers: false, reducedMotion: true, tapMode: true, dailyReminder: false })
      );
    });
    await page.route('**/api/round/start', (route) =>
      route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
    );

    await page.goto('/?difficulty=easy&input=tap');
    await page.click('#btnStartGame');
    const entranceActive = await page.evaluate(() => window.__brainsweepInspect().entranceActive);
    expect(entranceActive).toBe(false);
  });
});
