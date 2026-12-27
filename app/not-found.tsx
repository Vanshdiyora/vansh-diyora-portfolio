import type { Metadata } from 'next';
import Link from 'next/link';
import ThreadStation from '@/components/thread/ThreadStation';

export const metadata: Metadata = {
  title: 'Page not found',
  robots: { index: false, follow: true },
};

const LABEL = 'text-xs font-medium uppercase tracking-[0.14em] text-muted';
const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-accent';

export default function NotFound() {
  return (
    <section
      data-station="snapped"
      aria-labelledby="snapped-title"
      className="relative flex min-h-[calc(100svh_-_var(--header-total))] flex-col"
    >
      <ThreadStation kind="snapped" />

      <div className="mx-auto w-full max-w-6xl safe-x pt-14 [--safe-x:1rem] sm:[--safe-x:1.5rem] md:[--safe-x:2.5rem] md:pt-24">
        <p className={LABEL}>Error 404</p>
        <h1
          id="snapped-title"
          className="mt-5 max-w-[11ch] font-display text-[clamp(3rem,11vw,9rem)] leading-[0.92] font-normal tracking-[-0.03em] text-balance"
        >
          This thread <span className="text-accent italic">snapped.</span>
        </h1>
        <p className="mt-8 max-w-[46ch] text-lg leading-relaxed text-pretty text-muted md:text-xl">
          The page you were following doesn’t exist. The link may be broken, or the page may have
          moved — either way, the thread ends here.
        </p>
        <nav aria-label="Ways back" className="mt-10 flex flex-wrap items-center gap-x-8 gap-y-4">
          <Link
            href="/"
            className={`group inline-flex min-h-11 items-center gap-3 bg-accent px-6 text-sm font-medium tracking-[0.04em] text-bg ${FOCUS}`}
          >
            Back to the start
            <svg
              aria-hidden="true"
              viewBox="0 0 20 12"
              width="20"
              height="12"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              className="transition-transform duration-300 ease-out group-hover:translate-x-1 motion-reduce:transition-none"
            >
              <path d="M0 6h18M13 1l5 5-5 5" />
            </svg>
          </Link>
          <Link
            href="/#projects"
            className={`inline-flex min-h-11 items-center text-base text-fg underline decoration-1 underline-offset-[5px] hover:decoration-2 ${FOCUS}`}
          >
            See the projects
          </Link>
        </nav>
      </div>

      {/* The snapped thread hangs across this band (drawn by the thread canvas). */}
      <div data-thread="snap-zone" aria-hidden="true" className="mt-auto h-[40svh] min-h-56 w-full" />
    </section>
  );
}
