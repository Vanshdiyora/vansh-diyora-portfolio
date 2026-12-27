/**
 * Home-page sections in document order. `index` is the number shown in each section's
 * label ("01 — About"); hrefs are root-relative so they work from every route.
 */
export interface SectionLink {
  id: string;
  label: string;
  index: string;
  href: string;
}

export const SECTIONS = {
  about: { id: 'about', label: 'About', index: '01', href: '/#about' },
  skills: { id: 'skills', label: 'Skills', index: '02', href: '/#skills' },
  projects: { id: 'projects', label: 'Projects', index: '03', href: '/#projects' },
  experience: { id: 'experience', label: 'Experience', index: '04', href: '/#experience' },
  education: { id: 'education', label: 'Education', index: '05', href: '/#education' },
  contact: { id: 'contact', label: 'Contact', index: '06', href: '/#contact' },
} as const satisfies Record<string, SectionLink>;

/** Primary navigation (header + mobile menu). */
export const PRIMARY_NAV: readonly SectionLink[] = [
  SECTIONS.about,
  SECTIONS.skills,
  SECTIONS.projects,
  SECTIONS.experience,
  SECTIONS.contact,
];

/** Every section (footer index). */
export const ALL_SECTIONS: readonly SectionLink[] = Object.values(SECTIONS);
