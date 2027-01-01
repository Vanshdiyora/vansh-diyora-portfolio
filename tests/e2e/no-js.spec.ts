import { expect, test } from '@playwright/test';
import { STATIONS } from './helpers';

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the home page content is fully visible', async ({ page }) => {
    const response = await page.goto('/');
    expect(response?.status()).toBe(200);

    await expect(page.locator('html')).not.toHaveClass(/(^|\s)(js|intro)(\s|$)/);

    const main = page.locator('main#main');
    await expect(main).toBeVisible();
    await expect(main).toHaveCSS('opacity', '1');
    await expect(page.locator('footer[data-station="footer"]')).toHaveCSS('opacity', '1');
    await expect(page.locator('h1')).toBeVisible();

    for (const station of STATIONS) {
      await expect(page.locator(`[data-station="${station}"]`), station).toHaveCSS('opacity', '1');
    }

    // Scroll-reveal targets must not stay hidden waiting for a script.
    const hiddenReveals = await page
      .locator('[data-reveal]')
      .evaluateAll((els) => els.filter((el) => getComputedStyle(el).opacity !== '1').length);
    expect(hiddenReveals).toBe(0);

    // Every skill panel is shown, and the project cards are plain links.
    const panels = page.locator('[data-skill-panel]');
    expect(await panels.count()).toBeGreaterThan(0);
    for (const panel of await panels.all()) await expect(panel).toBeVisible();
    await expect(page.locator('article[data-project-card] h3 a').first()).toHaveAttribute('href', /^\/projects\//);
  });
});
