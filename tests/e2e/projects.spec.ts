import { expect, test } from '@playwright/test';
import { PROJECT_SLUGS, collectPageErrors, gotoHome, horizontalOverflow } from './helpers';

const MODAL = '[data-thread="modal-panel"]';

test.describe('projects', () => {
  test('both project cards are listed', async ({ page }) => {
    await gotoHome(page);
    for (const slug of PROJECT_SLUGS) {
      await expect(page.locator(`article[data-project-card][data-slug="${slug}"]`)).toHaveCount(1);
    }
  });

  test('a card opens the case-study modal; Escape closes it and returns focus', async ({ page }) => {
    const errors = collectPageErrors(page);
    await gotoHome(page);

    const slug = PROJECT_SLUGS[0];
    const link = page.locator(`article[data-project-card][data-slug="${slug}"] h3 a`);
    await link.scrollIntoViewIfNeeded();
    await expect(link).toHaveAttribute('href', `/projects/${slug}`);
    await link.click();

    await expect(page).toHaveURL(new RegExp(`/projects/${slug}$`));
    const panel = page.locator(MODAL);
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('heading', { level: 2 }).first()).toBeVisible();

    // Focus moves into the dialog (and is trapped there).
    await expect
      .poll(() => page.evaluate((sel) => !!document.activeElement?.closest(sel), MODAL), {
        message: 'focus is inside the modal',
      })
      .toBe(true);
    await page.keyboard.press('Tab');
    expect(await page.evaluate((sel) => !!document.activeElement?.closest(sel), MODAL)).toBe(true);

    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/$/);
    await expect(panel).toHaveCount(0);
    await expect(link).toBeFocused();

    expect(errors, errors.join('\n')).toEqual([]);
  });

  for (const slug of PROJECT_SLUGS) {
    test(`direct load of /projects/${slug} renders the case study`, async ({ page }) => {
      const errors = collectPageErrors(page);
      const response = await page.goto(`/projects/${slug}`);
      expect(response?.status()).toBe(200);

      await expect(page.locator('[data-station="case-study"]')).toHaveCount(1);
      const heading = page.getByRole('heading', { level: 1 });
      await expect(heading).toHaveCount(1);
      await expect(heading).toBeVisible();
      await expect(heading).not.toHaveText('');
      // A full page, not the intercepted modal.
      await expect(page.locator(MODAL)).toHaveCount(0);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

      expect(errors, errors.join('\n')).toEqual([]);
    });
  }

  test('technology filter chips filter the cards', async ({ page }) => {
    await gotoHome(page);

    const filter = page.locator('[data-filter]');
    test.skip((await filter.count()) === 0, 'no filter chips rendered');

    const cards = page.locator('article[data-project-card]');
    const total = PROJECT_SLUGS.length;
    await expect(cards).toHaveCount(total);

    // Technologies per card, read from the cards themselves.
    const techBySlug = new Map<string, string[]>();
    for (const card of await cards.all()) {
      const slug = (await card.getAttribute('data-slug')) ?? '';
      const tech = await card.locator('ul[aria-label="Technologies"] li').allTextContents();
      techBySlug.set(slug, tech.map((t) => t.trim()));
    }

    const chips = filter.getByRole('button');
    const labels = (await chips.allTextContents()).map((t) => t.trim()).filter((t) => t !== 'All');
    expect(labels.length).toBeGreaterThan(0);

    // Prefer a technology only some projects use, so filtering visibly removes a card.
    const matching = (label: string) =>
      [...techBySlug].filter(([, tech]) => tech.includes(label)).map(([slug]) => slug);
    const label = labels.find((l) => matching(l).length < total) ?? labels[0];
    const expected = matching(label);
    expect(expected.length, `a card uses "${label}"`).toBeGreaterThan(0);

    const chip = filter.getByRole('button', { name: label, exact: true });
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(cards).toHaveCount(expected.length);
    for (const slug of expected) {
      await expect(page.locator(`article[data-project-card][data-slug="${slug}"]`)).toBeVisible();
    }
    await expect(page.getByText(`Showing ${expected.length} project`)).toBeVisible();

    const all = filter.getByRole('button', { name: 'All', exact: true });
    await all.click();
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(cards).toHaveCount(total);
  });
});
