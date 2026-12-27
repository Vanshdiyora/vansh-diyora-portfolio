import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';
import ThreadRoot from '@/components/thread/ThreadRoot';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { SkipLink } from '@/components/layout/SkipLink';
import { BOOT_SCRIPT } from '@/lib/boot-script';
import { getProfile } from '@/lib/content';
import { siteOpenGraph } from '@/lib/seo';
import { siteUrl } from '@/lib/site';
import './globals.css';

/* Fonts: self-hosted variable files. Only the upright display face and the sans are preloaded;
   the italic display face loads on first use (it has its own CSS variable). */
const fraunces = localFont({
  src: './fonts/Fraunces-Variable.woff2',
  weight: '300 900',
  style: 'normal',
  variable: '--font-fraunces',
  display: 'swap',
  preload: true,
  fallback: ['ui-serif', 'Georgia', 'serif'],
  adjustFontFallback: 'Times New Roman',
});

const frauncesItalic = localFont({
  src: './fonts/Fraunces-Variable-Italic.woff2',
  weight: '300 900',
  style: 'italic',
  variable: '--font-fraunces-italic',
  display: 'swap',
  preload: false,
  fallback: ['ui-serif', 'Georgia', 'serif'],
  adjustFontFallback: 'Times New Roman',
});

const instrumentSans = localFont({
  src: './fonts/InstrumentSans-Variable.woff2',
  weight: '400 700',
  style: 'normal',
  variable: '--font-instrument',
  display: 'swap',
  preload: true,
  fallback: ['ui-sans-serif', 'system-ui', 'sans-serif'],
});

const profile = getProfile();
const defaultTitle = `${profile.name} — ${profile.role}`;

/** A focused subset of skills for search engines: the first few of every group, de-duplicated. */
const keywords = [
  ...new Set([
    profile.name,
    profile.role,
    ...profile.focus,
    ...profile.skills.flatMap((group) => group.skills.slice(0, 3)),
  ]),
];

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: defaultTitle,
    template: `%s — ${profile.name}`,
  },
  description: profile.tagline,
  applicationName: profile.name,
  authors: [{ name: profile.name, url: siteUrl }],
  creator: profile.name,
  keywords,
  // No canonical / og:url here: they would be inherited by every page that does not
  // override them (404, contact outcomes). The home page and project pages set their own.
  openGraph: siteOpenGraph(profile),
  twitter: {
    card: 'summary_large_image',
    title: defaultTitle,
    description: profile.tagline,
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
    },
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'dark light',
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#0D0E12' },
    { media: '(prefers-color-scheme: light)', color: '#F3EEE4' },
  ],
};

export default function RootLayout({ children, modal }: { children: ReactNode; modal: ReactNode }) {
  return (
    <html
      lang="en"
      data-theme="dark"
      data-scroll-behavior="smooth"
      suppressHydrationWarning
      className={`${fraunces.variable} ${frauncesItalic.variable} ${instrumentSans.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
      </head>
      <body>
        <ThreadRoot>
          <SkipLink />
          <SiteHeader />
          <main id="main" data-intro-hide tabIndex={-1}>
            {children}
          </main>
          <SiteFooter />
          {modal}
        </ThreadRoot>
      </body>
    </html>
  );
}
