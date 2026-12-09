import { test, expect } from '@playwright/test';

const VIEWPORTS = [
  { name: '320x420-embed', width: 320, height: 420, embed: true },
  { name: '360x640', width: 360, height: 640, embed: false },
  { name: '360x800', width: 360, height: 800, embed: false },
  { name: '390x844', width: 390, height: 844, embed: false },
  { name: '1280x800', width: 1280, height: 800, embed: false },
  { name: '640x360-landscape', width: 640, height: 360, embed: false },
];

async function assertResultsFitNoScroll(page) {
  await expect(page.locator('#resultsModal')).toHaveClass(/active/, { timeout: 10000 });
  // Wait one frame for syncResultsLayoutFit to settle
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  const metrics = await page.evaluate(() => {
    const doc = document.documentElement;
    const card = document.getElementById('resultsCard');
    const headline = document.getElementById('resultHeadline');
    const scoreEl = document.getElementById('resExtracted');
    const primaryBtn = document.getElementById('btnPlayAgain');
    const shareBtn = document.getElementById('btnShareResult');
    const homeBtn = document.getElementById('btnChangeConfig');

    const cardRect = card.getBoundingClientRect();
    const btnRect = primaryBtn.getBoundingClientRect();
    const shareRect =
      shareBtn && !shareBtn.hidden && getComputedStyle(shareBtn).display !== 'none'
        ? shareBtn.getBoundingClientRect()
        : null;
    const homeRect =
      homeBtn && !homeBtn.hidden && getComputedStyle(homeBtn).display !== 'none'
        ? homeBtn.getBoundingClientRect()
        : null;

    const headlineStyle = getComputedStyle(headline);
    const scoreStyle = getComputedStyle(scoreEl);
    const headlineLineH = parseFloat(headlineStyle.lineHeight) || parseFloat(headlineStyle.fontSize) * 1.3;

    return {
      docScrollH: doc.scrollHeight,
      docClientH: doc.clientHeight,
      docScrollW: doc.scrollWidth,
      docClientW: doc.clientWidth,
      cardScrollH: card.scrollHeight,
      cardClientH: card.clientHeight,
      cardScrollW: card.scrollWidth,
      cardClientW: card.clientWidth,
      vh: window.innerHeight,
      vw: window.innerWidth,
      cardTop: cardRect.top,
      cardBottom: cardRect.bottom,
      cardLeft: cardRect.left,
      cardRight: cardRect.right,
      primaryRect: {
        top: btnRect.top,
        bottom: btnRect.bottom,
        left: btnRect.left,
        right: btnRect.right,
        height: btnRect.height,
        width: btnRect.width,
      },
      shareRect: shareRect
        ? { bottom: shareRect.bottom, height: shareRect.height, right: shareRect.right }
        : null,
      homeRect: homeRect
        ? { bottom: homeRect.bottom, height: homeRect.height, right: homeRect.right }
        : null,
      headlineHeight: headline.getBoundingClientRect().height,
      headlineMaxSingleLine: headlineLineH * 1.6,
      headlineFontSize: parseFloat(headlineStyle.fontSize),
      scoreFontSize: parseFloat(scoreStyle.fontSize),
    };
  });

  // Zero page scroll & zero inner card scroll
  expect(metrics.docScrollH).toBeLessThanOrEqual(metrics.docClientH + 1);
  expect(metrics.docScrollW).toBeLessThanOrEqual(metrics.docClientW + 1);
  expect(metrics.cardScrollH).toBeLessThanOrEqual(metrics.cardClientH + 1);
  expect(metrics.cardScrollW).toBeLessThanOrEqual(metrics.cardClientW + 1);

  // Card stays inside viewport bounds
  expect(metrics.cardTop).toBeGreaterThanOrEqual(-1);
  expect(metrics.cardBottom).toBeLessThanOrEqual(metrics.vh + 1);
  expect(metrics.cardLeft).toBeGreaterThanOrEqual(-1);
  expect(metrics.cardRight).toBeLessThanOrEqual(metrics.vw + 1);

  // Primary CTA fully visible and >= 44px tall
  expect(metrics.primaryRect.height).toBeGreaterThanOrEqual(44);
  expect(metrics.primaryRect.top).toBeGreaterThanOrEqual(0);
  expect(metrics.primaryRect.bottom).toBeLessThanOrEqual(metrics.vh + 1);
  expect(metrics.primaryRect.left).toBeGreaterThanOrEqual(0);
  expect(metrics.primaryRect.right).toBeLessThanOrEqual(metrics.vw + 1);

  // Visible secondary buttons >= 44px and inside viewport
  if (metrics.shareRect) {
    expect(metrics.shareRect.height).toBeGreaterThanOrEqual(44);
    expect(metrics.shareRect.bottom).toBeLessThanOrEqual(metrics.vh + 1);
    expect(metrics.shareRect.right).toBeLessThanOrEqual(metrics.vw + 1);
  }
  if (metrics.homeRect) {
    expect(metrics.homeRect.height).toBeGreaterThanOrEqual(44);
    expect(metrics.homeRect.bottom).toBeLessThanOrEqual(metrics.vh + 1);
    expect(metrics.homeRect.right).toBeLessThanOrEqual(metrics.vw + 1);
  }

  // Title single-line and score strictly largest
  expect(metrics.headlineHeight).toBeLessThanOrEqual(metrics.headlineMaxSingleLine);
  expect(metrics.scoreFontSize).toBeGreaterThan(metrics.headlineFontSize);
}

