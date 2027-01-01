import { expect, test } from '@playwright/test';
import {
  STATIONS,
  collectPageErrors,
  drawnPixelsIn,
  horizontalOverflow,
  waitForIntroDone,
} from './helpers';

test.describe('home page', () => {
  test('loads without console errors and renders every station', async ({ page }) => {
    const errors = collectPageErrors(page);

    // First visit of the session: the intro plays, then the content is revealed.
    const response = await page.goto('/');
    expect(response?.status()).toBe(200);
    await waitForIntroDone(page);

    for (const station of STATIONS) {
      await expect(page.locator(`[data-station="${station}"]`), `station "${station}"`).toHaveCount(1);
    }
    await expect(page.locator('main#main')).toBeVisible();
    await expect(page.locator('h1')).toHaveCount(1);

    // Walk the page so every station mounts its scene (and could log errors).
    for (const station of STATIONS) {
      await page.locator(`[data-station="${station}"]`).scrollIntoViewIfNeeded();
    }
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));

    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('has no horizontal overflow at any station', async ({ page }) => {
    await page.goto('/');
    await waitForIntroDone(page);

    expect(await horizontalOverflow(page), 'overflow at the top').toBeLessThanOrEqual(0);
    for (const station of STATIONS) {
      await page.locator(`[data-station="${station}"]`).scrollIntoViewIfNeeded();
      expect(await horizontalOverflow(page), `overflow at "${station}"`).toBeLessThanOrEqual(0);
    }
  });

  test('the thread canvas draws in the hero', async ({ page }) => {
    await page.goto('/');
    await waitForIntroDone(page);

    const canvas = page.locator('canvas.thread-canvas');
    await expect(canvas).toHaveCount(1);
    await expect(canvas).toHaveCSS('pointer-events', 'none');

    const hero = page.locator('[data-station="hero"]');
    await expect(hero).toBeInViewport();
    const box = await hero.boundingBox();
    expect(box).not.toBeNull();
    const viewport = page.viewportSize();
    expect(viewport).not.toBeNull();

    // The part of the hero that is on screen.
    const top = Math.max(0, box!.y);
    const rect = {
      x: 0,
      y: top,
      width: viewport!.width,
      height: Math.min(viewport!.height, box!.y + box!.height) - top,
    };

    await expect
      .poll(() => drawnPixelsIn(page, rect), {
        message: 'drawn (non-transparent) thread pixels inside the hero',
        timeout: 15_000,
      })
      .toBeGreaterThan(50);
  });
});
