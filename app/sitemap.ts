import type { MetadataRoute } from 'next';
import { getProjects } from '@/lib/content';
import { absoluteImageUrl, absoluteUrl, projectUrl } from '@/lib/seo';

/** Home + every case study, generated from content/projects.ts. */
export default function sitemap(): MetadataRoute.Sitemap {
  const home: MetadataRoute.Sitemap[number] = {
    url: absoluteUrl('/'),
    changeFrequency: 'monthly',
    priority: 1,
  };

  const projects: MetadataRoute.Sitemap = getProjects().map((project) => {
    const images = [project.cover, ...(project.gallery ?? [])]
      .filter((asset) => asset !== undefined)
      .map(absoluteImageUrl);
    return {
      url: projectUrl(project.slug),
      changeFrequency: 'yearly',
      priority: project.featured ? 0.8 : 0.6,
      ...(images.length > 0 ? { images } : {}),
    };
  });

  return [home, ...projects];
}
