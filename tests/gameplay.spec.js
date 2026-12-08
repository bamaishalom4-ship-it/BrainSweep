import { test, expect } from '@playwright/test';

async function playFullEasyRoundByTap(page) {
  for (let step = 0; step < 12; step++) {
    const nextText = (await page.locator('#hudNextTarget').textContent()) || '';
    const targetVal = parseInt(nextText.replace('#', ''), 10);
    expect(Number.isFinite(targetVal)).toBe(true);

    const pt = await page.evaluate((val) => {
      const info = window.__brainsweepInspect();
      const node = info.nodes.find((n) => n.value === val);
      const rect = document.getElementById('gameCanvas').getBoundingClientRect();
      if (!node) return null;
      return { x: rect.left + node.x, y: rect.top + node.y };
    }, targetVal);

    expect(pt, `target #${targetVal} should be present on step ${step + 1}`).toBeTruthy();
    await page.mouse.click(pt.x, pt.y);
    await expect(page.locator('#hudExtracted')).toHaveText(`${step + 1}/12`);
  }
}

async function playFullEasyRoundByDrag(page) {
  for (let step = 0; step < 12; step++) {
    const nextText = (await page.locator('#hudNextTarget').textContent()) || '';
    const targetVal = parseInt(nextText.replace('#', ''), 10);
    expect(Number.isFinite(targetVal)).toBe(true);

    const coords = await page.evaluate((val) => {
      const info = window.__brainsweepInspect();
      const node = info.nodes.find((n) => n.value === val);
      const rect = document.getElementById('gameCanvas').getBoundingClientRect();
      if (!node) return null;
      return {
        startX: rect.left + node.x,
        startY: rect.top + node.y,
        endX: rect.left + node.x,
        endY: Math.max(2, rect.top - 12),
      };
    }, targetVal);

    expect(coords, `target #${targetVal} should be present on drag step ${step + 1}`).toBeTruthy();
    await page.mouse.move(coords.startX, coords.startY);
    await page.mouse.down();
    await page.mouse.move(coords.endX, coords.endY, { steps: 6 });
    await page.mouse.up();
    await expect(page.locator('#hudExtracted')).toHaveText(`${step + 1}/12`);
  }
}

test.describe('Plan 003 Step 1: Full Easy round regression safety net', () => {
  test('1. Complete full Easy round (12/12) via tap mode and show results modal', async ({ page }) => {
    await page.goto('/?embed=true&difficulty=easy&input=tap');
    await expect(page.locator('#btnTapToPlayAction')).toBeVisible();
    await page.click('#btnTapToPlayAction');

    await page.waitForFunction(
      () => window.__brainsweepInspect && window.__brainsweepInspect().status === 'playing'
    );

    await playFullEasyRoundByTap(page);
    await expect(page.locator('#resultsModal')).toHaveClass(/active/);
  });

  test('2. Complete full Easy round (12/12) by pointer-dragging targets across drop zone', async ({ page }) => {
    await page.goto('/?embed=true&difficulty=easy&input=flick');
    await expect(page.locator('#btnTapToPlayAction')).toBeVisible();
    await page.click('#btnTapToPlayAction');

    await page.waitForFunction(
      () => window.__brainsweepInspect && window.__brainsweepInspect().status === 'playing'
    );

    await playFullEasyRoundByDrag(page);
    await expect(page.locator('#resultsModal')).toHaveClass(/active/);
  });

  test('3. Complete full Daily Sweep Easy round (12/12) and verify results modal activates', async ({ page }) => {
    await page.goto('/?embed=true&difficulty=easy&daily=1&input=tap');
    await expect(page.locator('#btnTapToPlayAction')).toBeVisible();
    await page.click('#btnTapToPlayAction');

    await page.waitForFunction(
      () => window.__brainsweepInspect && window.__brainsweepInspect().status === 'playing'
    );

    await playFullEasyRoundByTap(page);
    await expect(page.locator('#resultsModal')).toHaveClass(/active/);
  });
});
