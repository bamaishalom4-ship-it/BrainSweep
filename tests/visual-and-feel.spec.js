import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';

const screenshotsDir = path.join(process.cwd(), 'tests', '__screenshots__');

test.describe('Plan 010: Clean skin, game feel effects, and desktop layout', () => {
  test('1. Reduced motion creates 0 particle elements; normal motion creates >= 1 particle on extraction', async ({ page }) => {
    // Reduced motion ON
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/?embed=true&difficulty=easy&input=tap');
    await page.click('#btnTapToPlayAction');
    await page.waitForFunction(() => window.__brainsweepInspect().status === 'playing');

    const nextText1 = (await page.locator('#hudNextTarget').textContent()) || '';
    const val1 = parseInt(nextText1.replace('#', ''), 10);
    const pt1 = await page.evaluate((val) => {
      const node = window.__brainsweepInspect().nodes.find((n) => n.value === val);
      const rect = document.getElementById('gameCanvas').getBoundingClientRect();
      return node ? { x: rect.left + node.x, y: rect.top + node.y } : null;
    }, val1);
    await page.mouse.click(pt1.x, pt1.y);
    const reducedCount = await page.locator('.extract-burst-particle').count();
    expect(reducedCount).toBe(0);

    // Normal motion (no reduced motion)
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/?embed=true&difficulty=easy&input=tap');
    await page.click('#btnTapToPlayAction');
    await page.waitForFunction(() => window.__brainsweepInspect().status === 'playing');

    const nextText2 = (await page.locator('#hudNextTarget').textContent()) || '';
    const val2 = parseInt(nextText2.replace('#', ''), 10);
    const pt2 = await page.evaluate((val) => {
      const node = window.__brainsweepInspect().nodes.find((n) => n.value === val);
      const rect = document.getElementById('gameCanvas').getBoundingClientRect();
      return node ? { x: rect.left + node.x, y: rect.top + node.y } : null;
    }, val2);
    await page.mouse.click(pt2.x, pt2.y);
    const normalCount = await page.locator('.extract-burst-particle').count();
    expect(normalCount).toBeGreaterThanOrEqual(1);
  });

  test('2. Clean skin hides scanlines, fits at 320px width, and captures retro/clean screenshots', async ({ page }, testInfo) => {
    fs.mkdirSync(screenshotsDir, { recursive: true });

    // 320px width check with clean skin
    await page.setViewportSize({ width: 320, height: 480 });
    await page.goto('/?embed=true&skin=clean&brand_color=%232563EB');
    await expect(page.locator('#btnTapToPlayAction')).toBeVisible();
    const skinAttr = await page.evaluate(() => document.documentElement.dataset.skin);
    expect(skinAttr).toBe('clean');
    await expect(page.locator('.crt-scanlines')).toBeHidden();

    const overflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    expect(overflow.scrollW).toBeLessThanOrEqual(overflow.innerW + 1);

    // Capture retro & clean screenshots once on chromium project
    if (testInfo.project.name === 'chromium') {
      for (const skin of ['retro', 'clean']) {
        for (const vp of [
          { width: 360, height: 480, tag: '360x480' },
          { width: 1280, height: 800, tag: '1280x800' },
        ]) {
          await page.setViewportSize({ width: vp.width, height: vp.height });
          await page.goto(`/?skin=${skin}`);
          await page.waitForTimeout(250);
          await page.screenshot({
            path: path.join(screenshotsDir, `home-${skin}-${vp.tag}.png`),
          });
        }
      }
    }
  });

  test('3. Combo badge clears cleanly after round end and never leaks into a new round', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('brainsweep_tutorial_seen_v1', '1');
      localStorage.setItem('brainsweep_practice_done_v1', '1');
      localStorage.setItem(
        'brainsweep_user',
        JSON.stringify({ username: 'ComboTester', email: 'c@example.com', marketingOptIn: false })
      );
    });
    await page.route('**/api/round/start', (route) =>
      route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
    );
    await page.route('**/api/leaderboard*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries: [] }) })
    );

    await page.goto('/?input=tap');
    await page.click('#btnStartGame');
    await page.waitForFunction(() => window.__brainsweepInspect().status === 'playing');

    // Extract 4 targets in a row to trigger the combo badge ("4x COMBO!")
    const canvas = page.locator('#gameCanvas');
    for (let step = 0; step < 4; step++) {
      const expected = `${step + 1}/12`;
      for (let attempt = 0; attempt < 4; attempt++) {
        const nextText = (await page.locator('#hudNextTarget').textContent()) || '';
        const targetVal = parseInt(nextText.replace('#', ''), 10);
        const pt = await page.evaluate((val) => {
          const node = window.__brainsweepInspect().nodes.find((n) => n.value === val);
          return node ? { x: node.x, y: node.y } : null;
        }, targetVal);
        if (pt) await canvas.click({ position: pt, force: true });
        if (((await page.locator('#hudExtracted').textContent()) || '') === expected) break;
      }
      await expect(page.locator('#hudExtracted')).toHaveText(expected);
    }

    await expect(page.locator('#arenaComboCounter')).toContainText('4x COMBO!');

    // End the round and immediately start a new round -> combo badge must be hidden & empty
    await page.evaluate(() => window.__brainsweepInspect().triggerTimeExpiredForTest());
    await expect(page.locator('#resultsModal')).toHaveClass(/active/);
    await expect(page.locator('#arenaComboCounter')).toBeHidden();
    await expect(page.locator('#arenaComboCounter')).toHaveText('');

    await page.click('#btnPlayAgain');
    await expect(page.locator('body')).toHaveClass(/playing-active/);
    await expect(page.locator('#arenaComboCounter')).toBeHidden();
    await expect(page.locator('#arenaComboCounter')).toHaveText('');
  });
});
