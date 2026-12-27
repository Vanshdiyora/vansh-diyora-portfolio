import Image from 'next/image';
import Link from 'next/link';
import type { MouseEvent } from 'react';
import type { ImageAsset } from '@/content/types';
import { rememberCardRect } from '@/lib/ui-state';
import { Icon } from '@/components/ui/Icon';

export interface ProjectCardData {
  slug: string;
  title: string;
  year: number;
  summary: string;
  tech: string[];
  cover?: ImageAsset;
  /** Position in the full (unfiltered) list, e.g. '01' — stable while filtering. */
  number: string;
}

function blurDataFor(image: ImageAsset): string | undefined {
  if (image.blurDataURL) return image.blurDataURL;
  if (typeof image.src !== 'string') return image.src.blurDataURL;
  return undefined;
}

/**
 * A project card hanging from the rail. The article is the swing target (the projects
 * station rotates it around its top-centre pivot), so hover effects live on
 * [data-card-body] and its children only.
 */
export function ProjectCard({ project, animate }: { project: ProjectCardData; animate: boolean }) {
  const { slug, title, year, summary, tech, cover, number } = project;
  const titleId = `card-${slug}-title`;
  const blurDataURL = cover ? blurDataFor(cover) : undefined;

  const onOpen = (event: MouseEvent<HTMLAnchorElement>) => {
    const card = event.currentTarget.closest<HTMLElement>('[data-project-card]');
    if (card) rememberCardRect(slug, card.getBoundingClientRect());
  };

  return (
    <article
      data-project-card
      data-slug={slug}
      data-reveal
      aria-labelledby={titleId}
      // Swing origin = the pivot's centre (top-3.5 = 0.875rem below the top edge, centred), so
      // the hang point never moves while the projects station rotates the card. The station
      // re-measures and sets the exact origin; this is the matching default.
      style={{ transformOrigin: '50% 0.875rem' }}
      className="group/card relative h-full"
    >
      <span
        data-thread="pivot"
        aria-hidden="true"
        className="pointer-events-none absolute top-3.5 left-1/2 z-10 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-line bg-bg shadow-[inset_0_1px_2px_rgb(0_0_0/0.45)]"
      />
      <div
        data-card-body
        data-animate={animate ? 'true' : undefined}
        className="relative flex h-full flex-col border border-line bg-raised px-6 pt-10 pb-7 sm:px-8 sm:pb-8"
      >
        {cover ? (
          <div className="relative -mx-6 mb-8 aspect-[16/10] overflow-hidden bg-bg sm:-mx-8">
            <Image
              src={cover.src}
              alt={cover.alt}
              fill
              sizes="(min-width: 1280px) 28rem, (min-width: 768px) 45vw, 100vw"
              placeholder={blurDataURL ? 'blur' : 'empty'}
              blurDataURL={blurDataURL}
              className="object-cover transition-opacity duration-500 group-hover/card:opacity-90"
            />
          </div>
        ) : null}

        <div className="flex items-start justify-between gap-6">
          <span
            aria-hidden="true"
            className="font-display text-[clamp(3rem,5vw,4rem)] leading-[0.8] font-light text-accent tabular-nums italic"
          >
            {number}
          </span>
          <span className="eyebrow pt-1 text-muted">
            <span className="sr-only">Year: </span>
            {year}
          </span>
        </div>

        <h3
          id={titleId}
          className="mt-8 font-display text-[clamp(1.5rem,2.2vw,1.875rem)] leading-[1.12] font-normal tracking-[-0.015em] text-fg"
        >
          <Link href={`/projects/${slug}`} scroll={false} onClick={onOpen} className="stretched-link">
            {title}
          </Link>
        </h3>

        <p className="mt-4 text-[0.9375rem] leading-relaxed text-muted md:text-base">{summary}</p>

        {tech.length > 0 ? (
          <ul aria-label="Technologies" className="mt-6 flex flex-wrap gap-x-3 gap-y-1.5">
            {tech.map((item) => (
              <li key={item} className="eyebrow text-fg/80">
                {item}
              </li>
            ))}
          </ul>
        ) : null}

        <span
          aria-hidden="true"
          className="mt-auto inline-flex items-center gap-2 pt-10 text-[0.9375rem] font-medium text-fg"
        >
          <span className="relative">
            Read case study
            <span className="absolute inset-x-0 -bottom-1 h-px origin-left scale-x-0 bg-accent transition-transform duration-500 ease-[cubic-bezier(.2,.7,.2,1)] group-focus-within/card:scale-x-100 group-hover/card:scale-x-100" />
          </span>
          <Icon
            name="arrow-right"
            className="size-4 text-accent transition-transform duration-500 ease-[cubic-bezier(.2,.7,.2,1)] group-focus-within/card:translate-x-1 group-hover/card:translate-x-1"
          />
        </span>
      </div>
    </article>
  );
}
