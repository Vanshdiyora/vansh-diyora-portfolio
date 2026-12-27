import { concatPaths, rectOf, resample } from '@/lib/thread/geometry';
import { line, rectBorder } from '@/lib/thread/shapes';
import type { Path, Rect, Station, StationFactory } from '@/lib/thread/types';

/**
 * CASE STUDY (/projects/[slug]) — the thread frames the case-study header
 * (`rectBorder(rect of [data-thread="case-frame"], 0, 12)`) and then descends the
 * left gutter to the end of the article, as one continuous path:
 *
 *   bottom-left corner → up the left edge → across the top → down the right edge →
 *   back along the bottom → bottom-left corner → straight down the gutter.
 *
 * rectBorder starts and ends at the top-centre; the loop is rotated to start at its
 * bottom-left corner so the descent leaves from there without retracing an edge.
 * The gutter x is the frame's left border (frame left − 12px), which sits inside the
 * article's horizontal padding, clear of every text block below the header.
 *
 * The path is resampled with its corners pinned (each straight piece gets points in
 * proportion to its length), so the square corners stay crisp even when the long
 * descent spreads the engine's points thin. Static shape: shape() is a buffer copy.
 */

/** Outset of the frame around the header block (px) — also the gutter offset. */
const FRAME_OFFSET = 12;
/** Vertices turning more than this are pinned during resampling. */
const CORNER_COS = Math.cos((20 * Math.PI) / 180);
/** Minimum descent below the frame (px), so the tail never collapses to a point. */
const MIN_TAIL = 24;

/** Drop consecutive (near-)duplicate points. */
function dedupe(src: Path): Path {
  const m = src.length >> 1;
  const tmp = new Float32Array(src.length);
  let k = 0;
  for (let i = 0; i < m; i++) {
    const x = src[i * 2];
    const y = src[i * 2 + 1];
    if (k > 0 && Math.abs(tmp[k * 2 - 2] - x) < 1e-3 && Math.abs(tmp[k * 2 - 1] - y) < 1e-3) continue;
    tmp[k * 2] = x;
    tmp[k * 2 + 1] = y;
    k++;
  }
  return tmp.slice(0, k * 2);
}

/**
 * Arc-length resampling to exactly n points that keeps every sharp vertex
 * (turn > 20°) as an output point. Falls back to plain resampling if n is too small.
 */
function resamplePinned(src: Path, n: number, out: Path): void {
  const p = dedupe(src);
  const m = p.length >> 1;
  if (m < 3 || n < 3) {
    resample(p, n, out);
    return;
  }

  const pins: number[] = [0];
  for (let i = 1; i < m - 1; i++) {
    const ax = p[i * 2] - p[i * 2 - 2];
    const ay = p[i * 2 + 1] - p[i * 2 - 1];
    const bx = p[i * 2 + 2] - p[i * 2];
    const by = p[i * 2 + 3] - p[i * 2 + 1];
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    if (la > 1e-6 && lb > 1e-6 && (ax * bx + ay * by) / (la * lb) < CORNER_COS) pins.push(i);
  }
  pins.push(m - 1);

  const pieces = pins.length - 1;
  const intervals = n - 1;
  if (pieces > intervals) {
    resample(p, n, out);
    return;
  }

  const lengths = new Float64Array(pieces);
  let total = 0;
  for (let k = 0; k < pieces; k++) {
    let len = 0;
    for (let i = pins[k]; i < pins[k + 1]; i++) {
      len += Math.hypot(p[i * 2 + 2] - p[i * 2], p[i * 2 + 3] - p[i * 2 + 1]);
    }
    lengths[k] = len;
    total += len;
  }
  if (total <= 1e-6) {
    resample(p, n, out);
    return;
  }

  // Intervals per piece: proportional to length, at least 1, summing to n − 1
  // (largest-remainder rounding).
  const segs = new Int32Array(pieces);
  const ideal = new Float64Array(pieces);
  let used = 0;
  for (let k = 0; k < pieces; k++) {
    ideal[k] = (intervals * lengths[k]) / total;
    segs[k] = Math.max(1, Math.floor(ideal[k]));
    used += segs[k];
  }
  while (used < intervals) {
    let best = 0;
    let bestScore = -Infinity;
    for (let k = 0; k < pieces; k++) {
      const score = ideal[k] - segs[k];
      if (score > bestScore) {
        bestScore = score;
        best = k;
      }
    }
    segs[best]++;
    used++;
  }
  while (used > intervals) {
    let best = -1;
    let bestScore = Infinity;
    for (let k = 0; k < pieces; k++) {
      if (segs[k] <= 1) continue;
      const score = ideal[k] - segs[k];
      if (score < bestScore) {
        bestScore = score;
        best = k;
      }
    }
    if (best < 0) break;
    segs[best]--;
    used--;
  }

  let o = 0;
  for (let k = 0; k < pieces; k++) {
    const piece = p.subarray(pins[k] * 2, (pins[k + 1] + 1) * 2);
    // Adjacent pieces share their pinned endpoint (written twice, same value).
    resample(piece, segs[k] + 1, out.subarray(o * 2, (o + segs[k] + 1) * 2));
    o += segs[k];
  }
}

