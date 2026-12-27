import type { ThreadColors } from '../types';
import type { QualityLevel } from './perf';

/**
 * Canvas 2D renderer for the thread.
 *
 * The path is built once per frame (quadratic segments through midpoints, in document
 * space under a −scroll transform) and stroked in up to three passes: wide glow, mid glow
 * and core. Ends fade with a radial `destination-out` eraser; the loader "needle" is a
 * radial gradient dot. Gradients are created once per colour change and positioned with
 * setTransform, so the frame path allocates nothing on the JS side.
 */

interface StrokePass {
  readonly width: number;
  readonly alpha: number;
  readonly glow: boolean;
}

const PASSES_FULL: readonly StrokePass[] = [
  { width: 9, alpha: 0.1, glow: true },
  { width: 4, alpha: 0.22, glow: true },
  { width: 1.7, alpha: 1, glow: false },
];

const PASSES_LITE: readonly StrokePass[] = [
  { width: 5.5, alpha: 0.18, glow: true },
  { width: 1.7, alpha: 1, glow: false },
];

/** Device-pixel-ratio cap per quality level. */
const DPR_CAP: readonly number[] = [2, 1.5, 1];
/** Keep the backing store under the iOS canvas area limit. */
const MAX_BACKING_PIXELS = 16_000_000;

const HEAD_RADIUS = 11;
const TAPER_FRACTION = 0.06;
const TAPER_MIN = 6;
const TAPER_MAX = 24;
const BREAK_TAPER = 0.6;
const ERASE_STRENGTH = 0.72;
/** Ends closer than this are treated as a closed loop (no taper at the seam). */
const CLOSED_EPS = 3;
const CULL_MARGIN = 32;

interface Rgb {
  r: number;
  g: number;
  b: number;
}

const rgba = (c: Rgb, a: number): string => `rgba(${c.r}, ${c.g}, ${c.b}, ${a})`;
const mixWhite = (c: Rgb, t: number): Rgb => ({
  r: Math.round(c.r + (255 - c.r) * t),
  g: Math.round(c.g + (255 - c.g) * t),
  b: Math.round(c.b + (255 - c.b) * t),
});

export class ThreadRenderer {
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly cum: Float32Array;
  private probe: CanvasRenderingContext2D | null = null;
  private colors: ThreadColors;
  private headGradient: CanvasGradient | null = null;
  private eraseGradient: CanvasGradient | null = null;
  private quality: QualityLevel = 0;
  private pxW = 0;
  private pxH = 0;
  private sx = 1;
  private sy = 1;
  private drawn = false;

  /** Canvas size in CSS px (the layout viewport for a fixed, inset-0 canvas). */
  cssW = 0;
  cssH = 0;

  /** Fractional index range drawn in the last frame. */
  visStart = 0;
  visEnd: number;

  /** Document-space bounding box of the last rendered positions. */
  hasBounds = false;
  minX = 0;
  minY = 0;
  maxX = 0;
  maxY = 0;

