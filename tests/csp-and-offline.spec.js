import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';

const vercelConfig = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'vercel.json'), 'utf8')
);
const cspHeader = vercelConfig.headers
  .flatMap((h) => h.headers || [])
  .find((h) => h.key.toLowerCase() === 'content-security-policy')?.value;

test.describe('Plan 003 Steps 5-6: Strict CSP (no unsafe-inline scripts) and offline SW reload', () => {
  test('1. Zero CSP violations across home, embed, developers, and privacy pages', async ({ page }) => {
    expect(cspHeader).toBeTruthy();
    expect(cspHeader).not.toMatch(/script-src[^;]*unsafe-inline/i);

    const cspErrors = [];
    page.on('console', (msg) => {
      const text = msg.text();
      if (/Content Security Policy|CSP/i.test(text)) {
        cspErrors.push(`${page.url()}: ${text}`);
      }
    });

    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__cspViolations.push(`${e.violatedDirective}:${e.blockedURI || 'inline'}`);
      });
    });

    await page.route('**/*', async (route) => {
      const req = route.request();
      const url = req.url();
      if (req.resourceType() === 'document' && url.startsWith('http://localhost')) {
        const resp = await route.fetch();
        const headers = { ...resp.headers(), 'content-security-policy': cspHeader };
        await route.fulfill({ response: resp, headers });
      } else {
        await route.continue();
      }
    });

    for (const p of ['/', '/?embed=true', '/developers/', '/privacy-policy/']) {
      await page.goto(p);
      await page.waitForTimeout(400);
      const violations = await page.evaluate(() => window.__cspViolations || []);
      expect(violations, `CSP violations on ${p}`).toEqual([]);
    }

    expect(cspErrors).toEqual([]);
  });

  test('2. App still renders offline after Service Worker caches core assets', async ({ page, context }) => {
    await page.goto('/');
    await page.waitForLoadState('load');

    await page.waitForFunction(
      async () => {
        if (!('serviceWorker' in navigator)) return false;
        const reg = await navigator.serviceWorker.ready;
        return Boolean(reg && reg.active);
      },
      { timeout: 10000 }
    );

    // Reload once while online so the active SW claims and controls the document
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), { timeout: 10000 });

    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page).toHaveTitle(/BrainSweep/i);
    await expect(page.locator('#gameCanvas')).toBeAttached();
    await context.setOffline(false);
  });
});
