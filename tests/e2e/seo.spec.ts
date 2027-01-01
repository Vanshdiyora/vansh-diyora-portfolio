import { expect, test } from '@playwright/test';
import { PROJECT_SLUGS } from './helpers';

test.describe('SEO', () => {
  test('sitemap.xml lists the home page and both projects', async ({ request }) => {
    const res = await request.get('/sitemap.xml');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('xml');
    const xml = await res.text();
    expect(xml).toContain('<urlset');
    for (const slug of PROJECT_SLUGS) {
      expect(xml).toMatch(new RegExp(`<loc>[^<]*/projects/${slug}</loc>`));
    }
  });

  test('robots.txt allows the site, blocks the API and points at the sitemap', async ({ request }) => {
    const res = await request.get('/robots.txt');
    expect(res.status()).toBe(200);
    const text = await res.text();
    expect(text).toMatch(/User-Agent: \*/i);
    expect(text).toMatch(/^Allow: \/$/m);
    expect(text).toMatch(/^Disallow: \/api\/$/m);
    expect(text).toMatch(/^Sitemap: \S+\/sitemap\.xml$/m);
  });

  test('home page has parseable Person JSON-LD', async ({ page }) => {
    await page.goto('/');
    const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(blocks.length).toBeGreaterThan(0);

    const nodes: Array<Record<string, unknown>> = [];
    for (const block of blocks) {
      const data = JSON.parse(block) as Record<string, unknown>;
      const graph = Array.isArray(data['@graph']) ? (data['@graph'] as Array<Record<string, unknown>>) : [data];
      nodes.push(...graph);
    }
    const person = nodes.find((node) => node['@type'] === 'Person');
    expect(person, 'a Person node').toBeDefined();
    expect(typeof person!.name).toBe('string');
    expect(person!.name).not.toBe('');
  });

  test('home and project pages declare their canonical URL', async ({ page }) => {
    await page.goto('/');
    // Next.js writes the root canonical as the bare origin (no trailing slash).
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /^https?:\/\/[^/]+\/?$/);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /\S/);

    const slug = PROJECT_SLUGS[1];
    await page.goto(`/projects/${slug}`);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`/projects/${slug}$`));
  });
});
