import { test, expect } from '@playwright/test';

test.describe('Plan 002: Widget shell, compact embed, and host messaging', () => {
  test('1. Compact embed fits cleanly at 320x420, 360x480, 400x640, and 640x640', async ({ page }) => {
    const sizes = [
      { width: 320, height: 420 },
      { width: 360, height: 480 },
      { width: 400, height: 640 },
      { width: 640, height: 640 },
    ];

    for (const size of sizes) {
      await page.setViewportSize(size);
      await page.goto('/?embed=true');
      await expect(page.locator('#btnTapToPlayAction')).toBeVisible();
      await expect(page.locator('.extracted-tray')).toBeVisible();
      await expect(page.locator('#brandSubtitle')).toBeHidden();

      const box = await page.locator('#btnTapToPlayAction').boundingBox();
      expect(box, `Tap to Play button box at ${size.width}x${size.height}`).toBeTruthy();
      expect(box.y, `top >= 0 at ${size.width}x${size.height}`).toBeGreaterThanOrEqual(0);
      expect(box.x, `left >= 0 at ${size.width}x${size.height}`).toBeGreaterThanOrEqual(0);
      expect(
        box.y + box.height,
        `bottom <= ${size.height} at ${size.width}x${size.height}`
      ).toBeLessThanOrEqual(size.height + 1);
      expect(
        box.x + box.width,
        `right <= ${size.width} at ${size.width}x${size.height}`
      ).toBeLessThanOrEqual(size.width + 1);

      const overflow = await page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
      }));
      expect(
        overflow.scrollHeight,
        `scrollHeight <= innerHeight at ${size.width}x${size.height}`
      ).toBeLessThanOrEqual(overflow.innerHeight);
    }
  });

  test('2. Auto-resize reports numeric height > 200 when autoresize=1', async ({ page, baseURL }) => {
    const origin = baseURL || 'http://localhost:4173';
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
          <iframe id="bsFrame" src="${origin}/?embed=true&autoresize=1" width="400" height="520"></iframe>
        </body>
      </html>
    `);

    await page.waitForFunction(
      () => Array.isArray(window.__bsMessages) && window.__bsMessages.some((m) => m.type === 'resize'),
      { timeout: 10000 }
    );

    const resizeMsg = await page.evaluate(() =>
      window.__bsMessages.find((m) => m.type === 'resize')
    );
    expect(typeof resizeMsg.payload.height).toBe('number');
    expect(resizeMsg.payload.height).toBeGreaterThan(200);
  });

  test('3. Inbound host commands support get_state and validate set_theme', async ({ page, baseURL }) => {
    const origin = baseURL || 'http://localhost:4173';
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
          <iframe id="bsFrame" src="${origin}/?embed=true" width="400" height="600"></iframe>
        </body>
      </html>
    `);

    await page.waitForFunction(
      () => window.__bsMessages.some((m) => m.type === 'ready'),
      { timeout: 10000 }
    );

    await page.evaluate(() => {
      const frame = document.getElementById('bsFrame');
      frame.contentWindow.postMessage({ source: 'brainsweep-host', type: 'get_state' }, '*');
      frame.contentWindow.postMessage(
        { source: 'brainsweep-host', type: 'set_theme', value: '<script>' },
        '*'
      );
      frame.contentWindow.postMessage(
        { source: 'brainsweep-host', type: 'set_theme', value: 'green' },
        '*'
      );
    });

    await page.waitForFunction(
      () =>
        window.__bsMessages.some((m) => m.type === 'state') &&
        window.__bsMessages.filter((m) => m.type === 'ack' && m.payload.type === 'set_theme').length >= 2,
      { timeout: 10000 }
    );

    const msgs = await page.evaluate(() => window.__bsMessages);
    const stateMsg = msgs.find((m) => m.type === 'state');
    expect(stateMsg.payload.status).toBe('ready');
    expect(stateMsg.payload.difficulty).toBe('easy');

    const themeAcks = msgs.filter((m) => m.type === 'ack' && m.payload.type === 'set_theme');
    expect(themeAcks[0].payload.ok).toBe(false);
    expect(themeAcks[1].payload.ok).toBe(true);
  });

  test('5. Tap mode extracts the active target number on click', async ({ page }) => {
    await page.goto('/?embed=true&input=tap');
    await expect(page.locator('#btnTapToPlayAction')).toBeVisible();
    await page.click('#btnTapToPlayAction');

    await page.waitForFunction(
      () => window.__brainsweepInspect && window.__brainsweepInspect().status === 'playing'
    );

    const beforeCount = parseInt((await page.locator('#hudExtracted').textContent()) || '0', 10);
    const nextText = (await page.locator('#hudNextTarget').textContent()) || '';
    const targetVal = parseInt(nextText.replace('#', ''), 10);
    expect(Number.isFinite(targetVal)).toBe(true);

    const clickPt = await page.evaluate((val) => {
      const info = window.__brainsweepInspect();
      const node = info.nodes.find((n) => n.value === val);
      const rect = document.getElementById('gameCanvas').getBoundingClientRect();
      if (!node) return null;
      return { x: rect.left + node.x, y: rect.top + node.y };
    }, targetVal);

    expect(clickPt).toBeTruthy();
    await page.mouse.click(clickPt.x, clickPt.y);

    await expect(page.locator('#hudExtracted')).toHaveText(new RegExp(`^${beforeCount + 1}(?:/\\d+)?$`));
  });

  test('6. Touch-action is pan-y on embed chrome, none on canvas, and unchanged on non-embed home', async ({ page }) => {
    await page.goto('/?embed=true');
    const embedTouch = await page.evaluate(() => ({
      topBar: getComputedStyle(document.querySelector('.top-bar')).touchAction,
      canvas: getComputedStyle(document.getElementById('gameCanvas')).touchAction,
    }));
    expect(embedTouch.topBar).toBe('pan-y');
    expect(embedTouch.canvas).toBe('none');

    await page.goto('/');
    const homeTouch = await page.evaluate(() => ({
      topBar: getComputedStyle(document.querySelector('.top-bar')).touchAction,
      canvas: getComputedStyle(document.getElementById('gameCanvas')).touchAction,
    }));
    expect(homeTouch.topBar).not.toBe('pan-y');
    expect(homeTouch.canvas).toBe('none');
  });

  test('7. widget.js launcher opens lazy iframe, Escape closes and returns focus; inline inserts into target', async ({ page, baseURL }) => {
    const origin = baseURL || 'http://localhost:4173';

    // Launcher mode
    await page.goto(`${origin}/`);
    await page.setContent(`
      <!doctype html>
      <html>
        <body>
          <script src="${origin}/widget.js" data-mode="launcher" data-label="Play"></script>
        </body>
      </html>
    `);

    const launcher = page.locator('button.bsw-launcher');
    await expect(launcher).toBeVisible();
    await expect(launcher).toHaveText('Play');
    await expect(page.locator('iframe.bsw-iframe')).toHaveCount(0);

    await launcher.click();
    const frame = page.locator('iframe.bsw-iframe');
    await expect(frame).toBeVisible();
    const src = await frame.getAttribute('src');
    expect(src).toContain('embed=true');
    expect(src).toContain('autoresize=1');

    await page.keyboard.press('Escape');
    await expect(page.locator('.bsw-panel')).toBeHidden();
    const focusedClass = await page.evaluate(() => document.activeElement?.className || '');
    expect(focusedClass).toContain('bsw-launcher');

    // Inline mode
    await page.setContent(`
      <!doctype html>
      <html>
        <body>
          <div id="slot"></div>
          <script src="${origin}/widget.js" data-mode="inline" data-target="#slot"></script>
        </body>
      </html>
    `);

    const inlineFrame = page.locator('#slot iframe.bsw-iframe');
    await expect(inlineFrame).toHaveCount(1);
    const inlineSrc = await inlineFrame.getAttribute('src');
    expect(inlineSrc).toContain('embed=true');
  });

  test('8. Developer Kit generates script snippet with data-mode="launcher"', async ({ page }) => {
    await page.goto('/developers/');
    await page.selectOption('#selWidgetMode', 'launcher');
    const snippet = await page.locator('#codeOutput').textContent();
    expect(snippet).toContain('widget.js');
    expect(snippet).toContain('data-mode="launcher"');
  });
});
