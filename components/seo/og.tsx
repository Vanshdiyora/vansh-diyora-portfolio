import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ImageResponse } from 'next/og';
import { BRAND } from '@/lib/seo';

/**
 * Server-only building blocks for the generated Open Graph / icon images
 * (next/og → satori). Satori reads WOFF/TTF/OTF but not WOFF2, hence the
 * dedicated static Fraunces cuts in assets/fonts/.
 */

type OgFont = NonNullable<NonNullable<ConstructorParameters<typeof ImageResponse>[1]>['fonts']>[number];

let fontsPromise: Promise<OgFont[]> | null = null;

/** Fraunces 600 (normal) + 400 (italic), read once per server process. */
export function loadOgFonts(): Promise<OgFont[]> {
  fontsPromise ??= Promise.all([
    readFile(join(process.cwd(), 'assets/fonts/Fraunces-600.woff')),
    readFile(join(process.cwd(), 'assets/fonts/Fraunces-400-Italic.woff')),
  ])
    .then(([semibold, italic]): OgFont[] => [
      { name: 'Fraunces', data: semibold, weight: 600, style: 'normal' },
      { name: 'Fraunces', data: italic, weight: 400, style: 'italic' },
    ])
    .catch((error: unknown) => {
      fontsPromise = null;
      throw error;
    });
  return fontsPromise;
}

/** Shorten to at most `max` characters on a word boundary, with an ellipsis. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:—–-]+$/, '')}…`;
}

export interface ThreadPathOptions {
  /** Canvas width in px. */
  width: number;
  /** Resting y of the thread. */
  baseline: number;
  /** Gentle wave amplitude in px. */
  amplitude?: number;
  /** Wave cycles across the width. */
  waves?: number;
  phase?: number;
  /** Where the loop sits along the thread, 0..1. */
  loopAt: number;
  /** Loop radius in px (the loop reaches 2× this from the baseline). */
  loopRadius: number;
  /** Fraction of the thread's length spent tying the loop. Default 0.16. */
  loopSpan?: number;
  /** -1 → loop rises above the baseline; 1 → loop hangs below it. */
  direction?: 1 | -1;
  /** Extra length beyond each edge so the ends never show. Default 40. */
  overscan?: number;
  /** Polyline resolution. Default 360. */
  points?: number;
}

/**
 * SVG path data for a thread crossing the canvas with one cursive loop: a soft
 * sine wave plus a windowed prolate-cycloid term whose backward sweep (faster
 * than the forward drift) makes the curve cross itself.
 */
export function threadPath(o: ThreadPathOptions): string {
  const n = o.points ?? 360;
  const overscan = o.overscan ?? 40;
  const amplitude = o.amplitude ?? 10;
  const waves = o.waves ?? 1.2;
  const phase = o.phase ?? 0;
  const span = o.loopSpan ?? 0.16;
  const dir = o.direction ?? -1;
  const x0 = -overscan;
  const length = o.width + overscan * 2;
  const a = o.loopAt - span / 2;

  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const s = i / (n - 1);
    let x = x0 + length * s;
    let y = o.baseline + amplitude * Math.sin(Math.PI * 2 * waves * s + phase);
    const u = (s - a) / span;
    if (u > 0 && u < 1) {
      const eased = u * u * (3 - 2 * u);
      const theta = Math.PI * 2 * eased;
      const r = o.loopRadius * Math.sin(Math.PI * u);
      x += r * Math.sin(theta);
      y += dir * r * (1 - Math.cos(theta));
    }
    parts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return parts.join(' ');
}

/** Layered strokes: a soft additive-looking glow around a vivid core (no SVG filters). */
const GLOW_LAYERS: readonly { width: number; opacity: number; color: string }[] = [
  { width: 34, opacity: 0.05, color: BRAND.glow },
  { width: 20, opacity: 0.09, color: BRAND.glow },
  { width: 11, opacity: 0.16, color: BRAND.glow },
  { width: 6, opacity: 0.38, color: BRAND.thread },
  { width: 3, opacity: 1, color: BRAND.thread },
  { width: 1.1, opacity: 0.65, color: '#FFD8C8' },
];

/** Full-canvas glowing thread; render it first so text paints above it. */
export function GlowingThread({ d, width, height }: { d: string; width: number; height: number }) {
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ position: 'absolute', left: 0, top: 0 }}
    >
      {GLOW_LAYERS.map((layer) => (
        <path
          key={layer.width}
          d={d}
          fill="none"
          stroke={layer.color}
          strokeOpacity={layer.opacity}
          strokeWidth={layer.width}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}

/** "VD" drawn as one continuous thread (viewBox 0 0 32 32) — same mark as app/icon.svg. */
export const MONOGRAM_PATH = 'M7.5 9.5 12.25 22.5 17 9.5v13c9.5 0 9.5-13 0-13';
