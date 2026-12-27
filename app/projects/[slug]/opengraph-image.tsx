import { ImageResponse } from 'next/og';
import { notFound } from 'next/navigation';
import { GlowingThread, loadOgFonts, threadPath, truncate } from '@/components/seo/og';
import { getProfile, getProject, getProjectSlugs } from '@/lib/content';
import { BRAND } from '@/lib/seo';

const profile = getProfile();

export const alt = `Case study from the portfolio of ${profile.name}, ${profile.role}`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const dynamicParams = false;

export function generateStaticParams(): { slug: string }[] {
  return getProjectSlugs().map((slug) => ({ slug }));
}

export default async function ProjectOpengraphImage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const project = getProject(slug);
  if (!project) notFound();

  const fonts = await loadOgFonts();
  const title = truncate(project.title, 72);
  const thread = threadPath({
    width: size.width,
    baseline: 484,
    amplitude: 7,
    waves: 1.6,
    phase: 2.1,
    loopAt: 0.88,
    loopRadius: 28,
    loopSpan: 0.12,
    direction: 1,
  });

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '64px 72px',
          background: BRAND.ink,
          color: BRAND.paper,
          fontFamily: 'Fraunces',
        }}
      >
        <GlowingThread d={thread} width={size.width} height={size.height} />

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: 22,
            fontWeight: 600,
            letterSpacing: 4,
            textTransform: 'uppercase',
            color: BRAND.muted,
          }}
        >
          <span>{`Case study · ${project.year}`}</span>
          <span>{profile.name}</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div
            style={{
              display: 'flex',
              maxWidth: 1010,
              fontSize: title.length > 34 ? 72 : 84,
              fontWeight: 600,
              lineHeight: 1.02,
              letterSpacing: -2,
            }}
          >
            {title}
          </div>
          <div
            style={{
              display: 'flex',
              marginTop: 26,
              maxWidth: 940,
              fontSize: 30,
              fontStyle: 'italic',
              fontWeight: 400,
              lineHeight: 1.35,
              color: '#D9D2C6',
            }}
          >
            {truncate(project.summary, 170)}
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            maxWidth: 900,
            fontSize: 18,
            fontWeight: 600,
            lineHeight: 1.5,
            letterSpacing: 2.5,
            textTransform: 'uppercase',
            color: BRAND.muted,
          }}
        >
          {project.tech.join('  ·  ')}
        </div>
      </div>
    ),
    { ...size, fonts },
  );
}
