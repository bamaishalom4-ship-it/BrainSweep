import { test, expect } from '@playwright/test';

const TEST_PUB = 'pk_test_1234567890abcdef';

test.describe('Plan 004: Client entitlement enforcement and Developer Kit pub key', () => {
  test('1. Free plan shows creator credit even if ?whitelabel=1 is passed', async ({ page }) => {
    await page.route('**/api/entitlement*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          pub: TEST_PUB,
          plan: 'free',
          features: { whitelabel: false, rewards: false, leaderboards: false, customEndCard: false },
          monthlyPlays: 5000,
          exp: Date.now() + 900000,
          signature: 'mock_sig',
        }),
      });
    });

    await page.goto(`/?embed=true&pub=${TEST_PUB}&whitelabel=1`);
    await expect(page.locator('#embedCreatorCredit')).toBeVisible();
  });

  test('2. Pro plan with whitelabel hides creator credit', async ({ page }) => {
    await page.route('**/api/entitlement*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          pub: TEST_PUB,
          plan: 'pro',
          features: { whitelabel: true, rewards: true, leaderboards: false, customEndCard: false },
          monthlyPlays: 50000,
          exp: Date.now() + 900000,
          signature: 'mock_sig',
        }),
      });
    });

    await page.goto(`/?embed=true&pub=${TEST_PUB}`);
    await expect(page.locator('#embedCreatorCredit')).toBeHidden();
  });

  test('3. Failed entitlement fetch falls back to free and shows creator credit', async ({ page }) => {
    await page.route('**/api/entitlement*', async (route) => {
      await route.abort('failed');
    });

    await page.goto(`/?embed=true&pub=${TEST_PUB}&whitelabel=1`);
    await expect(page.locator('#embedCreatorCredit')).toBeVisible();
  });

  test('4. Developer Kit outputs data-pub when Publisher key is entered', async ({ page }) => {
    await page.goto('/developers/');
    await page.fill('#inpPubKey', TEST_PUB);
    const snippet = await page.locator('#codeOutput').textContent();
    expect(snippet).toContain(`data-pub="${TEST_PUB}"`);
  });

  test('5. Unregistered domain is blocked from framing when frame-ancestors excludes it', async ({ page, baseURL }) => {
    const origin = baseURL || 'http://localhost:4173';
    await page.route('**/embed**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        headers: {
          'Content-Security-Policy': "default-src 'self'; frame-ancestors https://registered-only.example;",
        },
        body: '<!doctype html><html><body><div id="framedOk">OK</div></body></html>',
      });
    });

    await page.setContent(`
      <!doctype html>
      <html>
        <body>
          <iframe id="blockedFrame" src="${origin}/embed?pub=${TEST_PUB}" width="400" height="400"></iframe>
        </body>
      </html>
    `);

    await page.waitForTimeout(800);
    const framedCount = await page.frameLocator('#blockedFrame').locator('#framedOk').count().catch(() => 0);
    expect(framedCount).toBe(0);
  });
});
