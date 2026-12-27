import type { Metadata } from 'next';
import type { ImageAsset, Profile, Project } from '@/content/types';
import { getProfile } from '@/lib/content';
import { absoluteUrl, siteUrl } from '@/lib/site';

/**
 * SEO helpers: absolute URLs, per-project metadata and schema.org JSON-LD
 * builders. Every fact comes from the content files via lib/content.ts.
 */

/* ------------------------------------------------------------------ */
/* Brand constants (mirror the design tokens; used where CSS can't go:  */
/* Open Graph images, icons, the web manifest).                         */
/* ------------------------------------------------------------------ */

export const BRAND = {
  /** --bg (dark) — deep ink */
  ink: '#0D0E12',
  /** --raised (dark) */
  raised: '#16181D',
  /** --fg (dark) — warm off-white */
  paper: '#F1ECE2',
  /** --muted (dark) */
  muted: '#A59E92',
  /** --thread-core (dark) */
  thread: '#FF6B3D',
  /** --thread-glow (dark) */
  glow: '#FF5A1F',
} as const;

export const OG_IMAGE_SIZE = { width: 1200, height: 630 } as const;

/* ------------------------------------------------------------------ */
/* URLs                                                                 */
/* ------------------------------------------------------------------ */

export { absoluteUrl, siteUrl };

/* ------------------------------------------------------------------ */
/* Site-wide metadata pieces                                            */
/* ------------------------------------------------------------------ */

/**
 * Open Graph fields shared by every page. Next merges metadata shallowly, so a page
 * that sets `openGraph` must spread these back in. `url` is deliberately absent: only
 * pages that set their own canonical declare an og:url (the root layout used to set
 * '/', which every other page — 404, contact outcomes — then inherited).
 */
export function siteOpenGraph(profile: Profile = getProfile()) {
  return {
    type: 'website' as const,
    siteName: profile.name,
    locale: 'en_IN',
    title: `${profile.name} — ${profile.role}`,
    description: profile.tagline,
  };
}

export function projectPath(slug: string): string {
  return `/projects/${slug}`;
}

export function projectUrl(slug: string): string {
  return absoluteUrl(projectPath(slug));
}

/** Stable node id for the site owner, referenced by every other JSON-LD node. */
export function personId(): string {
  return absoluteUrl('/#person');
}

function websiteId(): string {
  return absoluteUrl('/#website');
}

/** Public path of an image asset (static imports resolve to their hashed /_next path). */
export function imageSrc(asset: ImageAsset): string {
  return typeof asset.src === 'string' ? asset.src : asset.src.src;
}

export function absoluteImageUrl(asset: ImageAsset): string {
  const src = imageSrc(asset);
  return /^https?:\/\//i.test(src) ? src : absoluteUrl(src);
}

/* ------------------------------------------------------------------ */
/* JSON-LD                                                              */
/* ------------------------------------------------------------------ */

export type JsonLdValue = string | number | boolean | null | JsonLdNode | readonly JsonLdValue[];
export interface JsonLdNode {
  [key: string]: JsonLdValue | undefined;
}

const JSON_LD_ESCAPES: Record<string, string> = {
  '<': '\\u003c',
  '>': '\\u003e',
  '&': '\\u0026',
  ['\u2028']: '\\u2028',
  ['\u2029']: '\\u2029',
};

/**
 * Serialise structured data for an inline <script type="application/ld+json">.
 * `<` is escaped as \u003c (plus `>`, `&` and the JS line separators) so content
 * can never close the script element or inject markup.
 */
export function serializeJsonLd(data: JsonLdNode): string {
  return JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, (ch) => JSON_LD_ESCAPES[ch] ?? ch);
}

/** Every skill across all groups, de-duplicated, in content order. */
export function flattenSkills(profile: Profile = getProfile()): string[] {
  return [...new Set(profile.skills.flatMap((group) => group.skills))];
}

/** Companies of roles that are still current (end === null), de-duplicated. */
export function currentEmployers(profile: Profile = getProfile()): string[] {
  return [...new Set(profile.experience.filter((e) => e.end === null).map((e) => e.company))];
}

/** ISO 3166-1 alpha-2 codes for country names that appear in the content. */
const COUNTRY_CODES: Record<string, string> = {
  india: 'IN',
};

/** 'Mumbai, India' → { locality: 'Mumbai', country: 'IN' }. */
export function parseLocation(location: string): { locality?: string; country?: string } {
  const parts = location
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return {};
  if (parts.length === 1) return { locality: parts[0] };
  const countryName = parts[parts.length - 1];
  return {
    locality: parts[0],
    country: COUNTRY_CODES[countryName.toLowerCase()] ?? countryName,
  };
}

function compact<T>(values: readonly (T | undefined | null | false)[]): T[] {
  return values.filter((v): v is T => v !== undefined && v !== null && v !== false);
}

