'use client';

import Link from 'next/link';

const LABEL = 'text-xs font-medium uppercase tracking-[0.14em] text-muted';
const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-accent';

/** Server errors carry an opaque digest that matches the server log entry. */
function digestOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('digest' in error)) return undefined;
  const { digest } = error as { digest?: unknown };
  return typeof digest === 'string' && digest ? digest : undefined;
}

export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = digestOf(error);

  return (
    <section
      aria-labelledby="error-title"
      className="mx-auto w-full max-w-6xl safe-x pt-14 pb-24 [--safe-x:1rem] sm:[--safe-x:1.5rem] md:[--safe-x:2.5rem] md:pt-24 md:pb-32"
    >
      <p className={LABEL}>Something went wrong</p>
      <h1
        id="error-title"
        className="mt-5 max-w-[12ch] font-display text-[clamp(2.75rem,9vw,7rem)] leading-[0.94] font-normal tracking-[-0.03em] text-balance"
      >
        This page got <span className="text-accent italic">tangled.</span>
      </h1>
      <p className="mt-8 max-w-[46ch] text-lg leading-relaxed text-pretty text-muted md:text-xl">
        Part of this page failed to load. Trying again usually untangles it; if it doesn’t, the home
        page is a safe place to start over.
      </p>
      <div className="mt-10 flex flex-wrap items-center gap-x-8 gap-y-4">
        <button
          type="button"
          onClick={() => retry()}
          className={`inline-flex min-h-11 cursor-pointer items-center bg-accent px-6 text-sm font-medium tracking-[0.04em] text-bg ${FOCUS}`}
        >
          Try again
        </button>
        <Link
          href="/"
          className={`inline-flex min-h-11 items-center text-base text-fg underline decoration-1 underline-offset-[5px] hover:decoration-2 ${FOCUS}`}
        >
          Back to the start
        </Link>
      </div>
      {digest ? (
        <p className="mt-12 text-sm text-muted">
          Reference: <code className="font-mono">{digest}</code>
        </p>
      ) : null}
    </section>
  );
}