/**
 * Rotate a closed loop (first point ≈ last point) so it starts and ends at its
 * bottom-left-most point (max y − x — the bottom-left corner of a rectangle).
 */
function rotateToBottomLeft(loop: Path): Path {
  const m = loop.length >> 1;
  if (m < 3) return loop;
  const closed = Math.hypot(loop[0] - loop[(m - 1) * 2], loop[1] - loop[(m - 1) * 2 + 1]) < 0.5;
  const unique = closed ? m - 1 : m;
  let k = 0;
  let best = -Infinity;
  for (let i = 0; i < unique; i++) {
    const score = loop[i * 2 + 1] - loop[i * 2];
    if (score > best + 1e-4) {
      best = score;
      k = i;
    }
  }
  const out = new Float32Array((unique + 1) * 2);
  for (let j = 0; j <= unique; j++) {
    const src = (k + j) % unique;
    out[j * 2] = loop[src * 2];
    out[j * 2 + 1] = loop[src * 2 + 1];
  }
  return out;
}

/** Document-space y where the article's content ends (bottom minus padding-bottom). */
function contentBottom(el: HTMLElement, rect: Rect): number {
  const pad = parseFloat(getComputedStyle(el).paddingBottom);
  return rect.y + rect.h - (Number.isFinite(pad) ? pad : 0);
}

function caseStudyPath(frame: Rect | null, article: Rect, endY: number): Path {
  if (!frame || frame.w < 8 || frame.h < 8) {
    // No usable frame: just the gutter line down the article.
    const x = article.x + FRAME_OFFSET;
    return line(x, article.y, x, Math.max(article.y + MIN_TAIL, endY));
  }
  const loop = rotateToBottomLeft(rectBorder(frame, 0, FRAME_OFFSET));
  const gx = frame.x - FRAME_OFFSET;
  const cornerY = frame.y + frame.h + FRAME_OFFSET;
  const tail = line(gx, cornerY, gx, Math.max(cornerY + MIN_TAIL, endY));
  return concatPaths(loop, tail);
}

export const caseStudyStation: StationFactory = (el) => {
  let buf: Path = new Float32Array(0);

  const station: Station = {
    id: 'case-study',
    build(n: number) {
      const frameEl = el.querySelector<HTMLElement>('[data-thread="case-frame"]');
      const article = rectOf(el);
      const frame = frameEl ? rectOf(frameEl) : null;
      const path = caseStudyPath(frame, article, contentBottom(el, article));
      if (buf.length !== n * 2) buf = new Float32Array(n * 2);
      resamplePinned(path, n, buf);
    },
    shape(_ctx, out) {
      if (out.length === buf.length) out.set(buf);
      else out.set(buf.subarray(0, Math.min(out.length, buf.length)));
    },
  };
  return station;
};
