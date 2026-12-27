import { signature, slackLine } from '@/lib/thread/shapes';
import { rectOf, resample } from '@/lib/thread/geometry';
import type { Path, Rect } from '@/lib/thread/types';

/*
 * Helpers shared by the contact and footer stations. Both end on the same shape:
 * the small signature in the footer ([data-thread="signature"]). Build-time helpers
 * may allocate; the copy helper used from shape() never does.
 */

export const SIGNATURE_SELECTOR = '[data-thread="signature"]';

/** A cached buffer of exactly `n` points, reusing `prev` when it already has that size. */
export function pointBuffer(prev: Path | null, n: number): Path {
  const size = Math.max(2, n) * 2;
  return prev && prev.length === size ? prev : new Float32Array(size);
}

/**
 * Copy a cached shape into the engine's target buffer without allocating. Lengths only
 * differ if the engine's point count changed between builds; the tail then repeats the
 * last point until the next build catches up.
 */
export function copyPath(src: Path, out: Path): void {
  if (src.length === out.length) {
    out.set(src);
    return;
  }
  const m = Math.min(src.length, out.length) & ~1;
  for (let i = 0; i < m; i++) out[i] = src[i];
  const lx = m >= 2 ? src[m - 2] : 0;
  const ly = m >= 2 ? src[m - 1] : 0;
  for (let i = m; i < out.length; i += 2) {
    out[i] = lx;
    out[i + 1] = ly;
  }
}

/** Document-space rect of an element, or null when it is missing or not rendered. */
export function visibleRect(el: Element | null): Rect | null {
  if (!el) return null;
  const r = rectOf(el);
  if (!(r.w > 0 && r.h > 0)) return null;
  return r;
}

/** The footer's signature slot (prefers the one inside the footer station). */
export function findSignatureAnchor(root: ParentNode = document): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>(`footer[data-station="footer"] ${SIGNATURE_SELECTOR}`) ??
    root.querySelector<HTMLElement>(SIGNATURE_SELECTOR)
  );
}

/**
 * Resample the footer signature into `out` (length 2n). Returns false — leaving `out`
 * untouched — when the slot is missing or has no size.
 */
export function buildSignatureInto(anchor: Element | null, n: number, out: Path): boolean {
  const rect = visibleRect(anchor);
  if (!rect) return false;
  resample(signature(rect), n, out);
  return true;
}

/** Fallback: a gently sagging line across `rect` at `atY` (document space). */
export function buildSlackLineInto(rect: Rect, atY: number, n: number, out: Path): void {
  const x0 = rect.x + rect.w * 0.06;
  const x1 = rect.x + rect.w * 0.94;
  const sag = Math.min(Math.max(rect.w * 0.02, 8), 28);
  resample(slackLine(x0, atY, x1, atY, sag), n, out);
}