function personReference(profile: Profile): JsonLdNode {
  return {
    '@type': 'Person',
    '@id': personId(),
    name: profile.name,
    url: absoluteUrl('/'),
  };
}

/** schema.org Person (plus the WebSite it owns) for the home page. */
export function buildPersonJsonLd(profile: Profile = getProfile()): JsonLdNode {
  const { locality, country } = parseLocation(profile.location);
  const sameAs = compact([
    profile.links.github,
    profile.links.linkedin,
    ...(profile.links.other ?? []).map((l) => l.href),
  ]);
  const employers = currentEmployers(profile);
  const alumni = [...new Set(profile.education.map((e) => e.institution))];
  const knowsAbout = flattenSkills(profile);

  const person: JsonLdNode = {
    '@type': 'Person',
    '@id': personId(),
    name: profile.name,
    jobTitle: profile.role,
    description: profile.tagline,
    url: absoluteUrl('/'),
    email: `mailto:${profile.email}`,
    image: profile.photo ? absoluteImageUrl(profile.photo) : undefined,
    address:
      locality || country
        ? {
            '@type': 'PostalAddress',
            addressLocality: locality,
            addressCountry: country,
          }
        : undefined,
    sameAs: sameAs.length ? sameAs : undefined,
    worksFor:
      employers.length === 0
        ? undefined
        : employers.length === 1
          ? { '@type': 'Organization', name: employers[0] }
          : employers.map((name) => ({ '@type': 'Organization', name })),
    alumniOf:
      alumni.length === 0
        ? undefined
        : alumni.length === 1
          ? { '@type': 'CollegeOrUniversity', name: alumni[0] }
          : alumni.map((name) => ({ '@type': 'CollegeOrUniversity', name })),
    knowsAbout: knowsAbout.length ? knowsAbout : undefined,
    hasCredential: profile.certifications.length
      ? profile.certifications.map((c) => ({
          '@type': 'EducationalOccupationalCredential',
          name: c.name,
          identifier: c.code,
          credentialCategory: 'certification',
          dateCreated: c.date,
          recognizedBy: { '@type': 'Organization', name: c.issuer },
          url: c.url,
        }))
      : undefined,
  };

  const website: JsonLdNode = {
    '@type': 'WebSite',
    '@id': websiteId(),
    name: profile.name,
    description: profile.tagline,
    url: absoluteUrl('/'),
    author: { '@id': personId() },
    publisher: { '@id': personId() },
  };

  return { '@context': 'https://schema.org', '@graph': [person, website] };
}

/**
 * CreativeWork for a case study — SoftwareSourceCode (a CreativeWork subtype)
 * with codeRepository when the project links to GitHub — plus its breadcrumb trail.
 */
export function buildProjectJsonLd(project: Project, profile: Profile = getProfile()): JsonLdNode {
  const url = projectUrl(project.slug);
  const repository = project.links?.github;

  const work: JsonLdNode = {
    '@type': repository ? 'SoftwareSourceCode' : 'CreativeWork',
    '@id': `${url}#work`,
    name: project.title,
    headline: project.title,
    description: project.summary,
    url,
    mainEntityOfPage: url,
    keywords: project.tech.length ? project.tech.join(', ') : undefined,
    dateCreated: String(project.year),
    author: personReference(profile),
    image: project.cover ? absoluteImageUrl(project.cover) : undefined,
    codeRepository: repository,
  };

  const breadcrumbs: JsonLdNode = {
    '@type': 'BreadcrumbList',
    '@id': `${url}#breadcrumbs`,
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: profile.name, item: absoluteUrl('/') },
      { '@type': 'ListItem', position: 2, name: 'Projects', item: absoluteUrl('/#projects') },
      { '@type': 'ListItem', position: 3, name: project.title, item: url },
    ],
  };

  return { '@context': 'https://schema.org', '@graph': [work, breadcrumbs] };
}

/* ------------------------------------------------------------------ */
/* Metadata                                                             */
/* ------------------------------------------------------------------ */

/**
 * Metadata for /projects/[slug]. The title is the bare project title — the root
 * layout's `title.template` adds the site name. Open Graph / Twitter images come
 * from the colocated opengraph-image / twitter-image routes.
 */
export function projectMetadata(project: Project, profile: Profile = getProfile()): Metadata {
  const url = projectUrl(project.slug);
  return {
    title: project.title,
    description: project.summary,
    keywords: project.tech,
    authors: [{ name: profile.name, url: absoluteUrl('/') }],
    alternates: { canonical: url },
    openGraph: {
      type: 'article',
      url,
      title: project.title,
      description: project.summary,
      siteName: profile.name,
      authors: [absoluteUrl('/')],
      tags: project.tech,
    },
    twitter: {
      card: 'summary_large_image',
      title: project.title,
      description: project.summary,
    },
  };
}
