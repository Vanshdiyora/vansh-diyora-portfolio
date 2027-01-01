import { expect, test, type Page } from '@playwright/test';
import { INTRO_SESSION_KEY, waitForIntroDone } from './helpers';

/**
 * The boot script (in <head>) adds `intro` to <html> before first paint when the intro
 * should play. Record that decision at DOMContentLoaded, before the IntroController can
 * remove the class again.
 */
async function recordIntroDecision(page: Page): Promise<void> {
  await page.addInitScript(() => {
    document.addEventListener(
      'DOMContentLoaded',
      () => {
        (window as unknown as { __introAtLoad?: boolean }).__introAtLoad =
          document.documentElement.classList.contains('intro');
      },
      { once: true },
    );
  });
}

function introAtLoad(page: Page): Promise<boolean | undefined> {
  return page.evaluate(() => (window as unknown as { __introAtLoad?: boolean }).__introAtLoad);
}

function introSeen(page: Page): Promise<string | null> {
  return page.evaluate((key) => window.sessionStorage.getItem(key), INTRO_SESSION_KEY);
}

test.describe('intro', () => {
  // The boot script skips the intro when the HTML arrives > 800 ms after navigation
  // start (slow connection). Warm the server so a cold first response cannot do that.
  test.beforeAll(async ({ request }) => {
    await request.get('/');
  });

  test('plays on the first visit and is skipped on reload in the same session', async ({ page }) => {
    await recordIntroDecision(page);

    await page.goto('/');
    expect(await introAtLoad(page), 'intro decided on first visit').toBe(true);
    await waitForIntroDone(page);
    await expect(page.locator('main#main')).toHaveCSS('opacity', '1');
    expect(await introSeen(page)).toBe('1');

    await page.reload();
    await expect.poll(() => introAtLoad(page)).toBe(false);
    await expect(page.locator('html')).not.toHaveClass(/(^|\s)intro(\s|$)/);
    await expect(page.locator('main#main')).toHaveCSS('opacity', '1');
  });

  test('does not play when arriving at a #hash', async ({ page }) => {
    await recordIntroDecision(page);
    await page.goto('/#contact');
    expect(await introAtLoad(page)).toBe(false);
    await expect(page.locator('main#main')).toHaveCSS('opacity', '1');
  });

  test.describe('with reduced motion', () => {
    test.use({ reducedMotion: 'reduce' });

    test('is skipped entirely', async ({ page }) => {
      await recordIntroDecision(page);
      await page.goto('/');
      expect(await introAtLoad(page)).toBe(false);
      await expect(page.locator('html')).not.toHaveClass(/(^|\s)intro(\s|$)/);
      await expect(page.locator('main#main')).toHaveCSS('opacity', '1');
    });
  });
});
