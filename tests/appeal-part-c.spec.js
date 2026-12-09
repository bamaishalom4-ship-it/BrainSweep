import { test, expect } from '@playwright/test';

test.describe('Part C: Unified headline score across Home Best, End screen, and Leaderboard', () => {
  test('displays headline points on end screen, comparison vs best, rank line when online, and Found column in Leaderboard', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('brainsweep_tutorial_seen_v1', '1');
      localStorage.setItem(
        'brainsweep_user',
        JSON.stringify({ username: 'Tester', email: 't@example.com', marketingOptIn: false })
      );
      localStorage.setItem(
        'brainsweep_best_v2',
        JSON.stringify({
          easy: { extracted: 12, max: 12, time: 30, total: 12, bestPoints: 995 },
        })
      );
    });

    const mockEntries = Array.from({ length: 14 }, (_, idx) => ({
      position: idx + 1,
      username: `Player${idx + 1}`,
      score: 2000 - idx * 30,
      foundCount: 12,
      timeMs: 20000 + idx * 500,
    }));

    await page.route('**/api/leaderboard*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ entries: mockEntries }),
      })
    );
    await page.route('**/api/round/start', (route) =>
      route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
    );
    await page.route('https://script.google.com/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'ok', entries: mockEntries }),
      })
    );

    await page.goto('/?input=tap');

    // Home Best shows unified bestPoints (995)
    await expect(page.locator('#homeBestScoreValue')).toHaveText('995');

    // Open Leaderboard tab and verify Score, Found, Time columns render
    await page.click('#navBtnLeaderboard');
    await expect(page.locator('.leaderboard-table thead')).toContainText('FOUND');
    await expect(page.locator('#leaderboardTableBody')).toContainText('2000');
    await expect(page.locator('#leaderboardTableBody')).toContainText('12');
    await page.click('#btnCloseLeaderboard');

    // Play a quick Easy round via tap mode
    await page.click('#btnStartGame');
    await expect(page.locator('body')).toHaveClass(/playing-active/);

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
    // Headline score is points (> 600 for 12/12 Easy)
    await expect.poll(async () => {
      const txt = await page.locator('#resExtracted').textContent();
      return parseInt(txt || '0', 10);
    }).toBeGreaterThan(600);

    await expect(page.locator('#resComparisonLine')).toContainText('Best 995, you scored');
    await expect(page.locator('#resRankLine')).toBeVisible();
    await expect(page.locator('#resRankLine')).toContainText('from top 10');
  });
});
