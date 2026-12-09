import { test, expect } from '@playwright/test';

test.describe('Leaderboard tab smoke test', () => {
  test('opens the Scores/Leaderboard tab and renders rows or a friendly empty/error state with no uncaught errors', async ({
    page,
  }) => {
    const uncaughtErrors = [];
    const consoleErrors = [];

    page.on('pageerror', (err) => uncaughtErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Ignore network abort noise from blocked external Apps Script in isolated test runs
        if (!text.includes('Failed to load resource') && !text.includes('script.google.com')) {
          consoleErrors.push(text);
        }
      }
    });

    // Return a clean empty leaderboard response for any backend leaderboard request
    await page.route('**/api/leaderboard*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ entries: [] }),
      })
    );
    await page.route('https://script.google.com/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'ok', entries: [] }),
      })
    );

    await page.goto('/');
    await page.click('#navBtnLeaderboard');

    const modal = page.locator('#leaderboardModal');
    await expect(modal).toHaveClass(/active/);

    const tableBody = page.locator('#leaderboardTableBody');
    await expect(tableBody).toBeVisible();
    // Wait until initial "Loading global scores..." resolves to rows or an empty/error state
    await expect(tableBody).not.toContainText('Loading global scores...', { timeout: 10000 });

    const rowCount = await tableBody.locator('tr').count();
    expect(rowCount).toBeGreaterThanOrEqual(1);

    expect(uncaughtErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
