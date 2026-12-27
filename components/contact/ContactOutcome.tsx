import Link from 'next/link';
import type { ReactNode } from 'react';

export interface ContactOutcomeProps {
  /** Small uppercase label above the title. */
  eyebrow: string;
  title: string;
  children: ReactNode;
  /** Optional direct-email fallback, shown as the primary action. */
  mailto?: { href: string; label: string };
}

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-accent';

/**
 * Static landing page for the no-JavaScript contact flow (/contact/sent and
 * /contact/error): the API answers a plain form post with a redirect here.
 */
export default function ContactOutcome({ eyebrow, title, children, mailto }: ContactOutcomeProps) {
  return (
    <section
      aria-labelledby="contact-outcome-title"
      className="mx-auto flex min-h-[70svh] w-full max-w-3xl flex-col justify-center pt-32 pb-24 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] sm:pl-[max(2rem,env(safe-area-inset-left))] sm:pr-[max(2rem,env(safe-area-inset-right))] md:pt-44 md:pb-36"
    >
      <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted">{eyebrow}</p>
      <h1
        id="contact-outcome-title"
        className="mt-6 text-balance font-display text-[clamp(2.25rem,6vw,4.75rem)] font-normal leading-[0.95] tracking-[-0.03em] text-fg"
      >
        {title}
      </h1>
      <div className="mt-8 max-w-prose space-y-4 text-base leading-relaxed text-muted md:text-lg">{children}</div>
      <div className="mt-12 flex flex-wrap items-center gap-x-8 gap-y-4">
        {mailto && (
          <a
            href={mailto.href}
            className={`relative isolate inline-flex min-h-12 items-center overflow-hidden rounded-full bg-accent px-7 py-3 font-sans text-base font-medium text-bg before:absolute before:inset-0 before:-z-10 before:bg-fg before:opacity-0 before:transition-opacity before:duration-300 hover:before:opacity-15 motion-reduce:before:transition-none ${focusRing}`}
          >
            {mailto.label}
          </a>
        )}
        <Link
          href="/#contact"
          className={`inline-flex min-h-11 items-center font-medium text-fg underline decoration-1 underline-offset-4 hover:decoration-2 ${focusRing}`}
        >
          Back to the contact section
        </Link>
      </div>
    </section>
  );
}
