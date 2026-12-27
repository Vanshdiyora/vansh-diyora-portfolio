import type { StaticImageData } from 'next/image';

/**
 * Content model for the portfolio. Everything the site renders about Vansh
 * comes from `content/profile.ts` and `content/projects.ts`, typed by these
 * interfaces. Optional fields are hidden by the UI when absent — never fill
 * them with invented facts.
 */

export interface ExternalLink {
  label: string;
  href: string;
}

export interface ImageAsset {
  /**
   * Prefer a static import (`import cover from './images/my-project/cover.png'`):
   * Next.js then knows width/height and generates the blurred placeholder
   * automatically. A `/public` path string also works if width/height are given.
   */
  src: StaticImageData | string;
  alt: string;
  /** Required when `src` is a string path. */
  width?: number;
  /** Required when `src` is a string path. */
  height?: number;
  /** Optional tiny base64 image for string paths (static imports get one automatically). */
  blurDataURL?: string;
}

export interface SkillGroup {
  name: string;
  skills: string[];
}

export interface ExperienceEntry {
  company: string;
  role: string;
  location: string;
  /** ISO month, e.g. '2025-07' */
  start: string;
  /** ISO month, or null while the role is current */
  end: string | null;
  highlights: string[];
}

export interface EducationEntry {
  institution: string;
  degree: string;
  location: string;
  startYear: number;
  endYear: number;
}

export interface Certification {
  code: string;
  name: string;
  issuer: string;
  /** ISO month, e.g. '2025-11' */
  date: string;
  /** Verification / badge URL, if you have one. */
  url?: string;
}

export interface CompetitiveProfile {
  platform: string;
  maxRating: number;
  /** Rank title, e.g. 'Pupil' */
  title?: string;
  /** Free text so it can say '150+' */
  solved: string;
  focus: string[];
  url?: string;
}

export interface Profile {
  name: string;
  /** Used by the monogram / favicon. */
  initials: string;
  role: string;
  /** Short focus areas shown under the role. */
  focus: string[];
  /** One-line intro: what you do and for whom. */
  tagline: string;
  /** 3–5 sentences, one paragraph per array item. */
  about: string[];
  /**
   * Optional display headline for the About section. Wrap one word in *asterisks* to
   * set it in the accent italic, e.g. 'I build the systems behind *grounded* AI.'.
   * Without it the section uses a neutral 'About me.'.
   */
  aboutHeadline?: string;
  location: string;
  email: string;
  links: {
    github?: string;
    linkedin?: string;
    other?: ExternalLink[];
  };
  resume: { href: string; fileName: string } | null;
  photo: ImageAsset | null;
  skills: SkillGroup[];
  experience: ExperienceEntry[];
  education: EducationEntry[];
  certifications: Certification[];
  competitive: CompetitiveProfile[];
}

export interface ProjectDetail {
  heading: string;
  items: string[];
}

export interface Project {
  /** URL segment: /projects/[slug]. Lowercase, hyphenated, unique. */
  slug: string;
  title: string;
  year: number;
  /** One-line summary for cards, meta descriptions and Open Graph. */
  summary: string;
  /** The problem the project addresses. Hidden when absent. */
  problem?: string;
  /** What you built — one bullet per item. */
  built: string[];
  /** Outcome / impact. Hidden when absent. */
  result?: string;
  /** Your role (e.g. 'Solo developer'). Hidden when absent. */
  role?: string;
  /** Optional structured breakdowns shown in the case study. */
  details?: ProjectDetail[];
  /** Technologies — these drive the project filter automatically. */
  tech: string[];
  /** Card + case-study hero image. Hidden when absent (typographic card instead). */
  cover?: ImageAsset;
  /** Additional case-study images. */
  gallery?: ImageAsset[];
  /** Optional video (e.g. an MP4 in /public). */
  video?: { src: string; poster?: string; caption?: string };
  links?: {
    live?: string;
    github?: string;
  };
  /** Featured projects are listed first. */
  featured: boolean;
}
