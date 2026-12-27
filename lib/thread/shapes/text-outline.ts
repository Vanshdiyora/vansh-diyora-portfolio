import type { Path, Rect } from '../types';
import { clamp, closePath, concatPaths, pathLength, resample, simplify } from '../geometry';
import { line } from './basic';
import { traceContours } from './marching-squares';
import { signedArea } from './util';

export interface TextOutlineOptions {
  /** Offset of the outline outside the glyph edges, CSS px. Default 4. */
  dilate?: number;
  /** Raster resolution in device-independent px per CSS px. Default auto (≈ 0.75, lower for huge text). */
  resolution?: number;
  /** Include inner contours (counters of a, o, D…). Default false. */
  includeHoles?: boolean;
}

interface WordBox {
  text: string;
  /** Document-space rect of the word. */
  rect: Rect;
  style: CSSStyleDeclaration;
}

interface Contour {
  word: number;
  minX: number;
  /** Closed, clockwise, evenly spaced loop (last point = first point). */
  path: Path;
  /**
   * Detached marks (i/j dots, accents) and counters: spliced into the nearest main
   * contour of the same word instead of being reached by a long bridge.
   */
  satellite: boolean;
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Largest raster side (px). */
const MAX_RASTER = 1600;
/** Contours smaller than this (CSS px²) are specks and dropped. */
const SPECK_AREA = 6;
/** RDP tolerance (CSS px). */
const SIMPLIFY_EPSILON = 0.6;
/** Spacing of the final, evenly densified contour points (CSS px). */
const SPACING = 2.5;
/** Alpha iso-level separating inside from outside. */
const ALPHA_THRESHOLD = 127.5;

const STRETCH_KEYWORDS: readonly (readonly [number, CanvasFontStretch])[] = [
  [50, 'ultra-condensed'],
  [62.5, 'extra-condensed'],
  [75, 'condensed'],
  [87.5, 'semi-condensed'],
  [100, 'normal'],
  [112.5, 'semi-expanded'],
  [125, 'expanded'],
  [150, 'extra-expanded'],
  [200, 'ultra-expanded'],
];

let surface: { canvas: HTMLCanvasElement | OffscreenCanvas; ctx: Ctx2D } | null = null;
const cache = new WeakMap<Element, { key: string; rel: Path }>();

/**
 * Lazily created raster surface. A detached <canvas> is preferred on the main thread
 * because it is guaranteed to resolve the document's web fonts (next/font faces);
 * OffscreenCanvas is used where no document exists.
 */
function getSurface(): { canvas: HTMLCanvasElement | OffscreenCanvas; ctx: Ctx2D } | null {
  if (surface) return surface;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 2;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) surface = { canvas, ctx };
  } else if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(2, 2);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) surface = { canvas, ctx };
  }
  return surface;
}

function stretchKeyword(value: string): CanvasFontStretch {
  const pct = value.endsWith('%') ? parseFloat(value) : NaN;
  if (!Number.isFinite(pct)) {
    const kw = STRETCH_KEYWORDS.find(([, k]) => k === value);
    return kw ? kw[1] : 'normal';
  }
  let best = STRETCH_KEYWORDS[4];
  for (const entry of STRETCH_KEYWORDS) {
    if (Math.abs(entry[0] - pct) < Math.abs(best[0] - pct)) best = entry;
  }
  return best[1];
}

function fontString(cs: CSSStyleDeclaration, size: number, simple = false): string {
  const rawStyle = cs.fontStyle || 'normal';
  const style = rawStyle.startsWith('oblique') ? 'oblique' : rawStyle;
  let weight = cs.fontWeight || '400';
  if (simple) weight = String(clamp(Math.round((parseFloat(weight) || 400) / 100) * 100, 100, 900));
  const family = cs.fontFamily || 'serif';
  return `${simple && style === 'normal' ? '' : `${style} `}${weight} ${size}px ${family}`;
}

/** Apply the computed font of a word to the context. Returns true when letter-spacing was applied natively. */
function applyFont(ctx: Ctx2D, cs: CSSStyleDeclaration, size: number, letterSpacing: number): boolean {
  ctx.font = '10px serif';
  const sentinel = ctx.font;
  ctx.font = fontString(cs, size);
  if (ctx.font === sentinel) ctx.font = fontString(cs, size, true);
  if ('fontStretch' in ctx) ctx.fontStretch = stretchKeyword(cs.fontStretch || '100%');
  if ('fontKerning' in ctx) ctx.fontKerning = 'normal';
  if ('letterSpacing' in ctx) {
    ctx.letterSpacing = `${letterSpacing}px`;
    return true;
  }
  return false;
}

