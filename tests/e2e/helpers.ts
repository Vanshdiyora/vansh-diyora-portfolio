import { expect, type Page } from '@playwright/test';

/** Every scene of the home page, in document order (sections plus the footer). */
export const STATIONS = [
  'hero',
  'about',
  'skills',
  'projects',
  'experience',
  'education',
  'contact',
  'footer',
] as const;

export const PROJECT_SLUGS = [
  'agentic-enterprise-knowledge-platform',
  'ai-sre-incident-response-agent',
] as const;

/** sessionStorage key the boot script reads to decide whether the intro plays. */
export const INTRO_SESSION_KEY = 'thread-intro';

/**
 * Marks the intro as already seen for this tab before any page script runs, so the
 * home page renders straight away. Use in every spec that is not about the intro.
 */
export async function skipIntro(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    try {
      window.sessionStorage.setItem(key, '1');
    } catch {
      // Storage blocked: the intro plays and waitForIntroDone() waits it out.
    }
  }, INTRO_SESSION_KEY);
}

/** Resolves once <html> no longer carries the `intro` class (content revealed). */
export async function waitForIntroDone(page: Page): Promise<void> {
  await expect(page.locator('html')).not.toHaveClass(/(^|\s)intro(\s|$)/, { timeout: 15_000 });
}

/**
 * Opens the home page with the intro skipped and waits until the content is revealed.
 * Waits for DOMContentLoaded only: interaction specs should not depend on every image
 * (a cold image optimizer can hold the load event for a long time on a fresh server).
 */
export async function gotoHome(page: Page, hash = ''): Promise<void> {
  await skipIntro(page);
  await page.goto(`/${hash}`, { waitUntil: 'domcontentloaded' });
  await waitForIntroDone(page);
  await waitForHydration(page);
}

/**
 * Resolves once React has hydrated the home page. The skill toggles only render
 * `aria-expanded` on the client (the static HTML shows every panel), so the attribute
 * appearing means client handlers (modal links, filters, form) are live.
 */
export async function waitForHydration(page: Page): Promise<void> {
  await expect(page.locator('[data-skill-group] button').first()).toHaveAttribute(
    'aria-expanded',
    /^(true|false)$/,
    { timeout: 15_000 },
  );
}

/**
 * Collects console errors and uncaught page errors for the lifetime of the page.
 * Returns the live array; assert it is empty at the end of a test.
 */
export function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console.error: ${message.text()} @ ${page.url()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message} @ ${page.url()}`));
  return errors;
}

/** Document width beyond the viewport (0 when nothing overflows horizontally). */
export async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

/**
 * Counts drawn (alpha > 40) pixels of the thread canvas inside a viewport rectangle,
 * sampling every `step`-th device pixel. Returns -1 when there is no 2D canvas.
 */
export async function drawnPixelsIn(
  page: Page,
  rect: { x: number; y: number; width: number; height: number },
  step = 2,
): Promise<number> {
  return page.evaluate(
    ({ rect, step }) => {
      const canvas = document.querySelector<HTMLCanvasElement>('canvas.thread-canvas');
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx || canvas.width === 0 || canvas.height === 0) return -1;
      const sx = canvas.width / canvas.clientWidth;
      const sy = canvas.height / canvas.clientHeight;
      // The canvas scrolls with the page and is taller than the viewport: map the
      // viewport rect through its current position.
      const box = canvas.getBoundingClientRect();
      const x0 = Math.max(0, Math.floor((rect.x - box.left) * sx));
      const y0 = Math.max(0, Math.floor((rect.y - box.top) * sy));
      const w = Math.min(canvas.width - x0, Math.ceil(rect.width * sx));
      const h = Math.min(canvas.height - y0, Math.ceil(rect.height * sy));
      if (w <= 0 || h <= 0) return 0;
      const data = ctx.getImageData(x0, y0, w, h).data;
      let drawn = 0;
      for (let y = 0; y < h; y += step) {
        for (let x = 0; x < w; x += step) {
          if (data[(y * w + x) * 4 + 3] > 40) drawn++;
        }
      }
      return drawn;
    },
    { rect, step },
  );
}

/** A unique client address per call, so API tests never share a rate-limit bucket. */
export function uniqueClientIp(): string {
  const n = Math.floor(Math.random() * 0xffffff);
  return `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
}
