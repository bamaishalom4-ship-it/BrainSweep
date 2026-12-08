import { test, expect } from '@playwright/test';

test.describe('BrainSweep smoke baseline', () => {
  test('1. Home loads cleanly with active setup modal and no page errors', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await expect(page).toHaveTitle(/BrainSweep/i);
    await expect(page.locator('#setupModal')).toHaveClass(/active/);
    await expect(page.locator('#gameCanvas')).toBeAttached();
    await expect(page.locator('#hudTimer')).toBeAttached();
    await expect(page.locator('#hudExtracted')).toBeAttached();
    await expect(page.locator('#btnTapToPlayAction')).toBeAttached();

    await page.waitForTimeout(3000);
    expect(errors).toEqual([]);
  });

  test('2. Embed mode loads with dataset.embed, no consent banner, and no unlicensed overlay', async ({ page }) => {
    await page.goto('/?embed=true&difficulty=hard&theme=green');

    const embedFlag = await page.evaluate(() => document.documentElement.dataset.embed);
    expect(embedFlag).toBe('true');

    await expect(page.locator('#cookieConsentBanner')).toBeHidden();
    await expect(page.locator('#unlicensedEmbedOverlay')).toBeHidden();
  });

  test('3. Sponsor params are sanitized and non-https brand_logo is rejected', async ({ page }) => {
    await page.goto(
      '/?embed=true&sponsor_text=%3Cb%3EHi%3C%2Fb%3E&brand_logo=http%3A%2F%2Finsecure.example%2Fx.png'
    );

    await expect(page.locator('#embedSponsorBar')).toBeVisible();
    const sponsorText = await page.locator('#embedSponsorTextEl').textContent();
    expect(sponsorText).toBe('bHi/b');
    expect(sponsorText).not.toContain('<');
    expect(sponsorText).not.toContain('>');

    await expect(page.locator('#embedBrandLogoImg')).toBeHidden();
  });

  test('4. Embed posts ready message to parent host frame', async ({ page, baseURL }) => {
    const targetUrl = `${baseURL || 'http://localhost:4173'}/?embed=true`;
    await page.setContent(`
      <!doctype html>
      <html>
        <body>
          <script>
            window.__bsMessages = [];
            window.addEventListener('message', (event) => {
              if (event.data && event.data.source === 'brainsweep') {
                window.__bsMessages.push(event.data);
              }
            });
          </script>
          <iframe id="bsFrame" src="${targetUrl}" width="400" height="640"></iframe>
        </body>
      </html>
    `);

    await page.waitForFunction(
      () => Array.isArray(window.__bsMessages) && window.__bsMessages.some((m) => m.type === 'ready'),
      { timeout: 10000 }
    );

    const messages = await page.evaluate(() => window.__bsMessages);
    const ready = messages.find((m) => m.type === 'ready');
    expect(ready).toBeTruthy();
    expect(ready.source).toBe('brainsweep');
  });

  test('5. No analytics request to Umami in embed mode without consent', async ({ page }) => {
    const umamiRequests = [];
    page.on('request', (req) => {
      if (req.url().includes('cloud.umami.is')) {
        umamiRequests.push(req.url());
      }
    });

    await page.goto('/?embed=true');
    await page.waitForTimeout(1500);

    expect(umamiRequests).toEqual([]);
  });

  test('6. Service worker registers on localhost', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('load');

    await page.waitForFunction(
      async () => {
        if (!('serviceWorker' in navigator)) return false;
        const reg = await navigator.serviceWorker.getRegistration();
        return Boolean(reg);
      },
      { timeout: 10000 }
    );

    const hasRegistration = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return Boolean(reg);
    });
    expect(hasRegistration).toBe(true);
  });
});