async function tapNTargets(page, count) {
  const hudInit = (await page.locator('#hudExtracted').textContent()) || '0/12';
  const totalStr = hudInit.split('/')[1] || '12';
  const canvas = page.locator('#gameCanvas');
  for (let step = 0; step < count; step++) {
    const expectedText = `${step + 1}/${totalStr}`;
    for (let attempt = 0; attempt < 5; attempt++) {
      const nextText = (await page.locator('#hudNextTarget').textContent()) || '';
      const targetVal = parseInt(nextText.replace('#', ''), 10);
      const pt = await page.evaluate((val) => {
        const info = window.__brainsweepInspect();
        const node = info.nodes.find((n) => n.value === val);
        if (!node) return null;
        const canvasEl = document.getElementById('gameCanvas');
        const rect = canvasEl.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        const logicalW = canvasEl.width / dpr || rect.width;
        const logicalH = canvasEl.height / dpr || rect.height;
        return {
          x: node.x * (rect.width / logicalW),
          y: node.y * (rect.height / logicalH),
        };
      }, targetVal);
      if (pt) {
        await canvas.click({ position: { x: pt.x, y: pt.y }, force: true });
      }
      const cur = (await page.locator('#hudExtracted').textContent()) || '';
      if (cur === expectedText) break;
    }
    await expect(page.locator('#hudExtracted')).toHaveText(expectedText);
  }
}

async function stubCommonApis(page, { reward = null, leaderboard = null } = {}) {
  await page.route('**/api/round/start', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        roundId: 'fix1-round-1',
        token: 'v2.1.mock',
        startedAtMs: Date.now(),
        difficulty: 'easy',
        targetCount: 12,
        seed: 1,
      }),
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
        found: 12,
        points: 1170,
        timeMs: 28000,
        ...(reward ? { reward } : {}),
      }),
    })
  );
  await page.route('**/api/leaderboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        entries:
          leaderboard !== null
            ? leaderboard
            : [
                { position: 1, username: 'Alpha', score: 1040, foundCount: 12, timeMs: 31000 },
                { position: 2, username: 'Beta', score: 980, foundCount: 12, timeMs: 35000 },
              ],
      }),
    })
  );
  await page.route('https://script.google.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'ok', entries: [] }) })
  );
}

