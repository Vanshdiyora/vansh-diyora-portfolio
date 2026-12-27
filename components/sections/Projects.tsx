import ThreadStation from '@/components/thread/ThreadStation';
import { SECTIONS } from '@/components/layout/nav';
import { getAllTech, getProjects } from '@/lib/content';
import { Container } from '@/components/ui/Container';
import { SectionHeading } from '@/components/ui/SectionHeading';
import type { ProjectCardData } from './ProjectCard';
import ProjectsGallery from './ProjectsGallery';

/** Selected work: cards hanging from the thread's rail, filterable by technology. */
export function Projects() {
  const projects = getProjects();
  if (projects.length === 0) return null;

  const cards: ProjectCardData[] = projects.map((project, i) => ({
    slug: project.slug,
    title: project.title,
    year: project.year,
    summary: project.summary,
    tech: project.tech,
    cover: project.cover,
    number: String(i + 1).padStart(2, '0'),
  }));

  return (
    <section
      id="projects"
      data-station="projects"
      aria-labelledby="projects-title"
      // Swinging cards may tilt past the viewport edge: clip them instead of creating
      // horizontal scroll (clip, unlike hidden, leaves vertical overflow visible).
      className="section-y relative overflow-x-clip"
    >
      <ThreadStation kind="projects" />
      <Container>
        <SectionHeading
          index={SECTIONS.projects.index}
          label={SECTIONS.projects.label}
          titleId="projects-title"
          title="Selected work"
          intro="Open a project for the full case study: what was built, how it fits together and the stack behind it."
        />
        <ProjectsGallery projects={cards} tech={getAllTech()} />
      </Container>
    </section>
  );
}
