import type { Path } from '@/lib/thread/types';

/*
 * Small allocation-free helpers shared by the hero and about stations.
 */

/** A cached buffer of exactly `n` points, reusing `prev` when it already has that size. */
export function pathBuffer(prev: Path | null, n: number): Path {
  const size = Math.max(2, n) * 2;
  return prev && prev.length === size ? prev : new Float32Array(size);
}

/**
 * Copy a cached shape into the engine's target buffer. Lengths only differ if the
 * engine's point count changed between builds; then the tail repeats the last point
 * until the next build catches up. Never allocates.
 */
export function copyPath(src: Path | null, out: Path): boolean {
  if (!src || src.length < 2) return false;
  if (src.length === out.length) {
    out.set(src);
    return true;
  }
  const m = Math.min(src.length, out.length);
  for (let i = 0; i < m; i++) out[i] = src[i];
  const lx = src[m - 2];
  const ly = src[m - 1];
  for (let i = m; i < out.length; i += 2) {
    out[i] = lx;
    out[i + 1] = ly;
  }
  return true;
}

/** Holding pattern before the first build: a flat line across the middle of the viewport. */
export function writeViewportLine(vw: number, vh: number, sx: number, sy: number, out: Path): void {
  const n = out.length >> 1;
  const last = n > 1 ? n - 1 : 1;
  const x0 = sx + vw * 0.06;
  const x1 = sx + vw * 0.94;
  const y = sy + vh * 0.5;
  for (let i = 0; i < n; i++) {
    out[i * 2] = x0 + ((x1 - x0) * i) / last;
    out[i * 2 + 1] = y;
  }
}
