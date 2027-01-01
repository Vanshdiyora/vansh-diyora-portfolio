import { expect, test } from '@playwright/test';
import { horizontalOverflow } from './helpers';

test.describe('404', () => {
  test('unknown routes return 404 with the snapped thread', async ({ page }) => {
    const response = await page.goto('/does-not-exist');
    expect(response?.status()).toBe(404);

    await expect(page.locator('[data-station="snapped"]')).toHaveCount(1);
    await expect(page.locator('[data-thread="snap-zone"]')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('snapped');
    await expect(page.getByRole('link', { name: 'Back to the start' })).toHaveAttribute('href', '/');
    // Next.js adds its own noindex tag to not-found responses next to the page's metadata.
    const robots = await page.locator('meta[name="robots"]').evaluateAll((els) =>
      els.map((el) => el.getAttribute('content') ?? ''),
    );
    expect(robots.length).toBeGreaterThan(0);
    for (const content of robots) expect(content).toContain('noindex');
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });
});
