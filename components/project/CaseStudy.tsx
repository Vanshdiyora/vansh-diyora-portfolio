import Image from 'next/image';
import type { CSSProperties, ReactNode } from 'react';
import type { ImageAsset, Project, ProjectDetail } from '@/content/types';

/**
 * Case-study body shared by the full page (/projects/[slug]) and the
 * intercepted modal. Server-compatible: no hooks, no client JS.
 * Renders only the fields that exist — absent data never leaves an empty section.
 */

export type CaseStudyVariant = 'page' | 'modal';

export interface CaseStudyProps {
  project: Project;
  /** 'page' → h1 title, framed header ([data-thread="case-frame"]), scroll reveals. 'modal' → h2 title. */
  variant?: CaseStudyVariant;
  /** id for the title heading (the page article / modal dialog is labelled by it). */
  titleId?: string;
}

const LABEL = 'text-xs font-medium uppercase tracking-[0.14em] text-muted';
const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-accent';

/** Detail groups whose heading names an ordered process render as a numbered sequence. */
const SEQUENCE_HEADING = /\b(stages?|steps?|phases?|workflow|pipeline|sequence)\b/i;

export function isSequenceDetail(detail: ProjectDetail): boolean {
  return SEQUENCE_HEADING.test(detail.heading);
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

const slugify = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/* ------------------------------------------------------------------ */
/* Images                                                               */
/* ------------------------------------------------------------------ */

interface ResolvedImage {
  src: ImageAsset['src'];
  alt: string;
  width: number;
  height: number;
  blurDataURL?: string;
}

/** Normalises an ImageAsset; returns null when intrinsic dimensions are unknown. */
function resolveImage(asset: ImageAsset): ResolvedImage | null {
  if (typeof asset.src === 'string') {
    if (!asset.width || !asset.height) return null;
    return {
      src: asset.src,
      alt: asset.alt,
      width: asset.width,
      height: asset.height,
      blurDataURL: asset.blurDataURL,
    };
  }
  const width = asset.width ?? asset.src.width;
  const height = asset.height ?? asset.src.height;
  if (!width || !height) return null;
  return {
    src: asset.src,
    alt: asset.alt,
    width,
    height,
    blurDataURL: asset.blurDataURL ?? asset.src.blurDataURL,
  };
}

function imageKey(image: ResolvedImage, index: number): string {
  return `${typeof image.src === 'string' ? image.src : image.src.src}-${index}`;
}

function ProjectImage({
  image,
  sizes,
  priority = 'lazy',
}: {
  image: ResolvedImage;
  sizes: string;
  /** 'preload' → <link rel=preload> (page LCP); 'eager' → no lazy-loading; 'lazy' → default. */
  priority?: 'preload' | 'eager' | 'lazy';
}) {
  return (
    <Image
      src={image.src}
      alt={image.alt}
      width={image.width}
      height={image.height}
      sizes={sizes}
      placeholder={image.blurDataURL ? 'blur' : 'empty'}
      blurDataURL={image.blurDataURL}
      preload={priority === 'preload' ? true : undefined}
      loading={priority === 'preload' ? undefined : priority}
      className="block h-auto w-full"
    />
  );
}

/* ------------------------------------------------------------------ */
/* Small presentational pieces                                          */
/* ------------------------------------------------------------------ */

function ArrowUpRight() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="square"
      className="shrink-0 transition-transform duration-300 ease-out group-hover:-translate-y-0.5 group-hover:translate-x-0.5 motion-reduce:transition-none"
    >
      <path d="M5 11 11 5M6 5h5v5" />
    </svg>
  );
}

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`group inline-flex min-h-11 items-center gap-2 text-accent underline decoration-1 underline-offset-[5px] hover:decoration-2 ${FOCUS}`}
    >
      <span>{children}</span>
      <ArrowUpRight />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

