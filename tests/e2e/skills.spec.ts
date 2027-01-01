import { expect, test } from '@playwright/test';
import { gotoHome } from './helpers';

test.describe('skills knots', () => {
  test('toggle with Enter and Space from the keyboard', async ({ page }) => {
    await gotoHome(page);

    const toggle = page.locator('[data-skill-group] button[aria-expanded]').first();
    // aria-expanded is only rendered once hydrated (the no-JS HTML shows every panel).
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const panelId = await toggle.getAttribute('aria-controls');
    expect(panelId, 'toggle names its panel in aria-controls').toBeTruthy();
    const panel = page.locator(`[id="${panelId}"]`);
    await expect(panel).toBeHidden();

    await toggle.focus();
    await expect(toggle).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS('opacity', '1');
    await expect(panel.locator('li').first()).toBeVisible();

    await page.keyboard.press('Space');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toBeHidden();

    await page.keyboard.press('Space');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(panel).toBeVisible();

    // Escape ties an open knot again.
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toBeHidden();
  });
});
