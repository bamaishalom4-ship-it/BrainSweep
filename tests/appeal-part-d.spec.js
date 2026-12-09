import { test, expect } from '@playwright/test';

test.describe('Part D: Return loop, Home daily status, 5-tile practice round & post-round next action', () => {
  test('1. Brand-new player gets untimed 5-tile practice round with Skip, then normal round; Home shows daily status row', async ({
    page,
  }) => {
    await page.route('**/api/round/start', (route) =>
      route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
    );
    await page.route('**/api/leaderboard*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries: [] }) })
    );

    await page.goto('/?input=tap');

    // Home daily status row visible and concise
    await expect(page.locator('#homeDailyStatusRow')).toBeVisible();
    await expect(page.locator('#homeDailyStatusText')).toHaveText("Today's sweep: not played");
    await expect(page.locator('#homeDailyBadgeHint')).toContainText('to the next badge');

    // Start as brand-new player -> launches 5-tile untimed practice round
    await page.click('#btnStartGame');
    await expect(page.locator('#hudTimer')).toHaveText('PRACTICE');
    await expect(page.locator('#btnSkipPractice')).toBeVisible();
    await expect(page.locator('#hudExtracted')).toHaveText('0/5');

    // Clicking Skip practice marks practice done and starts normal 60s Easy round
    await page.click('#btnSkipPractice');
    await expect(page.locator('#btnSkipPractice')).toBeHidden();
    await expect(page.locator('#hudExtracted')).toHaveText('0/12');
    await expect(page.locator('#hudTimer')).not.toHaveText('PRACTICE');

    const practiceFlag = await page.evaluate(() => localStorage.getItem('brainsweep_practice_done_v1'));
    expect(practiceFlag).toBe('1');
  });

  test('2. Easy win shows Try Medium primary action and 2nd completed round offers dismissible Daily Reminder', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('brainsweep_tutorial_seen_v1', '1');
      localStorage.setItem('brainsweep_practice_done_v1', '1');
      localStorage.setItem('brainsweep_completed_rounds_v1', '1');
      localStorage.setItem(
        'brainsweep_user',
        JSON.stringify({ username: 'Tester', email: 't@example.com', marketingOptIn: false })
      );
    });

    await page.route('**/api/round/start', (route) =>
      route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
    );
    await page.route('**/api/leaderboard*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries: [] }) })
    );
    await page.route('https://script.google.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'ok', entries: [] }) })
    );

    await page.goto('/?input=tap');
    await page.click('#btnStartGame');

    for (let step = 0; step < 12; step++) {
      const nextText = (await page.locator('#hudNextTarget').textContent()) || '';
      const targetVal = parseInt(nextText.replace('#', ''), 10);
      const targetPos = await page.evaluate((val) => {
        const info = window.__brainsweepInspect();
        const node = info.nodes.find((n) => n.value === val);
        if (!node) return null;
        const rect = document.getElementById('gameCanvas').getBoundingClientRect();
        return { x: rect.left + node.x, y: rect.top + node.y };
      }, targetVal);
      expect(targetPos).toBeTruthy();
      await page.mouse.click(targetPos.x, targetPos.y);
      await expect(page.locator('#hudExtracted')).toHaveText(`${step + 1}/12`);
    }

    await expect(page.locator('#resultsModal')).toHaveClass(/active/, { timeout: 10000 });
    // Easy win -> primary button says "Try Medium"
    await expect(page.locator('#btnPlayAgain')).toHaveText('Try Medium');
    await expect(page.locator('#btnShareResult')).toBeVisible();

    // 2nd completed round -> one-time dismissible Daily Reminder offer shows
    await expect(page.locator('#reminderOfferCard')).toBeVisible();
    await page.click('#btnDismissReminderOffer');
    await expect(page.locator('#reminderOfferCard')).toBeHidden();
    const offered = await page.evaluate(() => localStorage.getItem('brainsweep_reminder_offered_v1'));
    expect(offered).toBe('1');
  });
});
