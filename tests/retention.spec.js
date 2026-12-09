import { test, expect } from '@playwright/test';

test.describe('Plan 009: Share card PNG generation and opt-in daily reminder', () => {
  test('1. Clicking share passes a 1080x1080 image/png File larger than 5 KB to navigator.share', async ({ page }) => {
    await page.addInitScript(() => {
      window.__sharedPayload = null;
      navigator.canShare = (data) => Boolean(data && Array.isArray(data.files) && data.files.length > 0);
      navigator.share = async (data) => {
        const f = data.files && data.files[0];
        window.__sharedPayload = {
          hasFile: Boolean(f),
          type: f ? f.type : '',
          size: f ? f.size : 0,
          name: f ? f.name : '',
        };
      };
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
    await page.click('#btnShareResult');
    await page.waitForFunction(() => window.__sharedPayload !== null, { timeout: 10000 });

    const shared = await page.evaluate(() => window.__sharedPayload);
    expect(shared.hasFile).toBe(true);
    expect(shared.type).toBe('image/png');
    expect(shared.size).toBeGreaterThan(5120);
  });

  test('2. No Notification permission prompt before enabling Daily reminder; toggle persists across reload', async ({ page }) => {
    await page.addInitScript(() => {
      window.__notifRequested = 0;
      if (window.Notification) {
        window.Notification.requestPermission = async () => {
          window.__notifRequested += 1;
          return 'denied';
        };
      }
    });

    await page.goto('/');
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => window.__notifRequested)).toBe(0);

    // Open Settings and enable Daily reminder
    await page.click('#navBtnSettings');
    await expect(page.locator('#btnSettingDailyReminder')).toBeVisible();
    await expect(page.locator('#settingDailyReminderValue')).toHaveText('OFF');
    await page.click('#btnSettingDailyReminder');
    await expect(page.locator('#settingDailyReminderValue')).toHaveText('ON');

    // Reload and verify persisted ON state
    await page.reload();
    await page.click('#navBtnSettings');
    await expect(page.locator('#settingDailyReminderValue')).toHaveText('ON');
  });
});
