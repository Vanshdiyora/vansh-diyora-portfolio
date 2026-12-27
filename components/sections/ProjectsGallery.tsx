'use client';

import { useEffect, useRef, useState } from 'react';
import { emit } from '@/lib/events';
import { ProjectCard, type ProjectCardData } from './ProjectCard';

interface ProjectsGalleryProps {
  projects: ProjectCardData[];
  /** Filter options (every technology used across projects). */
  tech: string[];
}

function visibleFor(projects: ProjectCardData[], filter: string | null): ProjectCardData[] {
  return filter ? projects.filter((project) => project.tech.includes(filter)) : projects;
}

/**
 * Technology filter + the rail of hanging project cards. Without JS the filter is hidden
 * and every card is shown. After a filter changes the DOM, `layout:change` tells the thread
 * to re-measure its anchors.
 */
export default function ProjectsGallery({ projects, tech }: ProjectsGalleryProps) {
  const [filter, setFilter] = useState<string | null>(null);
  /** Cards that just (re)appeared because of a filter change — only these fade in. */
  const [entering, setEntering] = useState<ReadonlySet<string>>(() => new Set());

  const visible = visibleFor(projects, filter);
  const count = visible.length;

  const lastFilter = useRef(filter);
  useEffect(() => {
    if (lastFilter.current === filter) return;
    lastFilter.current = filter;
    emit('layout:change');
  }, [filter]);

  const choose = (value: string | null) => {
    const next = filter === value ? null : value;
    if (next === filter) return;
    const shown = new Set(visible.map((project) => project.slug));
    setEntering(new Set(visibleFor(projects, next).map((p) => p.slug).filter((slug) => !shown.has(slug))));
    setFilter(next);
  };

  return (
    <div className="mt-12 md:mt-16">
      {tech.length > 1 ? (
        <div data-filter role="group" aria-label="Filter projects by technology" className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={filter === null}
            onClick={() => choose(null)}
            className="filter-chip"
          >
            All
          </button>
          {tech.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={filter === item}
              onClick={() => choose(item)}
              className="filter-chip"
            >
              {item}
            </button>
          ))}
        </div>
      ) : null}

      <p aria-live="polite" aria-atomic="true" className="eyebrow mt-6 text-muted">
        Showing {count} {count === 1 ? 'project' : 'projects'}
        {filter ? (
          <>
            {' '}
            using <span className="text-fg">{filter}</span>
          </>
        ) : null}
      </p>

      <div data-thread="rail" className="mt-6 pt-16 md:pt-20">
        <ul className="grid gap-x-6 gap-y-20 md:grid-cols-2 md:gap-x-8 xl:grid-cols-3 xl:gap-x-10">
          {visible.map((project) => (
            <li key={project.slug}>
              <ProjectCard project={project} animate={entering.has(project.slug)} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
