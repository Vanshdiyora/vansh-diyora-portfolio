import { textOutline, line } from '@/lib/thread/shapes';
import { clamp, concatPaths, rectOf, resample } from '@/lib/thread/geometry';
import type { Path, StationFactory } from '@/lib/thread/types';
import { copyPath, pathBuffer, writeViewportLine } from './hero-about-common';

/**
 * HERO — the thread traces the outline of the name `[data-thread="name"]`.
 *
 * This is the shape the intro loader flows into: IntroController releases its loader
 * override (`engine.setOverride(null, { duration })`) once `director.isStationReady('hero')`
 * is true, and the engine morphs to the director's scene, which at the top of the page is
 * exactly this station's `shape`. There is no second "hero target" anywhere else.
 *
 * Geometry follows the RENDERED glyphs: every `[data-word]` is rasterised at its own DOM
 * rect, so when the name wraps (narrow phones) each line is outlined where it really is.
 * Between wrapped lines the thread is routed around the text — down into the gap under
 * the upper line, left past the start of the next line, then in along its baseline —
 * instead of the straight diagonal bridge that would cut through the letters.
 *
 * Fonts: the director rebuilds every station on `document.fonts` `loadingdone` / `ready`.
 * As a belt-and-braces step this station also checks the name's own face and, if it is not
 * loaded yet, loads it and asks for a rebuild — so the outline never stays on fallback glyphs.
 */

const NAME_SELECTOR = '[data-thread="name"]';
const WORD_SELECTOR = '[data-word]';

/** Spring feel: crisp but elastic, letters spring back after a pluck. */
const PHYSICS = { stiffness: 0.14, damping: 0.85 } as const;

interface WordInfo {
  el: HTMLElement;
  top: number;
  height: number;
}

interface Bounds {
  minX: number;
  minY: number;
  maxY: number;
}

function boundsOf(p: Path): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < p.length; i += 2) {
    const x = p[i];
    const y = p[i + 1];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxY };
}

/** Group the visible word spans into rendered lines (by their vertical position). */
function wordLines(name: HTMLElement): HTMLElement[][] {
  const words: WordInfo[] = [];
  name.querySelectorAll<HTMLElement>(WORD_SELECTOR).forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && (el.textContent ?? '').trim()) {
      words.push({ el, top: r.top, height: r.height });
    }
  });
  const lines: HTMLElement[][] = [];
  let current: HTMLElement[] = [];
  let lineTop = 0;
  let lineHeight = 0;
  for (const w of words) {
    if (current.length > 0 && Math.abs(w.top - lineTop) > Math.max(lineHeight, w.height) * 0.5) {
      lines.push(current);
      current = [];
    }
    if (current.length === 0) {
      lineTop = w.top;
      lineHeight = w.height;
    }
    current.push(w.el);
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

/**
 * Detour from the end of one line (E) to the start of the next (S): drop into the gap
 * below the upper line, run left past the lower line's left edge, descend, then come in
 * along the lower line's baseline. Contours start/end at their bottom-left-most point,
 * so S sits at the lower-left of the first letter and the last leg never crosses glyphs.
 */
function lineBridge(prev: Path, next: Path, gutter: number): Path {
  const pb = boundsOf(prev);
  const nb = boundsOf(next);
  const ex = prev[prev.length - 2];
  const ey = prev[prev.length - 1];
  const sx = next[0];
  const sy = next[1];
  // Middle of the gap between the lines' outlines (tight leading can make it tiny / negative).
  const yc = Math.max(ey, (pb.maxY + nb.minY) / 2);
  const xl = Math.max(2, Math.min(nb.minX, sx) - gutter);
  if (yc >= sy) {
    // No usable gap (unexpected layout): fall back to the straight bridge.
    return line(ex, ey, sx, sy);
  }
  return concatPaths(line(ex, ey, ex, yc), line(ex, yc, xl, yc), line(xl, yc, xl, sy), line(xl, sy, sx, sy));
}

/** Outline of the name as one polyline that follows the actually rendered lines. */
function outlineName(name: HTMLElement, dilate: number): Path {
  const lines = wordLines(name);
  // One line (or no word spans): the shape builder handles it directly.
  if (lines.length <= 1) return textOutline(name, { dilate });

  const parts: Path[] = [];
  let prev: Path | null = null;
  const gutter = Math.max(8, dilate * 2.5);
  for (const words of lines) {
    // Each word span is outlined on its own (cached per element) at its rendered rect;
    // words on the same line join along the baseline exactly as textOutline joins them.
    const linePath = concatPaths(...words.map((w) => textOutline(w, { dilate })));
    if (linePath.length < 4) continue;
    if (prev) parts.push(lineBridge(prev, linePath, gutter));
    parts.push(linePath);
    prev = linePath;
  }
  return parts.length > 0 ? concatPaths(...parts) : textOutline(name, { dilate });
}

/** A short line at the top of the section when the name element is missing. */
function sectionFallback(el: HTMLElement): Path {
  const r = rectOf(el);
  const y = r.y + Math.min(r.h * 0.4, 240);
  return line(r.x + r.w * 0.08, y, r.x + r.w * 0.92, y);
}

function fontShorthand(cs: CSSStyleDeclaration): string {
  return `${cs.fontStyle || 'normal'} ${cs.fontWeight || '400'} ${cs.fontSize} ${cs.fontFamily}`;
}

export const heroStation: StationFactory = (el, api) => {
  let target: Path | null = null;
  let disposed = false;
  let fontPending = false;

  /** If the name's face is not loaded yet, load it and rebuild once it is. */
  const ensureFont = (name: HTMLElement, cs: CSSStyleDeclaration): void => {
    if (fontPending || typeof document === 'undefined' || !('fonts' in document)) return;
    const fonts = document.fonts;
    const font = fontShorthand(cs);
    const text = name.textContent?.trim() || undefined;
    let loaded = true;
    try {
      loaded = fonts.check(font, text);
    } catch {
      return; // unparsable shorthand: rely on the director's fonts listeners
    }
    if (loaded) return;
    fontPending = true;
    fonts.load(font, text).then(
      () => {
        fontPending = false;
        if (!disposed) api.invalidate();
      },
      () => {
        fontPending = false;
      },
    );
  };

  return {
    id: 'hero',
    physics: PHYSICS,

    build(n) {
      const name = el.querySelector<HTMLElement>(NAME_SELECTOR);
      let path: Path;
      if (name) {
        const cs = getComputedStyle(name);
        ensureFont(name, cs);
        const fontSize = parseFloat(cs.fontSize) || 16;
        path = outlineName(name, clamp(fontSize * 0.03, 3, 6));
      } else {
        path = sectionFallback(el);
      }
      target = resample(path, n, pathBuffer(target, n));
      api.engine.wake();
    },

    shape(ctx, out) {
      if (!copyPath(target, out)) writeViewportLine(ctx.vw, ctx.vh, ctx.scrollX, ctx.scrollY, out);
    },

    dispose() {
      disposed = true;
      target = null;
    },
  };
};
