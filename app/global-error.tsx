'use client';

/**
 * Last-resort error UI. It replaces the root layout, so global CSS, fonts and the
 * theme script may not be available: everything it needs is inline.
 */

const CSS = `
:root { color-scheme: dark light; --bg:#0D0E12; --fg:#F1ECE2; --muted:#A59E92; --line:rgb(241 236 226 / .14); --accent:#FF6B3D; --on-accent:#0D0E12; }
@media (prefers-color-scheme: light) {
  :root { --bg:#F3EEE4; --fg:#15161B; --muted:#5C564D; --line:rgb(21 22 27 / .14); --accent:#B23A0E; --on-accent:#F3EEE4; }
}
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; background: var(--bg); color: var(--fg); }
body { font: 400 1.0625rem/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; -webkit-font-smoothing: antialiased; }
.ge { min-height: 100svh; max-width: 72rem; margin: 0 auto; padding: max(4rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right)) 4rem max(1rem, env(safe-area-inset-left)); display: flex; flex-direction: column; justify-content: center; }
.ge-label { margin: 0; font-size: .75rem; font-weight: 500; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
.ge-title { margin: 1.25rem 0 0; max-width: 12ch; font: 400 clamp(2.75rem, 9vw, 7rem)/.94 "Fraunces", Georgia, "Times New Roman", serif; letter-spacing: -.03em; }
.ge-title em { color: var(--accent); }
.ge-copy { margin: 2rem 0 0; max-width: 46ch; font-size: 1.125rem; color: var(--muted); }
.ge-actions { margin-top: 2.5rem; display: flex; flex-wrap: wrap; align-items: center; gap: 1rem 2rem; }
.ge-btn { min-height: 44px; padding: 0 1.5rem; border: 0; border-radius: 0; background: var(--accent); color: var(--on-accent); font: inherit; font-size: .875rem; font-weight: 500; letter-spacing: .04em; cursor: pointer; }
.ge-link { min-height: 44px; display: inline-flex; align-items: center; color: var(--fg); text-decoration: underline; text-underline-offset: 5px; }
.ge-btn:focus-visible, .ge-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
`;

export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body>
        <title>Something went wrong</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="robots" content="noindex" />
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
        <main className="ge" aria-labelledby="ge-title">
          <p className="ge-label">Something went wrong</p>
          <h1 id="ge-title" className="ge-title">
            The thread <em>broke</em> unexpectedly.
          </h1>
          <p className="ge-copy">
            The site hit an error while loading. Trying again usually fixes it.
          </p>
          <div className="ge-actions">
            <button type="button" className="ge-btn" onClick={() => retry()}>
              Try again
            </button>
            {/* A full document load on purpose: the app shell itself failed, so a
                client-side <Link> would re-enter the broken root layout. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a className="ge-link" href="/">
              Back to the start
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
