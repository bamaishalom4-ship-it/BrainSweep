import { test, expect } from '@playwright/test';

test.describe('Part A: Compact round HUD, pause menu, mode instruction, and 320x420 fit', () => {
  test('1. Thin round bar, pause menu pauses timer, Next target is largest text, and no bottom truncation', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('brainsweep_tutorial_seen_v1', '1');
    });

    await page.goto('/');
    await page.click('#btnStartGame');
    await expect(page.locator('body')).toHaveClass(/playing-active/);

    // Brand and old top-actions hidden during active round; pause button visible with >= 44px target
    await expect(page.locator('.top-bar .brand')).toBeHidden();
    await expect(page.locator('.top-bar .top-actions')).toBeHidden();
    const pauseBtn = page.locator('#btnPauseRound');
    await expect(pauseBtn).toBeVisible();
    const pauseBox = await pauseBtn.boundingBox();
    expect(pauseBox.width).toBeGreaterThanOrEqual(44);
    expect(pauseBox.height).toBeGreaterThanOrEqual(44);

    // Instruction matches Flick mode by default
    await expect(page.locator('#extractionModeInstruction')).toHaveText('FLICK TO THE DROP ZONE');

    // Next target #N is the largest text in the round view
    const sizes = await page.evaluate(() => ({
      target: parseFloat(getComputedStyle(document.getElementById('hudNextTarget')).fontSize),
      timer: parseFloat(getComputedStyle(document.getElementById('hudTimer')).fontSize),
      found: parseFloat(getComputedStyle(document.getElementById('hudExtracted')).fontSize),
      pace: parseFloat(getComputedStyle(document.getElementById('hudPace')).fontSize),
    }));
    expect(sizes.target).toBeGreaterThan(sizes.timer);
    expect(sizes.target).toBeGreaterThan(sizes.found);
    expect(sizes.target).toBeGreaterThan(sizes.pace);

    // Bottom strip is short and never truncated
    const trayText = page.locator('#trayStatusText');
    await expect(trayText).toHaveText('Skip the decoys');
    const clipped = await trayText.evaluate((el) => el.scrollWidth > el.clientWidth + 2);
    expect(clipped).toBe(false);

    // Pause menu pauses the timer and exposes Locate, Sound, How to play, Reset, Home
    await pauseBtn.click();
    await expect(page.locator('#pauseMenuOverlay')).toBeVisible();
    const t1 = await page.locator('#hudTimer').textContent();
    await page.waitForTimeout(350);
    const t2 = await page.locator('#hudTimer').textContent();
    expect(t2).toBe(t1);

    await expect(page.locator('#btnPauseLocate')).toBeVisible();
    await expect(page.locator('#btnPauseSound')).toBeVisible();
    await expect(page.locator('#btnPauseInfo')).toBeVisible();
    await expect(page.locator('#btnPauseReset')).toBeVisible();
    await expect(page.locator('#btnPauseHome')).toBeVisible();

    // Resume closes pause menu and timer ticks again
    await page.click('#btnPauseResume');
    await expect(page.locator('#pauseMenuOverlay')).toBeHidden();
    await page.waitForTimeout(350);
    const t3 = await page.locator('#hudTimer').textContent();
    expect(t3).not.toBe(t1);
  });

  test('2. Tap mode shows Tap in order and 320x420 embed thin bar fits cleanly', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 420 });
    await page.goto('/?embed=true&input=tap');
    await page.click('#btnTapToPlayAction');

    await expect(page.locator('#extractionModeInstruction')).toHaveText('TAP IN ORDER');
    const barFits = await page.evaluate(() => {
      const bar = document.querySelector('.top-bar');
      const rect = bar.getBoundingClientRect();
      return { width: rect.width, overflow: bar.scrollWidth > bar.clientWidth + 2 };
    });
    expect(barFits.width).toBeLessThanOrEqual(320);
    expect(barFits.overflow).toBe(false);
  });
});
