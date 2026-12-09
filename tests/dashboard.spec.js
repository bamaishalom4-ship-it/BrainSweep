import { test, expect } from '@playwright/test';

const TEST_PUB = 'pk_test_1234567890abcdef';

test.describe('Plan 006: First-party event beacon and Publisher Dashboard', () => {
  test('1. Embed with pub and no consent sends game_start beacon without player ID', async ({ page }) => {
    const eventPayloads = [];

    await page.route('**/api/entitlement*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          pub: TEST_PUB,
          plan: 'free',
          features: { whitelabel: false, rewards: false, leaderboards: false, customEndCard: false },
          monthlyPlays: 5000,
          exp: Date.now() + 900000,
          signature: 'mock',
        }),
      })
    );

    await page.route('**/api/events', async (route) => {
      try {
        eventPayloads.push(route.request().postDataJSON());
      } catch {
        // ignore non-json
      }
      await route.fulfill({ status: 204, body: '' });
    });

    await page.goto(`/?embed=true&pub=${TEST_PUB}`);
    await page.click('#btnTapToPlayAction');
    await page.waitForTimeout(400);

    const startEvents = eventPayloads.filter((p) => p && p.type === 'game_start');
    expect(startEvents.length).toBe(1);
    expect(startEvents[0].pub).toBe(TEST_PUB);
    expect(startEvents[0].consentedPlayerId).toBeUndefined();
  });

  test('2. Publisher dashboard renders stats and inline SVG charts from mocked API', async ({ page }) => {
    await page.route('**/api/dashboard/summary*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          publisher: { pubKey: TEST_PUB, name: 'Lagos Daily', plan: 'pro', monthlyPlayLimit: 50000 },
          range: { from: '2026-12-01', to: '2026-12-09' },
          totals: {
            embedLoads: 420,
            roundsStarted: 200,
            roundsCompleted: 160,
            completionRate: 80,
            rewardsClaimed: 24,
            ctaClicks: 38,
            returningPlayers: 95,
          },
          avgScoreByDifficulty: { easy: 10.2, medium: 14.1, hard: 16.5 },
          daily: [
            { day: '2026-12-08', embedLoads: 200, roundsStarted: 95, roundsCompleted: 75, rewardsClaimed: 10, ctaClicks: 18, uniquePlayers: 45 },
            { day: '2026-12-09', embedLoads: 220, roundsStarted: 105, roundsCompleted: 85, rewardsClaimed: 14, ctaClicks: 20, uniquePlayers: 50 },
          ],
        }),
      });
    });

    await page.goto('/dashboard/');
    await page.fill('#inpToken', 'bst_mock_token_123');
    await page.click('#btnLoadDashboard');

    await expect(page.locator('#statEmbedLoads')).toHaveText('420');
    await expect(page.locator('#statRoundsStarted')).toHaveText('200');
    await expect(page.locator('#statCompletionRate')).toHaveText('80%');
    await expect(page.locator('#statRewardsClaimed')).toHaveText('24');
    await expect(page.locator('#statCtaClicks')).toHaveText('38');
    await expect(page.locator('svg.sparkline')).toHaveCount(4);
  });
});
