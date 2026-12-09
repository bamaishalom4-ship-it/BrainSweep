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
});