test.describe('Fix 1: Viewport-fit no-scroll end screens across viewports and states', () => {
  for (const vp of VIEWPORTS) {
    test(`Fits without scroll at ${vp.name} for Cleared (New Best), Time Expired, and Promo Strip`, async ({
      page,
    }, testInfo) => {
      // Run viewport matrix once (skip duplicate mobile project for explicit viewport tests)
      if (testInfo.project.name === 'mobile') test.skip();

      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.addInitScript(() => {
        localStorage.setItem('brainsweep_tutorial_seen_v1', '1');
        localStorage.setItem('brainsweep_practice_done_v1', '1');
        localStorage.setItem(
          'brainsweep_user',
          JSON.stringify({ username: 'kubo', email: 'k@example.com', marketingOptIn: false })
        );
        localStorage.setItem(
          'brainsweep_best_v2',
          JSON.stringify({ easy: { extracted: 12, max: 12, time: 35, total: 12, bestPoints: 1040 } })
        );
      });

      await stubCommonApis(page, {
        reward: vp.embed
          ? { id: 'rew-1', label: '10% Off Your Order', code: 'SWEEP10', token: 'tok' }
          : null,
      });

      const url = vp.embed ? '/?embed=true&input=tap' : '/?input=tap';
      await page.goto(url);

      // 1. All Found / Cleared + New Best (or Embed Reward)
      if (vp.embed) {
        await page.click('#btnTapToPlayAction');
      } else {
        await page.click('#btnStartGame');
      }
      await tapNTargets(page, 12);
      await assertResultsFitNoScroll(page);

      if (vp.embed) {
        await expect(page.locator('#embedRewardCard')).toBeVisible();
        await expect(page.locator('#resultsTelemetrySection')).toBeHidden();
        await assertResultsFitNoScroll(page);
      } else {
        await expect(page.locator('#resComparisonLine')).toContainText('New best +');
      }

      if (vp.name === '360x800') {
        await page.screenshot({ path: 'tests/__screenshots__/results-cleared-new-best-360x800.png' });
      }

      // 2. Time Expired (partial extraction)
      if (!vp.embed) {
        await page.click('#btnChangeConfig');
        await page.click('#btnStartGame');
      } else {
        await page.click('#btnPlayAgain');
      }
      await tapNTargets(page, 4);
      await page.evaluate(() => window.__brainsweepInspect().triggerTimeExpiredForTest());
      await assertResultsFitNoScroll(page);
      await expect(page.locator('#resultHeadline')).toContainText('4/');

      if (vp.name === '360x800') {
        await page.screenshot({ path: 'tests/__screenshots__/results-time-expired-360x800.png' });
      }
    });
  }

  test('Daily Sweep complete, Daily already played (practice), Reminder offer strip, Offline/no-rank & Large Numbers fit at 360x800', async ({
    page,
  }, testInfo) => {
    if (testInfo.project.name === 'mobile') test.skip();

    await page.setViewportSize({ width: 360, height: 800 });
    await page.addInitScript(() => {
      localStorage.setItem('brainsweep_tutorial_seen_v1', '1');
      localStorage.setItem('brainsweep_practice_done_v1', '1');
      localStorage.setItem('brainsweep_completed_rounds_v1', '1');
      localStorage.setItem(
        'brainsweep_user',
        JSON.stringify({ username: 'kubo', email: 'k@example.com', marketingOptIn: false })
      );
      localStorage.setItem(
        'brainsweep_settings_v1',
        JSON.stringify({ largeNumbers: true, reducedMotion: true, tapMode: true, dailyReminder: false })
      );
    });

    await stubCommonApis(page, { leaderboard: [] });
    await page.goto('/?input=tap');

    // Play Daily Sweep -> 2nd completed round triggers Daily Reminder one-line strip replacing chart
    await page.click('#btnStartDailySweep');
    await tapNTargets(page, 12);
    await assertResultsFitNoScroll(page);
    await expect(page.locator('#resultBadge')).toContainText('DAILY #');
    await expect(page.locator('#reminderOfferCard')).toBeVisible();
    await expect(page.locator('#resultsTelemetrySection')).toBeHidden();
    await expect(page.locator('#resRankLine')).toBeHidden();
    await page.screenshot({ path: 'tests/__screenshots__/results-daily-reminder-360x800.png' });

    // Dismiss reminder -> chart returns cleanly with zero overflow
    await page.click('#btnDismissReminderOffer');
    await expect(page.locator('#reminderOfferCard')).toBeHidden();
    await assertResultsFitNoScroll(page);

    // Replay Daily Sweep (Already Played -> Practice badge) + large root font size (20px)
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '20px';
    });
    await page.click('#btnChangeConfig');
    await page.click('#btnStartDailySweep');
    await tapNTargets(page, 3);
    await page.evaluate(() => window.__brainsweepInspect().triggerTimeExpiredForTest());
    await expect(page.locator('#resultBadge')).toContainText('PRACTICE');
    await assertResultsFitNoScroll(page);
  });
});