function transformText(text: string, transform: string): string {
  switch (transform) {
    case 'uppercase':
      return text.toUpperCase();
    case 'lowercase':
      return text.toLowerCase();
    case 'capitalize':
      return text.replace(/(^|\s)(\p{L})/gu, (_m, s: string, c: string) => s + c.toUpperCase());
    default:
      return text;
  }
}

function collectWords(el: HTMLElement): WordBox[] {
  const words: WordBox[] = [];
  const sx = window.scrollX;
  const sy = window.scrollY;
  const push = (raw: string, r: DOMRect, cs: CSSStyleDeclaration): void => {
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!text || r.width <= 0 || r.height <= 0) return;
    words.push({
      text: transformText(text, cs.textTransform),
      rect: { x: r.left + sx, y: r.top + sy, w: r.width, h: r.height },
      style: cs,
    });
  };

  const spans = el.querySelectorAll<HTMLElement>('[data-word]');
  if (spans.length > 0) {
    spans.forEach((span) => push(span.textContent ?? '', span.getBoundingClientRect(), getComputedStyle(span)));
    return words;
  }

  // Fallback: split the element's text nodes into whitespace-separated words.
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    const parent = text.parentElement;
    if (!parent) continue;
    const cs = getComputedStyle(parent);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text.data)) !== null) {
      range.setStart(text, m.index);
      range.setEnd(text, m.index + m[0].length);
      push(m[0], range.getBoundingClientRect(), cs);
    }
  }
  range.detach();
  return words;
}

function parseLetterSpacing(value: string): number {
  const v = parseFloat(value);
  return Number.isFinite(v) ? v : 0;
}

/** Draw text with a manual per-character advance (browsers without ctx.letterSpacing). */
function drawSpaced(ctx: Ctx2D, text: string, spacing: number, stroke: boolean): void {
  const chars = Array.from(text);
  let prefix = '';
  chars.forEach((ch, i) => {
    const x = ctx.measureText(prefix).width + spacing * i;
    if (stroke) ctx.strokeText(ch, x, 0);
    else ctx.fillText(ch, x, 0);
    prefix += ch;
  });
}

/** Laplacian smoothing of a closed loop (no repeated closing point), in place. */
function smoothLoop(p: Path): void {
  const m = p.length >> 1;
  if (m < 4) return;
  const fx = p[0];
  const fy = p[1];
  let px = p[(m - 1) * 2];
  let py = p[(m - 1) * 2 + 1];
  for (let i = 0; i < m; i++) {
    const cx = p[i * 2];
    const cy = p[i * 2 + 1];
    const nx = i === m - 1 ? fx : p[i * 2 + 2];
    const ny = i === m - 1 ? fy : p[i * 2 + 3];
    p[i * 2] = 0.25 * px + 0.5 * cx + 0.25 * nx;
    p[i * 2 + 1] = 0.25 * py + 0.5 * cy + 0.25 * ny;
    px = cx;
    py = cy;
  }
}

/**
 * Turn a raw traced loop (document space, no closing point) into a clean contour:
 * clockwise, simplified, evenly densified, lightly smoothed, starting at its
 * bottom-left-most point and closed.
 */
function finishContour(loop: Path, area: number): Path | null {
  const p = simplifyLoop(area < 0 ? reverseLoop(loop) : loop, SIMPLIFY_EPSILON);
  if (p.length < 8) return null;
  const len = pathLength(p);
  const count = Math.max(12, Math.ceil(len / SPACING));
  const even = resample(p, count + 1);
  const ring = even.slice(0, count * 2);
  smoothLoop(ring);
  // rotate to the bottom-left-most point (smallest x − y; y grows downward)
  let best = 0;
  let bestScore = Infinity;
  for (let i = 0; i < count; i++) {
    const s = ring[i * 2] - ring[i * 2 + 1];
    if (s < bestScore) {
      bestScore = s;
      best = i;
    }
  }
  const out = new Float32Array((count + 1) * 2);
  for (let k = 0; k < count; k++) {
    const i = (best + k) % count;
    out[k * 2] = ring[i * 2];
    out[k * 2 + 1] = ring[i * 2 + 1];
  }
  out[count * 2] = out[0];
  out[count * 2 + 1] = out[1];
  return out;
}

