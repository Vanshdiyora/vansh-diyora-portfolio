import { ImageResponse } from 'next/og';
import { GlowingThread, loadOgFonts, threadPath } from '@/components/seo/og';
import { getProfile } from '@/lib/content';
import { BRAND } from '@/lib/seo';

const profile = getProfile();

export const alt = `${profile.name} — ${profile.role}. ${profile.tagline}`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function OpengraphImage() {
  const fonts = await loadOgFonts();
  const thread = threadPath({
    width: size.width,
    baseline: 430,
    amplitude: 12,
    waves: 1.15,
    phase: 0.5,
    // Loop sits in the word space between first and last name.
    loopAt: 0.415,
    loopRadius: 56,
    loopSpan: 0.17,
    direction: -1,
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
          <span>{profile.role}</span>
          <span>{profile.location}</span>
        </div>

        <div
          style={{
            display: 'flex',
            fontSize: 144,
            fontWeight: 600,
            lineHeight: 0.9,
            letterSpacing: -4.5,
          }}
        >
          {profile.name}
        </div>

        <div
          style={{
            display: 'flex',
            maxWidth: 900,
            fontSize: 32,
            fontStyle: 'italic',
            fontWeight: 400,
            lineHeight: 1.3,
            color: '#D9D2C6',
          }}
        >
          {profile.tagline}
        </div>
      </div>
    ),
    { ...size, fonts },
  );
}
