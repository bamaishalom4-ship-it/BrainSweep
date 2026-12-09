import { test, expect } from '@playwright/test';

const TEST_PUB = 'pk_test_9988776655443322';

test.describe('Plan 008: Billing UI, 80% dashboard usage warning, pricing table & draft terms', () => {
  test('1. Dashboard shows soft 80% monthly usage warning banner when usage.warningAt80 is true', async ({ page }) => {
    await page.route('**/api/dashboard/summary*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          publisher: { pubKey: TEST_PUB, name: 'Lagos Daily', plan: 'free', monthlyPlayLimit: 5000 },
          usage: { monthPlays: 4300, limit: 5000, percentUsed: 86, warningAt80: true },
          range: { from: '2026-12-01', to: '2026-12-09' },
          totals: {
            embedLoads: 5000,
            roundsStarted: 4300,
            roundsCompleted: 3200,
            completionRate: 74,
            rewardsClaimed: 0,
            ctaClicks: 0,
            returningPlayers: 900,
          },
          avgScoreByDifficulty: { easy: 9.5, medium: 12.2, hard: 15.0 },
          daily: [
            { day: '2026-12-09', embedLoads: 500, roundsStarted: 430, roundsCompleted: 320, rewardsClaimed: 0, ctaClicks: 0, uniquePlayers: 120 },
          ],
        }),
      });
    });

    await page.goto('/dashboard/');
    await page.fill('#inpToken', 'bst_mock_token_123');
    await page.click('#btnLoadDashboard');

    const banner = page.locator('#usageWarningBanner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('86%');
    await expect(banner).toContainText('4,300');
  });

  test('2. Get-started page shows NGN prices and calls Paystack checkout endpoint for Pro', async ({ page }) => {
    let checkoutBody = null;

    await page.route('**/api/publishers/register', async (route) => {
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          pubKey: TEST_PUB,
          dashboardToken: 'bst_test_token_once',
          plan: 'free',
          requestedPlan: 'pro',
        }),
      });
    });

    await page.route('**/api/billing/checkout', async (route) => {
      checkoutBody = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'mock_stop_redirect',
        }),
      });
    });

    await page.goto('/get-started/');
    await expect(page.locator('#selPubPlan')).toContainText('₦15,000/mo');
    await expect(page.locator('#selPubPlan')).toContainText('₦50,000/mo');

    await page.fill('#inpPubName', 'Test Publisher');
    await page.fill('#inpPubEmail', 'team@example.com');
    await page.fill('#inpPubDomains', 'example.com');
    await page.selectOption('#selPubPlan', 'pro');
    await page.click('#btnCreatePublisher');

    await expect(page.locator('#signupResult')).toBeVisible();
    await expect(page.locator('#outPubKey')).toHaveText(TEST_PUB);
    await expect(page.locator('#btnStartPaystackCheckout')).toBeVisible();

    await page.click('#btnStartPaystackCheckout');
    await expect.poll(() => checkoutBody).not.toBeNull();
    expect(checkoutBody).toMatchObject({ pubKey: TEST_PUB, plan: 'pro', interval: 'monthly' });
  });

  test('3. Developer Kit shows Pricing table and Terms page shows DRAFT billing section', async ({ page }) => {
    await page.goto('/developers/');
    await expect(page.locator('body')).toContainText('PUBLISHER PLANS & PRICING (NGN)');
    await expect(page.locator('body')).toContainText('₦15,000 / mo');
    await expect(page.locator('body')).toContainText('₦50,000 / mo');

    await page.goto('/terms-of-service/');
    await expect(page.locator('body')).toContainText('DRAFT — OWNER APPROVAL REQUIRED');
    await expect(page.locator('body')).toContainText('7-day grace period');
    await expect(page.locator('body')).toContainText('VAT');
  });
});