/**
 * RDP for a closed loop (no repeated closing point). Plain RDP degenerates when both
 * endpoints coincide (zero-length chord), so the loop is split at the vertex farthest
 * from its first point and each open half is simplified separately.
 * Returns the simplified loop WITH its closing point.
 */
function simplifyLoop(loop: Path, epsilon: number): Path {
  const m = loop.length >> 1;
  if (m < 4) return closePath(loop);
  const x0 = loop[0];
  const y0 = loop[1];
  let far = 1;
  let farD = -1;
  for (let i = 1; i < m; i++) {
    const d = (loop[i * 2] - x0) ** 2 + (loop[i * 2 + 1] - y0) ** 2;
    if (d > farD) {
      farD = d;
      far = i;
    }
  }
  const first = simplify(loop.subarray(0, (far + 1) * 2), epsilon);
  const second = new Float32Array((m - far + 1) * 2);
  second.set(loop.subarray(far * 2));
  second[(m - far) * 2] = x0;
  second[(m - far) * 2 + 1] = y0;
  const tail = simplify(second, epsilon);
  // drop the duplicated split vertex at the start of the second half
  return concatPaths(first, tail.subarray(2));
}

function reverseLoop(p: Path): Path {
  const m = p.length >> 1;
  const out = new Float32Array(p.length);
  for (let i = 0; i < m; i++) {
    out[i * 2] = p[(m - 1 - i) * 2];
    out[i * 2 + 1] = p[(m - 1 - i) * 2 + 1];
  }
  return out;
}

