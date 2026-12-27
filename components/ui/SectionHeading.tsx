import type { ReactNode } from 'react';
import { cn } from './cn';

interface SectionHeadingProps {
  /** Two-digit section number, e.g. '01'. */
  index: string;
  /** Short section name shown in the label, e.g. 'About'. */
  label: string;
  /** id of the h2 — the section's aria-labelledby target. */
  titleId: string;
  title: ReactNode;
  intro?: ReactNode;
  className?: string;
}

/** Numbered section label ("01 — About"), display heading and optional intro line. */
export function SectionHeading({ index, label, titleId, title, intro, className }: SectionHeadingProps) {
  return (
    <div data-reveal className={cn('max-w-4xl', className)}>
      <p className="eyebrow flex items-center gap-3 text-muted">
        <span className="text-accent tabular-nums">{index}</span>
        <span aria-hidden="true" className="h-px w-8 bg-current opacity-50" />
        <span>{label}</span>
      </p>
      <h2
        id={titleId}
        className="mt-6 font-display text-[clamp(2.25rem,6vw,4.75rem)] leading-[0.98] font-normal tracking-[-0.025em] text-fg md:mt-8"
      >
        {title}
      </h2>
      {intro ? <p className="mt-6 max-w-2xl text-base text-muted md:mt-8 md:text-lg">{intro}</p> : null}
    </div>
  );
}
