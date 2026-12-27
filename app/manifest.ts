import type { MetadataRoute } from 'next';
import { getProfile } from '@/lib/content';
import { BRAND } from '@/lib/seo';

export default function manifest(): MetadataRoute.Manifest {
  const profile = getProfile();
  return {
    name: `${profile.name} — ${profile.role}`,
    short_name: profile.initials,
    description: profile.tagline,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: BRAND.ink,
    theme_color: BRAND.ink,
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/apple-icon', sizes: '180x180', type: 'image/png' },
    ],
  };
}