/** Rasterise one word, trace it and return its finished contours (document space). */
function traceWord(
  word: WordBox,
  index: number,
  dilate: number,
  resolution: number | undefined,
  includeHoles: boolean,
): Contour[] {
  const s = getSurface();
  if (!s) return [];
  const { ctx } = s;
  const cs = word.style;
  const rect = word.rect;
  const size = parseFloat(cs.fontSize) || 16;
  const spacing = parseLetterSpacing(cs.letterSpacing);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  let nativeSpacing = applyFont(ctx, cs, size, spacing);
  const metrics = ctx.measureText(word.text);
  const ascent = Number.isFinite(metrics.fontBoundingBoxAscent) ? metrics.fontBoundingBoxAscent : size * 0.9;
  const descent = Number.isFinite(metrics.fontBoundingBoxDescent) ? metrics.fontBoundingBoxDescent : size * 0.25;
  const advance = nativeSpacing ? metrics.width : metrics.width + spacing * Array.from(word.text).length;
  const scaleX = advance > 0 ? clamp(rect.w / advance, 0.85, 1.15) : 1;
  const baseline = rect.y + (rect.h - (ascent + descent)) / 2 + ascent;

  const pad = dilate + 3;
  const italic = cs.fontStyle !== 'normal';
  const overhang = size * (italic ? 0.22 : 0.08);
  const left = rect.x - pad - overhang;
  const right = rect.x + rect.w + pad + overhang;
  const top = Math.min(rect.y, baseline - ascent) - pad;
  const bottom = Math.max(rect.y + rect.h, baseline + descent) + pad;
  const cssW = right - left;
  const cssH = bottom - top;
  const auto = clamp(36 / size, 0.75, 2);
  const res = clamp(
    Math.min(resolution && resolution > 0 ? resolution : auto, MAX_RASTER / cssW, MAX_RASTER / cssH),
    0.02,
    4,
  );
  const w = Math.max(3, Math.ceil(cssW * res));
  const h = Math.max(3, Math.ceil(cssH * res));

  const canvas = s.canvas;
  if (canvas.width < w || canvas.height < h) {
    // resizing resets the context state
    canvas.width = Math.max(canvas.width, w);
    canvas.height = Math.max(canvas.height, h);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  nativeSpacing = applyFont(ctx, cs, size, spacing);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#000';
  ctx.strokeStyle = '#000';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = dilate * 2;
  ctx.setTransform(res * scaleX, 0, 0, res, res * (rect.x - left), res * (baseline - top));
  if (nativeSpacing) {
    ctx.fillText(word.text, 0, 0);
    if (dilate > 0) ctx.strokeText(word.text, 0, 0);
  } else {
    drawSpaced(ctx, word.text, spacing, false);
    if (dilate > 0) drawSpaced(ctx, word.text, spacing, true);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  const data = ctx.getImageData(0, 0, w, h).data;
  // alpha field with a one-sample empty border so every contour closes
  const fw = w + 2;
  const fh = h + 2;
  const field = new Uint8Array(fw * fh);
  for (let j = 0; j < h; j++) {
    const src = j * w * 4 + 3;
    const dst = (j + 1) * fw + 1;
    for (let i = 0; i < w; i++) field[dst + i] = data[src + i * 4];
  }

  const contours: Contour[] = [];
  const inv = 1 / res;
  for (const loop of traceContours(field, fw, fh, ALPHA_THRESHOLD)) {
    // field sample (i, j) is raster pixel (i − 1, j − 1), whose centre is at (i − 0.5, j − 0.5)
    for (let k = 0; k < loop.length; k += 2) {
      loop[k] = left + (loop[k] - 0.5) * inv;
      loop[k + 1] = top + (loop[k + 1] - 0.5) * inv;
    }
    const area = signedArea(loop);
    if (Math.abs(area) < SPECK_AREA) continue;
    if (area < 0 && !includeHoles) continue;
    const path = finishContour(loop, area);
    if (!path) continue;
    let minX = Infinity;
    let maxY = -Infinity;
    for (let k = 0; k < path.length; k += 2) {
      minX = Math.min(minX, path[k]);
      maxY = Math.max(maxY, path[k + 1]);
    }
    const floating = maxY < baseline - size * 0.22;
    contours.push({ word: index, minX, path, satellite: area < 0 || floating });
  }
  return contours;
}

/** Squared distance between two interleaved points. */
function dist2(a: Path, i: number, b: Path, j: number): number {
  const dx = a[i * 2] - b[j * 2];
  const dy = a[i * 2 + 1] - b[j * 2 + 1];
  return dx * dx + dy * dy;
}

/**
 * Splice `sat` (closed loop) into `host` (closed loop) at their closest pair of points:
 * host → short hop → full satellite loop → hop back → rest of host. The result is still a
 * closed loop starting where `host` started, and the only bridges are a few px long.
 */
function splice(host: Path, sat: Path): Path {
  const hm = (host.length >> 1) - 1;
  const sm = (sat.length >> 1) - 1;
  let best = Infinity;
  let hk = 0;
  let sk = 0;
  // coarse pass on every 2nd point, then refine around the winner
  for (let i = 0; i < hm; i += 2) {
    for (let j = 0; j < sm; j += 2) {
      const d = dist2(host, i, sat, j);
      if (d < best) {
        best = d;
        hk = i;
        sk = j;
      }
    }
  }
  for (let i = Math.max(0, hk - 2); i <= Math.min(hm - 1, hk + 2); i++) {
    for (let j = Math.max(0, sk - 2); j <= Math.min(sm - 1, sk + 2); j++) {
      const d = dist2(host, i, sat, j);
      if (d < best) {
        best = d;
        hk = i;
        sk = j;
      }
    }
  }
  const out = new Float32Array(host.length + (sm + 2) * 2);
  out.set(host.subarray(0, (hk + 1) * 2), 0);
  let o = (hk + 1) * 2;
  for (let k = 0; k <= sm; k++) {
    const j = (sk + k) % sm;
    out[o++] = sat[j * 2];
    out[o++] = sat[j * 2 + 1];
  }
  out.set(host.subarray(hk * 2), o);
  return out;
}

/** Nearest-point distance² between two loops (sparse sampling; used only for host choice). */
function loopGap(a: Path, b: Path): number {
  let best = Infinity;
  const sa = Math.max(1, (a.length >> 1) >> 6);
  const sb = Math.max(1, (b.length >> 1) >> 6);
  for (let i = 0; i < a.length >> 1; i += sa) {
    for (let j = 0; j < b.length >> 1; j += sb) best = Math.min(best, dist2(a, i, b, j));
  }
  return best;
}

/**
 * Fold satellites (dots, accents, counters) into the nearest main contour of their word,
 * so the thread hops a few px out to the dot and back instead of drawing long diagonal
 * bridges across the letters. Input must be sorted by word, then min-x.
 */
function mergeSatellites(contours: readonly Contour[]): Path[] {
  const out: Path[] = [];
  let start = 0;
  while (start < contours.length) {
    let end = start;
    while (end < contours.length && contours[end].word === contours[start].word) end++;
    const word = contours.slice(start, end);
    const hosts = word.filter((c) => !c.satellite).map((c) => c.path);
    for (const c of word) {
      if (!c.satellite) continue;
      if (hosts.length === 0) {
        hosts.push(c.path);
        continue;
      }
      let hi = 0;
      let gap = Infinity;
      hosts.forEach((h, i) => {
        const g = loopGap(h, c.path);
        if (g < gap) {
          gap = g;
          hi = i;
        }
      });
      hosts[hi] = splice(hosts[hi], c.path);
    }
    out.push(...hosts);
    start = end;
  }
  return out;
}

function fallbackLine(el: Element | null | undefined): Path {
  if (!el || typeof window === 'undefined') return line(0, 0, 48, 0);
  const r = el.getBoundingClientRect();
  const x = r.left + window.scrollX;
  const y = r.top + window.scrollY + r.height / 2;
  const w = r.width > 0 ? r.width : 48;
  return line(x, y, x + w, y);
}

/**
 * Outline of the text inside `el` as ONE continuous document-space polyline.
 *
 * Words are the element's `[data-word]` children (fallback: whitespace-split text nodes).
 * Each word is rasterised offscreen with its computed font (style, weight, size, family,
 * stretch, letter-spacing, text-transform), fitted horizontally to its DOM rect, dilated by
 * `dilate` px (so the outline sits just outside the glyphs, never over the text fill),
 * traced with marching squares, simplified and evenly densified (~2.5 px spacing).
 *
 * Contours are ordered word by word, then left→right; each is clockwise, closed, and
 * starts/ends at its bottom-left-most point, so the implied straight bridges between
 * consecutive contours run along the baseline. Detached marks (i/j dots, accents) and, with
 * `includeHoles`, counters are spliced into the nearest letter contour of the same word at
 * the closest point, so the thread makes a tiny hop out and back instead of a long diagonal
 * bridge across the letters. Results are cached per element (keyed by
 * text, font and layout) and translated if the element moved.
 *
 * Requires fonts to be loaded (await document.fonts.ready first). A missing or zero-size
 * element, or one without text, yields a short horizontal line at the element.
 */
export function textOutline(el: HTMLElement, opts: TextOutlineOptions = {}): Path {
  if (!el || typeof document === 'undefined') return fallbackLine(el);
  const box = el.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return fallbackLine(el);
  const ox = box.left + window.scrollX;
  const oy = box.top + window.scrollY;

  const words = collectWords(el);
  if (words.length === 0) return fallbackLine(el);

  const dilate = Math.max(0, Number.isFinite(opts.dilate) ? (opts.dilate as number) : 4);
  const fontsReady = typeof document.fonts !== 'undefined' ? document.fonts.status : 'loaded';
  const key = [
    dilate,
    opts.resolution ?? 'auto',
    opts.includeHoles ? 1 : 0,
    fontsReady,
    ...words.map((w) => {
      const cs = w.style;
      const r = w.rect;
      return [
        w.text,
        cs.fontStyle,
        cs.fontWeight,
        cs.fontSize,
        cs.fontFamily,
        cs.fontStretch,
        cs.letterSpacing,
        (r.x - ox).toFixed(1),
        (r.y - oy).toFixed(1),
        r.w.toFixed(1),
        r.h.toFixed(1),
      ].join('|');
    }),
  ].join('\n');

  const hit = cache.get(el);
  if (hit && hit.key === key) return translated(hit.rel, ox, oy);

  const contours: Contour[] = [];
  words.forEach((w, i) => {
    contours.push(...traceWord(w, i, dilate, opts.resolution, !!opts.includeHoles));
  });
  if (contours.length === 0) return fallbackLine(el);
  contours.sort((a, b) => a.word - b.word || a.minX - b.minX);
  const path = concatPaths(...mergeSatellites(contours));

  cache.set(el, { key, rel: translated(path, -ox, -oy) });
  return path;
}

function translated(p: Path, dx: number, dy: number): Path {
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 2) {
    out[i] = p[i] + dx;
    out[i + 1] = p[i + 1] + dy;
  }
  return out;
}
