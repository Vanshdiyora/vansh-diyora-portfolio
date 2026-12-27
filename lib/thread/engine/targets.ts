import { easeInOutCubic } from '../geometry';
import type { FrameContext, MorphOptions, Path, ShapeFn } from '../types';
import { reportOnce } from './report';

/**
 * Resolves the thread's spring targets each frame.
 *
 * Two layers: the SCENE (owned by the director) and an OVERRIDE (loader, modal border,
 * flying envelope) that takes precedence while set. Switching the visible layer with a
 * duration snapshots the current positions and morphs target = lerp(from, fn(ctx), ease(t)).
 * A ShapeFn that throws or writes NaN/Infinity leaves the previous targets untouched.
 */
export class TargetDriver {
  private scene: ShapeFn | null = null;
  private override: ShapeFn | null = null;
  private readonly buf: Float32Array;
  private readonly from: Float32Array;
  private morphing = false;
  private morphStart = 0;
  private morphDuration = 0;
  private morphEase: (t: number) => number = easeInOutCubic;
  /** True once any ShapeFn has produced a valid set of targets. */
  hasTargets = false;

  constructor(
    n: number,
    private readonly reducedMotion: boolean,
  ) {
    this.buf = new Float32Array(n * 2);
    this.from = new Float32Array(n * 2);
  }

  /** The layer currently driving the targets. */
  get active(): ShapeFn | null {
    return this.override ?? this.scene;
  }

  /**
   * Replace the scene. While an override is active the scene is hidden behind it, so no
   * morph starts; releasing the override later morphs into it. Passing the same function
   * again without a duration is a no-op (an in-flight morph keeps running).
   */
  setScene(fn: ShapeFn, opts: MorphOptions | undefined, now: number, current: Path | null): void {
    const same = fn === this.scene;
    this.scene = fn;
    if (this.override) return;
    this.transition(same, opts, now, current);
  }

  /** Set (fn) or release (null) the override layer. */
  setOverride(fn: ShapeFn | null, opts: MorphOptions | undefined, now: number, current: Path | null): void {
    const same = fn === this.override;
    this.override = fn;
    this.transition(same, opts, now, current);
  }

  private transition(same: boolean, opts: MorphOptions | undefined, now: number, current: Path | null): void {
    const raw = opts?.duration;
    const duration = this.reducedMotion || raw === undefined || !(raw > 0) || !Number.isFinite(raw) ? 0 : raw;
    if (duration > 0) {
      if (!current || !this.hasTargets) {
        this.morphing = false;
        return;
      }
      this.from.set(current);
      this.morphing = true;
      this.morphStart = now;
      this.morphDuration = duration;
      this.morphEase = opts?.ease ?? easeInOutCubic;
      return;
    }
    // No duration: switch immediately — unless nothing actually changed.
    if (!same) this.morphing = false;
  }

  /** Is a morph still in progress at engine time `now` (seconds)? */
  isMorphing(now: number): boolean {
    return this.morphing && now - this.morphStart < this.morphDuration;
  }

  /**
   * Evaluate the active layer into `out` (length 2n). Returns true when `out` was
   * updated, false when there is no layer or the ShapeFn produced unusable output.
   */
  evaluate(ctx: FrameContext, out: Path): boolean {
    const fn = this.override ?? this.scene;
    if (!fn) return false;
    const buf = this.buf;
    try {
      fn(ctx, buf);
    } catch (error) {
      reportOnce(fn, error);
      return false;
    }
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i];
      if (!(v - v === 0)) return false;
    }

    if (this.morphing) {
      const t = (ctx.time - this.morphStart) / this.morphDuration;
      if (t >= 1 || !(t === t)) {
        this.morphing = false;
        out.set(buf);
      } else {
        let e: number;
        try {
          e = this.morphEase(t < 0 ? 0 : t);
        } catch (error) {
          reportOnce(this.morphEase, error);
          e = t;
        }
        if (!(e - e === 0)) e = t < 0 ? 0 : t;
        const from = this.from;
        for (let i = 0; i < out.length; i++) out[i] = from[i] + (buf[i] - from[i]) * e;
      }
    } else {
      out.set(buf);
    }
    this.hasTargets = true;
    return true;
  }
}
