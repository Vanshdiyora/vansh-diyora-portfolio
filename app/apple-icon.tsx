import { ImageResponse } from 'next/og';
import { MONOGRAM_PATH } from '@/components/seo/og';
import { BRAND } from '@/lib/seo';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

/** Home-screen icon: the thread monogram, glowing on deep ink (iOS rounds the corners). */
export default function AppleIcon() {
  const layers = [
    { width: 5.5, opacity: 0.1, color: BRAND.glow },
    { width: 3.6, opacity: 0.22, color: BRAND.glow },
    { width: 2.1, opacity: 1, color: BRAND.thread },
  ];
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: BRAND.ink,
        }}
      >
        <svg width="124" height="124" viewBox="0 0 32 32">
          {layers.map((layer) => (
            <path
              key={layer.width}
              d={MONOGRAM_PATH}
              fill="none"
              stroke={layer.color}
              strokeOpacity={layer.opacity}
              strokeWidth={layer.width}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
        </svg>
      </div>
    ),
    { ...size },
  );
}