function BuiltList({ items }: { items: readonly string[] }) {
  return (
    <ul className="max-w-[68ch] space-y-5">
      {items.map((item) => (
        <li
          key={item}
          className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-3 text-base leading-relaxed text-pretty md:text-lg"
        >
          <span aria-hidden="true" className="mt-[0.85em] block h-px w-full bg-accent" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Ordered stages as a numbered sequence: large italic Fraunces numerals on a
 * hairline. On wide page layouts the steps run left→right along one rule with
 * a node at each step; elsewhere they stack vertically.
 */
function SequenceList({ items, horizontal }: { items: readonly string[]; horizontal: boolean }) {
  const style = horizontal
    ? ({ '--steps': String(Math.min(items.length, 5)) } as CSSProperties)
    : undefined;
  return (
    <ol
      style={style}
      className={
        horizontal ? 'lg:grid lg:grid-cols-[repeat(var(--steps),minmax(0,1fr))] lg:gap-y-10' : ''
      }
    >
      {items.map((item, i) => (
        <li
          key={`${i}-${item}`}
          className={`relative grid grid-cols-[3rem_minmax(0,1fr)] items-baseline gap-4 border-b border-line py-4 last:border-b-0 sm:grid-cols-[3.75rem_minmax(0,1fr)] ${
            horizontal
              ? 'lg:grid-cols-1 lg:content-start lg:gap-3 lg:border-b-0 lg:border-t lg:py-0 lg:pt-6 lg:pr-6'
              : ''
          }`}
        >
          {horizontal ? (
            <span
              aria-hidden="true"
              className="absolute -top-[3.5px] left-0 hidden size-1.5 bg-accent lg:block"
            />
          ) : null}
          <span
            aria-hidden="true"
            className="font-display text-[2rem] leading-none font-light text-accent italic tabular-nums sm:text-[2.5rem]"
          >
            {pad2(i + 1)}
          </span>
          <span className="text-base leading-snug text-pretty md:text-lg">{item}</span>
        </li>
      ))}
    </ol>
  );
}

function DetailList({ items }: { items: readonly string[] }) {
  return (
    <ul className="grid gap-x-10 sm:grid-cols-2">
      {items.map((item) => (
        <li key={item} className="border-t border-line py-3 text-base leading-snug">
          {item}
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ */
/* Case study                                                           */
/* ------------------------------------------------------------------ */

interface Section {
  key: string;
  label: string;
  content: ReactNode;
}

export default function CaseStudy({ project, variant = 'page', titleId }: CaseStudyProps) {
  const isPage = variant === 'page';
  const Title = isPage ? 'h1' : 'h2';
  const SectionHeading = isPage ? 'h2' : 'h3';
  const idBase = `${variant}-${project.slug}`;
  const headingId = titleId ?? `${idBase}-title`;

  const cover = project.cover ? resolveImage(project.cover) : null;
  const gallery = (project.gallery ?? [])
    .map(resolveImage)
    .filter((img): img is ResolvedImage => img !== null);
  const links = [
    project.links?.live ? { href: project.links.live, label: 'Live site' } : null,
    project.links?.github ? { href: project.links.github, label: 'Source on GitHub' } : null,
  ].filter((l): l is { href: string; label: string } => l !== null);
  const video = project.video?.src ? project.video : undefined;

  /* Image `sizes` follow the containers below (page: max-w-6xl; modal: max-w-5xl panel). */
  const coverSizes = isPage
    ? '(min-width: 1152px) 1072px, (min-width: 768px) calc(100vw - 5rem), calc(100vw - 2rem)'
    : '(min-width: 1088px) 928px, (min-width: 768px) calc(100vw - 10rem), calc(100vw - 4rem)';
  const gallerySizes =
    gallery.length > 1
      ? '(min-width: 1152px) 400px, (min-width: 640px) 45vw, calc(100vw - 2rem)'
      : '(min-width: 1152px) 816px, (min-width: 768px) 70vw, calc(100vw - 2rem)';

  const sections: Section[] = [];
  if (project.problem) {
    sections.push({
      key: 'problem',
      label: 'The problem',
      content: (
        <p className="max-w-[62ch] text-lg leading-relaxed text-pretty md:text-xl">
          {project.problem}
        </p>
      ),
    });
  }
  if (project.built.length > 0) {
    sections.push({
      key: 'built',
      label: 'What I built',
      content: <BuiltList items={project.built} />,
    });
  }
  for (const detail of project.details ?? []) {
    if (detail.items.length === 0) continue;
    sections.push({
      key: `detail-${slugify(detail.heading)}`,
      label: detail.heading,
      content: isSequenceDetail(detail) ? (
        <SequenceList items={detail.items} horizontal={isPage} />
      ) : (
        <DetailList items={detail.items} />
      ),
    });
  }
  if (project.result) {
    sections.push({
      key: 'result',
      label: 'The result',
      content: (
        <p className="max-w-[36ch] font-display text-[1.75rem] leading-snug font-normal tracking-[-0.01em] text-balance md:text-[2.25rem]">
          {project.result}
        </p>
      ),
    });
  }
  if (gallery.length > 0) {
    sections.push({
      key: 'gallery',
      label: 'Gallery',
      content: (
        <div className={gallery.length > 1 ? 'grid gap-4 sm:grid-cols-2' : undefined}>
          {gallery.map((image, i) => (
            <figure key={imageKey(image, i)} className="overflow-hidden border border-line bg-raised">
              <ProjectImage image={image} sizes={gallerySizes} />
            </figure>
          ))}
        </div>
      ),
    });
  }
  if (video) {
    sections.push({
      key: 'video',
      label: 'In motion',
      content: (
        <figure>
          <video
            src={video.src}
            poster={video.poster}
            controls
            preload="none"
            playsInline
            aria-label={video.caption ? undefined : `${project.title} — video`}
            className="block aspect-video w-full border border-line bg-bg object-contain"
          />
          {video.caption ? (
            <figcaption className="mt-3 text-sm text-muted">{video.caption}</figcaption>
          ) : null}
        </figure>
      ),
    });
  }

  const facts: { key: string; label: string; value: ReactNode; wide?: boolean }[] = [];
  if (project.role) facts.push({ key: 'role', label: 'Role', value: project.role });
  if (project.tech.length > 0) {
    facts.push({
      key: 'stack',
      label: 'Stack',
      wide: true,
      value: (
        <ul className="flex flex-wrap gap-x-2 gap-y-1">
          {project.tech.map((tech, i) => (
            <li key={tech} className="inline-flex items-center gap-2">
              {i > 0 ? (
                <span aria-hidden="true" className="text-muted">
                  /
                </span>
              ) : null}
              <span>{tech}</span>
            </li>
          ))}
        </ul>
      ),
    });
  }
  if (links.length > 0) {
    facts.push({
      key: 'links',
      label: 'Links',
      value: (
        <ul className="-my-2 flex flex-wrap gap-x-6">
          {links.map((link) => (
            <li key={link.href}>
              <ExternalLink href={link.href}>{link.label}</ExternalLink>
            </li>
          ))}
        </ul>
      ),
    });
  }

  const twoColumn = isPage
    ? 'md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] md:gap-12 md:py-16'
    : 'lg:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] lg:gap-12 lg:py-14';

  return (
    <div className="min-w-0">
      <header
        data-thread={isPage ? 'case-frame' : undefined}
        className={isPage ? 'relative mb-12 px-5 py-9 sm:px-8 md:mb-16 md:px-12 md:py-14' : 'mb-10 md:mb-14'}
      >
        <p className={LABEL}>
          Case study <span aria-hidden="true">—</span>{' '}
          <time dateTime={String(project.year)}>{project.year}</time>
        </p>
        <Title
          id={headingId}
          className={`mt-5 font-display font-normal tracking-[-0.03em] text-balance ${
            isPage
              ? 'max-w-[18ch] text-[clamp(2.5rem,7.5vw,6.25rem)] leading-[0.95]'
              : 'max-w-[20ch] text-[clamp(2.125rem,5.5vw,4.25rem)] leading-[0.98]'
          }`}
        >
          {project.title}
        </Title>
        <p className="mt-6 max-w-[56ch] text-lg leading-relaxed text-pretty md:mt-8 md:text-xl">
          {project.summary}
        </p>

        {facts.length > 0 ? (
          <dl className="mt-10 flex flex-wrap gap-x-12 gap-y-6 border-t border-line pt-6 md:mt-12">
            {facts.map((fact) => (
              <div key={fact.key} className={fact.wide ? 'min-w-0 basis-full sm:basis-auto sm:flex-1' : 'min-w-0'}>
                <dt className={LABEL}>{fact.label}</dt>
                <dd className="mt-2 text-base">{fact.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </header>

      {cover ? (
        <figure className="mb-14 overflow-hidden border border-line bg-raised md:mb-20">
          <ProjectImage image={cover} sizes={coverSizes} priority={isPage ? 'preload' : 'eager'} />
        </figure>
      ) : null}

      {sections.map((section, i) => {
        const id = `${idBase}-${section.key}`;
        return (
          <section
            key={section.key}
            aria-labelledby={id}
            data-reveal={isPage ? '' : undefined}
            className={`grid gap-6 border-t border-line py-10 ${twoColumn}`}
          >
            <div className={`flex items-baseline gap-4 ${isPage ? 'md:flex-col md:gap-3' : 'lg:flex-col lg:gap-3'}`}>
              <span
                aria-hidden="true"
                className="font-display text-xl text-accent italic tabular-nums"
              >
                {pad2(i + 1)}
              </span>
              <SectionHeading
                id={id}
                className="font-display text-[1.625rem] leading-tight font-normal tracking-[-0.01em] text-balance md:text-[1.875rem]"
              >
                {section.label}
              </SectionHeading>
            </div>
            <div className="min-w-0">{section.content}</div>
          </section>
        );
      })}
    </div>
  );
}
