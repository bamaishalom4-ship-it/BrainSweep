import { test, expect } from '@playwright/test';

test.describe('Plan 005: Client start/finish score API integration', () => {
  test('1. Completing a round sends one /api/round/start and one /api/round/finish request', async ({ page }) => {
    const startCalls = [];
    const finishCalls = [];

    await page.route('**/api/round/start', async (route) => {
      startCalls.push(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ roundId: 'r-test-1', token: 'tok-test-1', startedAtMs: Date.now() }),
      });
    });

    await page.route('**/api/round/finish', async (route) => {
      finishCalls.push(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'ok', accepted: true, score: 12, timeMs: 12000 }),
      });
    });

    await page.goto('/?embed=true&difficulty=easy&input=tap');
    await page.click('#btnTapToPlayAction');
    await page.waitForFunction(() => window.__brainsweepInspect().status === 'playing');
    await page.waitForTimeout(200);

    for (let step = 0; step < 12; step++) {
      const nextText = (await page.locator('#hudNextTarget').textContent()) || '';
      const targetVal = parseInt(nextText.replace('#', ''), 10);
      const pt = await page.evaluate((val) => {
        const node = window.__brainsweepInspect().nodes.find((n) => n.value === val);
        const rect = document.getElementById('gameCanvas').getBoundingClientRect();
        return node ? { x: rect.left + node.x, y: rect.top + node.y } : null;
      }, targetVal);
      await page.mouse.click(pt.x, pt.y);
      await expect(page.locator('#hudExtracted')).toHaveText(`${step + 1}/12`);
    }

    await expect(page.locator('#resultsModal')).toHaveClass(/active/);
    await page.waitForTimeout(300);

    expect(startCalls.length).toBe(1);
    expect(startCalls[0].difficulty).toBe('easy');
    expect(finishCalls.length).toBe(1);
    expect(finishCalls[0].roundId).toBe('r-test-1');
    expect(finishCalls[0].score).toBe(12);
  });

  test('2. Unverified rounds (start API unreachable) play cleanly with zero page errors and never call finish', async ({ page }) => {
    const pageErrors = [];
    const finishCalls = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.route('**/api/round/start', (route) => route.abort('failed'));
    await page.route('**/api/round/finish', (route) => {
      finishCalls.push(route.request().postDataJSON());
      return route.fulfill({ status: 200, body: '{}' });
    });

    await page.goto('/?embed=true&difficulty=easy&input=tap');
    await page.click('#btnTapToPlayAction');
    await page.waitForFunction(() => window.__brainsweepInspect().status === 'playing');

    for (let step = 0; step < 12; step++) {
      const nextText = (await page.locator('#hudNextTarget').textContent()) || '';
      const targetVal = parseInt(nextText.replace('#', ''), 10);
      const pt = await page.evaluate((val) => {
        const node = window.__brainsweepInspect().nodes.find((n) => n.value === val);
        const rect = document.getElementById('gameCanvas').getBoundingClientRect();
        return node ? { x: rect.left + node.x, y: rect.top + node.y } : null;
      }, targetVal);
      await page.mouse.click(pt.x, pt.y);
      await expect(page.locator('#hudExtracted')).toHaveText(`${step + 1}/12`);
    }

    await expect(page.locator('#resultsModal')).toHaveClass(/active/);
    await page.waitForTimeout(300);

    expect(pageErrors).toEqual([]);
    expect(finishCalls.length).toBe(0);
  });
});
