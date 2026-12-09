import { test, expect } from '@playwright/test';

const TEST_PUB = 'pk_test_1234567890abcdef';

test.describe('Plan 007: Signed reward card and host reward postMessage', () => {
  test('1. Mocked finish response with reward displays reward card and posts reward event to parent', async ({ page, baseURL }) => {
    const origin = baseURL || 'http://localhost:4173';

    await page.route('**/api/entitlement*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          pub: TEST_PUB,
          plan: 'pro',
          features: { whitelabel: true, rewards: true, leaderboards: false, customEndCard: false },
          monthlyPlays: 50000,
          exp: Date.now() + 900000,
          signature: 'mock',
        }),
      })
    );

    await page.route('**/api/round/start', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ roundId: 'r-rew-1', token: 'tok-rew-1', startedAtMs: Date.now() }),
      })
    );

    await page.route('**/api/round/finish', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'ok',
          accepted: true,
          score: 12,
          timeMs: 12000,
          reward: {
            id: 'grant-1',
            label: '10% Off Your Next Order',
            token: 'signed.reward.token',
          },
        }),
      })
    );

    await page.setContent(`
      <!doctype html>
      <html>
        <body>
          <script>
            window.__bsMessages = [];
            window.addEventListener('message', (e) => {
              if (e.data && e.data.source === 'brainsweep') {
                window.__bsMessages.push(e.data);
              }
            });
          </script>
          <iframe id="bsFrame" src="${origin}/?embed=true&pub=${TEST_PUB}&difficulty=easy&input=tap" width="420" height="640"></iframe>
        </body>
      </html>
    `);

    const frame = page.frameLocator('#bsFrame');
    await expect(frame.locator('#btnTapToPlayAction')).toBeVisible();
    await frame.locator('#btnTapToPlayAction').click();

    const frameHandle = await page.locator('#bsFrame').elementHandle();
    const contentFrame = await frameHandle.contentFrame();
    await contentFrame.waitForFunction(() => window.__brainsweepInspect().status === 'playing');
    await page.waitForTimeout(200);

    for (let step = 0; step < 12; step++) {
      const nextText = (await frame.locator('#hudNextTarget').textContent()) || '';
      const targetVal = parseInt(nextText.replace('#', ''), 10);
      const pt = await contentFrame.evaluate((val) => {
        const node = window.__brainsweepInspect().nodes.find((n) => n.value === val);
        const rect = document.getElementById('gameCanvas').getBoundingClientRect();
        return node ? { x: rect.left + node.x, y: rect.top + node.y } : null;
      }, targetVal);
      const iframeBox = await page.locator('#bsFrame').boundingBox();
      await page.mouse.click(iframeBox.x + pt.x, iframeBox.y + pt.y);
      await expect(frame.locator('#hudExtracted')).toHaveText(`${step + 1}/12`);
    }

    await expect(frame.locator('#embedRewardCard')).toBeVisible();
    await expect(frame.locator('#embedRewardLabel')).toHaveText('10% Off Your Next Order');

    await page.waitForFunction(
      () => window.__bsMessages.some((m) => m.type === 'reward'),
      { timeout: 10000 }
    );
    const rewardMsg = await page.evaluate(() => window.__bsMessages.find((m) => m.type === 'reward'));
    expect(rewardMsg.payload.label).toBe('10% Off Your Next Order');
    expect(rewardMsg.payload.token).toBe('signed.reward.token');
  });
});
