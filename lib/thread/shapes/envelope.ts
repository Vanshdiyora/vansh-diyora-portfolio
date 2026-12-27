import type { Path, Rect, Vec } from '../types';
import { clamp, lerp } from '../geometry';
import { finite, roundedPolyline } from './util';

/**
 * Envelope drawn as ONE continuous stroke:
 * TL → BL → BR → TR → TL (along the top edge) → flap tip → TR.
 * The flap tip sits at (centre x, top + lerp(0.52·h, −0.36·h, flap)):
 * flap 1 = open (triangle standing above the top edge), 0 = closed (V folded inside).
 * Corners are softened by a small fillet. Starts at the top-left corner, ends at the
 * top-right corner.
 */
export function envelope(rect: Rect, flap: number): Path {
  const x = finite(rect.x);
  const y = finite(rect.y);
  const w = Math.max(0, finite(rect.w));
  const h = Math.max(0, finite(rect.h));
  const f = clamp(finite(flap), 0, 1);
  const tip: Vec = { x: x + w / 2, y: y + lerp(0.52 * h, -0.36 * h, f) };
  const tl: Vec = { x, y };
  const tr: Vec = { x: x + w, y };
  const bl: Vec = { x, y: y + h };
  const br: Vec = { x: x + w, y: y + h };
  const soft = clamp(Math.min(w, h) * 0.035, 0, 10);
  return roundedPolyline([tl, bl, br, tr, tl, tip, tr], soft);
}
