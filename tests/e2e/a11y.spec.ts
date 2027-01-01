import { expect, test } from '@playwright/test';
import { gotoHome } from './helpers';

test.describe('accessibility basics', () => {
  test('the skip link is first in tab order and moves focus to #main', async ({ page }) => {
    await gotoHome(page);

    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expect(skip).toBeFocused();
    await expect(skip).toHaveAttribute('href', '#main');
    await expect(skip).toBeInViewport();

    await page.keyboard.press('Enter');
    await expect(page.locator('main#main')).toBeFocused();
  });

  test('document basics: language, single h1, labelled landmarks', async ({ page }) => {
    await gotoHome(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('main')).toHaveCount(1);
    expect(
      await page.locator('[tabindex]').evaluateAll((els) => els.filter((el) => (el as HTMLElement).tabIndex > 0).length),
      'no positive tabindex',
    ).toBe(0);
  });
});
