import { test, expect } from '@playwright/test';

test.describe('Part E: Settings collapsible groups, brand-new defaults, Done visibility & semantic colors', () => {
  test('1. Brand-new player defaults are OFF (Large numbers, Reduced motion, Tap mode, Daily reminder), collapsible groups persist, and Done is visible without scrolling', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();

    await page.click('#navBtnSettings');
    await expect(page.locator('#settingsModal')).toHaveClass(/active/);

    // Brand-new player defaults
    await expect(page.locator('#settingLargeNumbersValue')).toHaveText('OFF');
    await expect(page.locator('#settingReducedMotionValue')).toHaveText('OFF');
    await expect(page.locator('#settingTapModeValue')).toHaveText('OFF');
    await expect(page.locator('#settingDailyReminderValue')).toHaveText('OFF');

    // Done button is visible within the viewport without scrolling
    const doneInView = await page.locator('#btnCancelSettings').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.height >= 44 && r.bottom <= window.innerHeight + 1 && r.top >= 0;
    });
    expect(doneInView).toBe(true);

    // Three collapsible sections exist and Show Tutorial Again is at the bottom
    await expect(page.locator('#btnSettingsGroupPlay')).toBeVisible();
    await expect(page.locator('#btnSettingsGroupComfort')).toBeVisible();
    await expect(page.locator('#btnSettingsGroupReminders')).toBeVisible();
    await expect(page.locator('#btnSettingShowTutorial')).toBeVisible();

    // Collapse Play section, reload, and verify closed state persists
    await page.click('#btnSettingsGroupPlay');
    await expect(page.locator('#btnSettingsGroupPlay')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#settingsGroupPlayPanel')).toBeHidden();

    await page.reload();
    await page.click('#navBtnSettings');
    await expect(page.locator('#btnSettingsGroupPlay')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#settingsGroupPlayPanel')).toBeHidden();
    await expect(page.locator('#btnSettingsGroupComfort')).toHaveAttribute('aria-expanded', 'true');
  });

  test('2. Semantic feedback CSS variables are defined in both Retro and Clean skins', async ({ page }) => {
    await page.goto('/');
    const retroVars = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return {
        success: cs.getPropertyValue('--feedback-success').trim(),
        error: cs.getPropertyValue('--feedback-error').trim(),
        gold: cs.getPropertyValue('--feedback-gold').trim(),
      };
    });
    expect(retroVars.success).toBeTruthy();
    expect(retroVars.error).toBeTruthy();
    expect(retroVars.gold).toBeTruthy();

    await page.goto('/?skin=clean');
    const cleanVars = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return {
        success: cs.getPropertyValue('--feedback-success').trim(),
        error: cs.getPropertyValue('--feedback-error').trim(),
        gold: cs.getPropertyValue('--feedback-gold').trim(),
      };
    });
    expect(cleanVars.success).toBeTruthy();
    expect(cleanVars.error).toBeTruthy();
    expect(cleanVars.gold).toBeTruthy();
  });
});
