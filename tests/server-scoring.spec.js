import { test, expect } from '@playwright/test';

test.describe('Server-authoritative scoring E2E', () => {
  test('1. Client sends event log without points; end screen points equal server-saved leaderboard points', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('brainsweep_tutorial_seen_v1', '1');
      localStorage.setItem('brainsweep_practice_done_v1', '1');
      localStorage.setItem(
        'brainsweep_user',
        JSON.stringify({ username: 'ServerTester', email: 'st@example.com', marketingOptIn: false })
      );
    });

    const AUTHORITATIVE_SERVER_POINTS = 1317;
    const finishBodies = [];
    let savedBoardEntries = [];

    await page.route('**/api/round/start', (route) => {
      const reqBody = route.request().postDataJSON();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          roundId: 'round_srv_e2e_1',
          token: `v2.${reqBody.seed || 1}.mockhmac`,
          startedAtMs: Date.now(),
          difficulty: reqBody.difficulty,
          targetCount: 12,
          seed: reqBody.seed || 1,
        }),
      });
    });

    await page.route('**/api/round/finish', (route) => {
      const body = route.request().postDataJSON();
      finishBodies.push(body);
      savedBoardEntries = [
        {
          position: 1,
          username: body.username || 'ServerTester',
          score: AUTHORITATIVE_SERVER_POINTS,
          foundCount: 12,
          timeMs: 26000,
        },
      ];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'ok',
          accepted: true,
          score: 12,
          found: 12,
          points: AUTHORITATIVE_SERVER_POINTS,
          timeMs: 26000,
          trust: 'verified_replay',
        }),
      });
    });

    await page.route('**/api/leaderboard*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ entries: savedBoardEntries }),
      })
    );
    await page.route('https://script.google.com/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'ok', entries: savedBoardEntries }),
      })
    );

    await page.goto('/?input=tap');
    await page.click('#btnStartGame');
    await expect(page.locator('body')).toHaveClass(/playing-active/);

    for (let step = 0; step < 12; step++) {
      const nextText = (await page.locator('#hudNextTarget').textContent()) || '';
      const targetVal = parseInt(nextText.replace('#', ''), 10);
      const pt = await page.evaluate((val) => {
        const info = window.__brainsweepInspect();
        const node = info.nodes.find((n) => n.value === val);
        if (!node) return null;
        const rect = document.getElementById('gameCanvas').getBoundingClientRect();
        return { x: rect.left + node.x, y: rect.top + node.y };
      }, targetVal);
      expect(pt).toBeTruthy();
      await page.mouse.click(pt.x, pt.y);
      await expect(page.locator('#hudExtracted')).toHaveText(`${step + 1}/12`);
    }

    await expect(page.locator('#resultsModal')).toHaveClass(/active/, { timeout: 10000 });

    // Confirm client sent compact event log and NO client-computed points
    await expect.poll(() => finishBodies.length).toBe(1);
    expect(Array.isArray(finishBodies[0].events)).toBe(true);
    expect(finishBodies[0].events).toHaveLength(12);
    expect(finishBodies[0].points).toBeUndefined();

    // End screen displays exact server-returned points (1317)
    await expect(page.locator('#resExtracted')).toHaveText(String(AUTHORITATIVE_SERVER_POINTS));

    // Open Leaderboard from results and verify the leaderboard shows the exact same server points
    await page.click('#btnLeaderboardResults');
    await expect(page.locator('#leaderboardModal')).toHaveClass(/active/);
    const lbScoreCell = page.locator('#leaderboardTableBody tr').first().locator('.col-pts');
    await expect(lbScoreCell).toHaveText(String(AUTHORITATIVE_SERVER_POINTS));
  });

  test('2. Shows gentle "Score not saved" message on 422 without leaking validation details', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('brainsweep_tutorial_seen_v1', '1');
      localStorage.setItem('brainsweep_practice_done_v1', '1');
      localStorage.setItem(
        'brainsweep_user',
        JSON.stringify({ username: 'ServerTester', email: 'st@example.com', marketingOptIn: false })
      );
    });

    await page.route('**/api/round/start', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          roundId: 'round_srv_e2e_422',
          token: 'v2.1.mockhmac',
          startedAtMs: Date.now(),
          difficulty: 'easy',
          targetCount: 12,
          seed: 1,
        }),
      })
    );
    await page.route('**/api/round/finish', (route) =>
      route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'too_fast' }),
      })
    );
    await page.route('**/api/leaderboard*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries: [] }) })
    );

    await page.goto('/?input=tap');
    await page.click('#btnStartGame');

    for (let step = 0; step < 12; step++) {
      const nextText = (await page.locator('#hudNextTarget').textContent()) || '';
      const targetVal = parseInt(nextText.replace('#', ''), 10);
      const pt = await page.evaluate((val) => {
        const info = window.__brainsweepInspect();
        const node = info.nodes.find((n) => n.value === val);
        if (!node) return null;
        const rect = document.getElementById('gameCanvas').getBoundingClientRect();
        return { x: rect.left + node.x, y: rect.top + node.y };
      }, targetVal);
      expect(pt).toBeTruthy();
      await page.mouse.click(pt.x, pt.y);
      await expect(page.locator('#hudExtracted')).toHaveText(`${step + 1}/12`);
    }

    await expect(page.locator('#resultsModal')).toHaveClass(/active/, { timeout: 10000 });
    await expect(page.locator('#resSaveNotice')).toBeVisible();
    await expect(page.locator('#resSaveNotice')).toHaveText('Score not saved');
  });
});
