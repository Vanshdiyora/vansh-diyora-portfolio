import type { NextConfig } from 'next';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  images: {
    formats: ['image/avif', 'image/webp'],
    deviceSizes: [360, 390, 640, 768, 1024, 1280, 1440, 1920],
    imageSizes: [64, 128, 256, 384],
  },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      {
        source: '/resume/:file*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }],
      },
    ];
  },
};

/**
 * Canonical URLs, the sitemap, robots.txt, JSON-LD and metadataBase are absolute and
 * fixed at build time (lib/site.ts). Without NEXT_PUBLIC_SITE_URL (or Vercel's own URL
 * variables) they fall back to http://localhost:3000, which must never ship. Production
 * builds therefore say so loudly; set REQUIRE_SITE_URL=1 in a deploy pipeline to make
 * it a hard failure instead (local `next build` runs for testing stay possible).
 */
function checkSiteUrl(): void {
  const configured =
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.VERCEL_PROJECT_PRODUCTION_URL ||
    process.env.VERCEL_URL;
  if (configured) return;
  const message =
    'NEXT_PUBLIC_SITE_URL is not set: canonical URLs, sitemap.xml, robots.txt and JSON-LD ' +
    'will point at http://localhost:3000. Set it to the public origin before deploying.';
  if (process.env.REQUIRE_SITE_URL === '1') throw new Error(message);
  console.warn(`\n\u26a0 ${message}\n`);
}

export default function config(phase: string): NextConfig {
  if (phase === PHASE_PRODUCTION_BUILD) checkSiteUrl();
  return nextConfig;
}
