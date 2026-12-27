import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import CaseStudy from '@/components/project/CaseStudy';
import { ProjectJsonLd } from '@/components/seo/JsonLd';
import ThreadStation from '@/components/thread/ThreadStation';
import { getAdjacentProjects, getProject, getProjectSlugs } from '@/lib/content';
import { projectMetadata, projectPath } from '@/lib/seo';

type Params = Promise<{ slug: string }>;

export const dynamicParams = false;

export function generateStaticParams(): { slug: string }[] {
  return getProjectSlugs().map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const project = getProject(slug);
  return project ? projectMetadata(project) : {};
}

const LABEL = 'text-xs font-medium uppercase tracking-[0.14em] text-muted';
const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-accent';

function Arrow({ direction }: { direction: 'left' | 'right' }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 12"
      width="20"
      height="12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className={`shrink-0 transition-transform duration-300 ease-out motion-reduce:transition-none ${
        direction === 'left'
          ? 'rotate-180 group-hover:-translate-x-1'
          : 'group-hover:translate-x-1'
      }`}
    >
      <path d="M0 6h18M13 1l5 5-5 5" />
    </svg>
  );
}

export default async function ProjectPage({ params }: { params: Params }) {
  const { slug } = await params;
  const project = getProject(slug);
  if (!project) notFound();

  const { prev, next } = getAdjacentProjects(slug);
  const titleId = `case-study-${project.slug}-title`;

  return (
    <article
      data-station="case-study"
      aria-labelledby={titleId}
      className="relative mx-auto w-full max-w-6xl safe-x pt-6 pb-24 [--safe-x:1.25rem] sm:[--safe-x:1.5rem] md:[--safe-x:2.5rem] md:pt-10 md:pb-32"
    >
      <ThreadStation kind="case-study" />

      <nav aria-label="Breadcrumb" className="mb-8 md:mb-12">
        <Link
          href="/#projects"
          className={`group -ml-1 inline-flex min-h-11 items-center gap-3 px-1 ${LABEL} hover:text-fg ${FOCUS}`}
        >
          <Arrow direction="left" />
          All projects
        </Link>
      </nav>

      <CaseStudy project={project} variant="page" titleId={titleId} />

      {prev || next ? (
        <nav
          aria-label="More case studies"
          className="mt-16 grid border-t border-line md:mt-24 md:grid-cols-2"
        >
          {/*
            Plain anchors on purpose: the root @modal slot intercepts every soft
            navigation to /projects/*, so a <Link> here would open the next case
            study as a modal over this page instead of loading its full page.
          */}
          {prev ? (
            <a
              href={projectPath(prev.slug)}
              rel="prev"
              className={`group flex min-h-11 flex-col gap-3 py-8 md:py-10 md:pr-10 ${FOCUS}`}
            >
              <span className={`inline-flex items-center gap-3 ${LABEL}`}>
                <Arrow direction="left" />
                Previous project
              </span>
              <span className="font-display text-[clamp(1.5rem,3vw,2.25rem)] leading-tight tracking-[-0.02em] text-balance">
                {prev.title}
              </span>
            </a>
          ) : null}
          {next ? (
            <a
              href={projectPath(next.slug)}
              rel="next"
              className={`group flex min-h-11 flex-col gap-3 py-8 md:col-start-2 md:items-end md:py-10 md:pl-10 md:text-right ${
                prev ? 'border-t border-line md:border-t-0 md:border-l' : ''
              } ${FOCUS}`}
            >
              <span className={`inline-flex items-center gap-3 ${LABEL}`}>
                Next project
                <Arrow direction="right" />
              </span>
              <span className="font-display text-[clamp(1.5rem,3vw,2.25rem)] leading-tight tracking-[-0.02em] text-balance">
                {next.title}
              </span>
            </a>
          ) : null}
        </nav>
      ) : null}

      <ProjectJsonLd project={project} />
    </article>
  );
}
