import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import CaseStudy from '@/components/project/CaseStudy';
import ProjectModal from '@/components/project/ProjectModal';
import { getProject, getProjectSlugs } from '@/lib/content';
import { projectMetadata } from '@/lib/seo';

/**
 * Intercepted /projects/[slug]: a soft navigation from inside the site (a project
 * card) opens the case study as a modal over the current page, with a shareable
 * URL. Hard loads and refreshes render the full page at app/projects/[slug].
 */

type Params = Promise<{ slug: string }>;

export const dynamicParams = false;

export function generateStaticParams(): { slug: string }[] {
  return getProjectSlugs().map((slug) => ({ slug }));
}

/** Same metadata as the full page, so the tab title and canonical follow the open case study. */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const project = getProject(slug);
  return project ? projectMetadata(project) : {};
}

export default async function ProjectModalRoute({ params }: { params: Params }) {
  const { slug } = await params;
  const project = getProject(slug);
  if (!project) notFound();

  const titleId = `case-study-modal-${project.slug}-title`;

  return (
    <ProjectModal key={project.slug} slug={project.slug} titleId={titleId}>
      <CaseStudy project={project} variant="modal" titleId={titleId} />
    </ProjectModal>
  );
}