  // Streaming path-builder state (no allocation).
  private pendX = 0;
  private pendY = 0;
  private hasPend = false;
  private ptX = 0;
  private ptY = 0;
  private startX = 0;
  private startY = 0;
  private endX = 0;
  private endY = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly n: number,
    colors: ThreadColors,
  ) {
    this.ctx = canvas.getContext('2d');
    this.cum = new Float32Array(n);
    this.visEnd = n - 1;
    this.colors = colors;
    this.buildGradients();
  }

  /** False when the browser could not provide a 2D context. */
  get available(): boolean {
    return this.ctx !== null;
  }

  setQuality(level: QualityLevel): void {
    this.quality = level;
  }

  /** Read the canvas' CSS size + DPR and resize the backing store if needed. */
  measure(): void {
    const w = this.canvas.clientWidth || window.innerWidth || 0;
    const h = this.canvas.clientHeight || window.innerHeight || 0;
    this.cssW = w;
    this.cssH = h;
    if (w <= 0 || h <= 0) {
      this.pxW = 0;
      this.pxH = 0;
      return;
    }
    let dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP[this.quality]);
    if (w * h * dpr * dpr > MAX_BACKING_PIXELS) dpr = Math.sqrt(MAX_BACKING_PIXELS / (w * h));
    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));
    if (this.canvas.width !== pw) this.canvas.width = pw;
    if (this.canvas.height !== ph) this.canvas.height = ph;
    this.pxW = pw;
    this.pxH = ph;
    this.sx = pw / w;
    this.sy = ph / h;
    this.drawn = true; // a resize clears the canvas; make sure the next clear is not skipped
  }

  setColors(colors: ThreadColors): void {
    this.colors = colors;
    this.buildGradients();
  }

  /** Resolve any CSS colour to sRGB bytes via a 1×1 probe canvas. */
  private toRgb(color: string, fallback: Rgb): Rgb {
    if (!this.probe) {
      const c = document.createElement('canvas');
      c.width = 1;
      c.height = 1;
      this.probe = c.getContext('2d', { willReadFrequently: true });
    }
    const p = this.probe;
    if (!p) return fallback;
    p.clearRect(0, 0, 1, 1);
    p.fillStyle = '#000';
    p.fillStyle = color;
    p.fillRect(0, 0, 1, 1);
    const d = p.getImageData(0, 0, 1, 1).data;
    if (d[3] === 0) return fallback;
    return { r: d[0], g: d[1], b: d[2] };
  }

  private buildGradients(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const core = this.toRgb(this.colors.core, { r: 255, g: 107, b: 61 });
    const glow = this.toRgb(this.colors.glow, core);
    const strength = Math.max(0.4, Math.min(1, this.colors.glowStrength || 0));

    const head = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    head.addColorStop(0, rgba(mixWhite(core, this.colors.additive ? 0.65 : 0.2), 1));
    head.addColorStop(0.22, rgba(core, 0.95));
    head.addColorStop(0.5, rgba(glow, 0.38 * strength));
    head.addColorStop(1, rgba(glow, 0));
    this.headGradient = head;

    const erase = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    erase.addColorStop(0, `rgba(0, 0, 0, ${ERASE_STRENGTH})`);
    erase.addColorStop(0.45, `rgba(0, 0, 0, ${ERASE_STRENGTH * 0.4})`);
    erase.addColorStop(1, 'rgba(0, 0, 0, 0)');
    this.eraseGradient = erase;
  }

  /** Clear the whole backing store. */
  clear(): void {
    const ctx = this.ctx;
    if (!ctx || !this.drawn) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.drawn = false;
  }

  /** Arc length → fractional point index (binary search over the cumulative lengths). */
  private indexAt(len: number): number {
    const cum = this.cum;
    const last = this.n - 1;
    if (len <= 0) return 0;
    if (len >= cum[last]) return last;
    let lo = 0;
    let hi = last - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid] <= len) lo = mid;
      else hi = mid - 1;
    }
    const seg = cum[lo + 1] - cum[lo];
    return seg > 1e-6 ? lo + (len - cum[lo]) / seg : lo + 1;
  }

  private pointAt(P: Float32Array, s: number): void {
    const last = this.n - 1;
    let i = Math.floor(s);
    if (i >= last) {
      this.ptX = P[last * 2];
      this.ptY = P[last * 2 + 1];
      return;
    }
    if (i < 0) i = 0;
    const t = s - i;
    const a = i * 2;
    this.ptX = P[a] + (P[a + 2] - P[a]) * t;
    this.ptY = P[a + 1] + (P[a + 3] - P[a + 1]) * t;
  }

  private addPoint(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    if (this.hasPend) {
      ctx.quadraticCurveTo(this.pendX, this.pendY, (this.pendX + x) * 0.5, (this.pendY + y) * 0.5);
    }
    this.pendX = x;
    this.pendY = y;
    this.hasPend = true;
  }

  /** Append a smooth sub-path through the points between fractional indices sA..sB. */
  private trace(ctx: CanvasRenderingContext2D, P: Float32Array, sA: number, sB: number, first: boolean): void {
    this.pointAt(P, sA);
    ctx.moveTo(this.ptX, this.ptY);
    if (first) {
      this.startX = this.ptX;
      this.startY = this.ptY;
    }
    this.hasPend = false;
    const k1 = Math.ceil(sB) - 1;
    for (let k = Math.floor(sA) + 1; k <= k1; k++) this.addPoint(ctx, P[k * 2], P[k * 2 + 1]);
    this.pointAt(P, sB);
    this.addPoint(ctx, this.ptX, this.ptY);
    ctx.lineTo(this.pendX, this.pendY);
    this.endX = this.ptX;
    this.endY = this.ptY;
  }

  private stamp(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    scrollX: number,
    scrollY: number,
  ): void {
    ctx.setTransform(this.sx * radius, 0, 0, this.sy * radius, (x - scrollX) * this.sx, (y - scrollY) * this.sy);
    ctx.fillRect(-1, -1, 2, 2);
  }

  /**
   * Draw positions `P` (document space, 2n).
   * @param drawStart, drawEnd visible arc-length fractions (0..1)
   * @param head draw the bright needle dot at the drawing end
   * @param breakIndex segment breakIndex → +1 is not drawn (−1 = none)
   */
  render(
    P: Float32Array,
    scrollX: number,
    scrollY: number,
    drawStart: number,
    drawEnd: number,
    head: boolean,
    breakIndex: number,
  ): void {
    const n = this.n;
    const cum = this.cum;

    // Bounds + cumulative arc length (the break segment contributes nothing).
    let minX = P[0];
    let maxX = P[0];
    let minY = P[1];
    let maxY = P[1];
    cum[0] = 0;
    for (let i = 1; i < n; i++) {
      const x = P[i * 2];
      const y = P[i * 2 + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (i - 1 === breakIndex) {
        cum[i] = cum[i - 1];
      } else {
        const dx = x - P[i * 2 - 2];
        const dy = y - P[i * 2 - 1];
        cum[i] = cum[i - 1] + Math.sqrt(dx * dx + dy * dy);
      }
    }
    this.minX = minX;
    this.maxX = maxX;
    this.minY = minY;
    this.maxY = maxY;
    this.hasBounds = true;

    const total = cum[n - 1];
    const sA = drawStart <= 0 ? 0 : this.indexAt(drawStart * total);
    const sB = drawEnd >= 1 ? n - 1 : this.indexAt(drawEnd * total);
    this.visStart = sA;
    this.visEnd = sB;

    this.clear();
    const ctx = this.ctx;
    if (!ctx || this.pxW === 0 || this.pxH === 0 || !(total > 0.5) || sB - sA < 1e-4) return;
    if (
      maxX < scrollX - CULL_MARGIN ||
      minX > scrollX + this.cssW + CULL_MARGIN ||
      maxY < scrollY - CULL_MARGIN ||
      minY > scrollY + this.cssH + CULL_MARGIN
    ) {
      return;
    }

    const b = breakIndex;
    const splits = b >= 0 && sA < b + 1 && sB > b;
    const hasFirstPart = splits && sA < b;
    const hasSecondPart = splits && sB > b + 1;
    // The whole visible range lies inside the cut segment: nothing to draw.
    if (splits && !hasFirstPart && !hasSecondPart) return;

    const sx = this.sx;
    const sy = this.sy;
    ctx.setTransform(sx, 0, 0, sy, -scrollX * sx, -scrollY * sy);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();

    let firstEndX = 0;
    let firstEndY = 0;
    if (splits) {
      if (hasFirstPart) {
        this.trace(ctx, P, sA, b, true);
        firstEndX = this.endX;
        firstEndY = this.endY;
      }
      if (hasSecondPart) this.trace(ctx, P, b + 1, sB, !hasFirstPart);
    } else {
      this.trace(ctx, P, sA, sB, true);
    }

    const colors = this.colors;
    const passes = this.quality === 0 ? PASSES_FULL : PASSES_LITE;
    const glowStrength = colors.glowStrength > 0 ? Math.min(1, colors.glowStrength) : 0;
    for (let p = 0; p < passes.length; p++) {
      const pass = passes[p];
      if (pass.glow) {
        if (glowStrength <= 0) continue;
        ctx.globalCompositeOperation = colors.additive ? 'lighter' : 'source-over';
        ctx.globalAlpha = pass.alpha * glowStrength;
        ctx.strokeStyle = colors.glow;
      } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = pass.alpha;
        ctx.strokeStyle = colors.core;
      }
      ctx.lineWidth = pass.width;
      ctx.stroke();
    }
    this.drawn = true;

    // Soft taper at the free ends (not at the seam of a closed loop, not under the needle).
    const erase = this.eraseGradient;
    if (erase) {
      const visibleLen = cum[Math.min(n - 1, Math.ceil(sB))] - cum[Math.floor(sA)];
      const r = Math.min(TAPER_MAX, Math.max(TAPER_MIN, visibleLen * TAPER_FRACTION));
      const closed =
        sA === 0 &&
        sB === n - 1 &&
        Math.abs(P[0] - P[(n - 1) * 2]) < CLOSED_EPS &&
        Math.abs(P[1] - P[(n - 1) * 2 + 1]) < CLOSED_EPS;
      const rb = r * BREAK_TAPER;
      ctx.globalCompositeOperation = 'destination-out';
      ctx.globalAlpha = 1;
      ctx.fillStyle = erase;
      if (!closed) {
        // A visible end that sits on the cut gets the smaller "frayed" taper.
        this.stamp(ctx, this.startX, this.startY, splits && !hasFirstPart ? rb : r, scrollX, scrollY);
        if (!head) this.stamp(ctx, this.endX, this.endY, splits && !hasSecondPart ? rb : r, scrollX, scrollY);
      }
      if (hasFirstPart && hasSecondPart) {
        this.stamp(ctx, firstEndX, firstEndY, rb, scrollX, scrollY);
        this.stamp(ctx, P[(b + 1) * 2], P[(b + 1) * 2 + 1], rb, scrollX, scrollY);
      }
    }

    if (head && this.headGradient) {
      ctx.globalCompositeOperation = colors.additive ? 'lighter' : 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = this.headGradient;
      this.stamp(ctx, this.endX, this.endY, HEAD_RADIUS, scrollX, scrollY);
    }

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  dispose(): void {
    this.drawn = true;
    this.clear();
    this.probe = null;
  }
}
