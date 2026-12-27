import { profile } from '@/content/profile';
import { projects } from '@/content/projects';
import type { Profile, Project } from '@/content/types';

/** Typed accessors over the content files. Keep content files pure data. */

export function getProfile(): Profile {
  return profile;
}

/** Featured first, then newest first, then title. */
export function getProjects(): Project[] {
  return [...(projects as Project[])].sort(
    (a, b) =>
      Number(b.featured) - Number(a.featured) || b.year - a.year || a.title.localeCompare(b.title),
  );
}

export function getProject(slug: string): Project | undefined {
  return (projects as Project[]).find((p) => p.slug === slug);
}

export function getProjectSlugs(): string[] {
  return (projects as Project[]).map((p) => p.slug);
}

/** Every technology used across projects, ordered by frequency then name. */
export function getAllTech(): string[] {
  const counts = new Map<string, number>();
  for (const p of projects as Project[]) {
    for (const t of p.tech) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([t]) => t);
}

/** Neighbouring projects for "next / previous" links on case-study pages. */
export function getAdjacentProjects(slug: string): { prev?: Project; next?: Project } {
  const list = getProjects();
  const i = list.findIndex((p) => p.slug === slug);
  if (i === -1) return {};
  return { prev: list[i - 1], next: list[i + 1] };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2025-07' → 'Jul 2025'. */
export function formatMonth(iso: string): string {
  const [y, m] = iso.split('-').map(Number);
  return `${MONTHS[(m ?? 1) - 1]} ${y}`;
}

/** 'Jul 2025 – Present' */
export function formatRange(start: string, end: string | null): string {
  return `${formatMonth(start)} – ${end ? formatMonth(end) : 'Present'}`;
}
