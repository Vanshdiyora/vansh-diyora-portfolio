/**
 * Adaptive quality from a rolling frame-time average.
 *
 *  - level 0: full quality (DPR ≤ 2, three passes, two constraint iterations)
 *  - level 1: DPR ≤ 1.5, glow + core
 *  - level 2: DPR 1, glow + core, one constraint iteration
 *
 * Degrades when the 60-frame average exceeds 20 ms. Upgrades once the average has stayed
 * below the upgrade threshold for the hold time (≈4 s). The threshold is 13 ms on
 * high-refresh screens, and also accepts a clean 60 Hz cadence (< 17.5 ms) — otherwise a
 * 60 Hz display could never recover from a one-off hiccup (hydration, font loading).
 * A level that flaps (degrades again soon after an upgrade) doubles the hold, up to 60 s.
 */

export type QualityLevel = 0 | 1 | 2;

const WINDOW = 60;
const DEGRADE_MS = 20;
const UPGRADE_MS = 17.5;
const SAMPLE_CAP_MS = 50;
const BASE_HOLD_MS = 4000;
const MAX_HOLD_MS = 60000;
const FLAP_MS = 12000;

export class PerfMonitor {
  level: QualityLevel = 0;
  private readonly samples = new Float32Array(WINDOW);
  private head = 0;
  private count = 0;
  private sum = 0;
  private goodFor = 0;
  private hold = BASE_HOLD_MS;
  private lastUpgradeAt = -Infinity;
  private skip = 0;
  private ignoreUntil = 0;

  /** Ignore the next `frames` samples (their dt is synthetic: wake, resume). */
  skipFrames(frames: number): void {
    if (frames > this.skip) this.skip = frames;
  }

  /** Ignore every sample until `timeMs` (performance.now) — page start-up is noisy. */
  ignoreUntilTime(timeMs: number): void {
    if (timeMs > this.ignoreUntil) this.ignoreUntil = timeMs;
  }

  /** Rolling average in ms, or 0 while the window is not yet full. */
  get average(): number {
    return this.count < WINDOW ? 0 : this.sum / WINDOW;
  }

  private resetWindow(): void {
    this.head = 0;
    this.count = 0;
    this.sum = 0;
    this.goodFor = 0;
  }

  /** Record one frame interval. Returns true when the quality level changed. */
  sample(dtMs: number, nowMs: number): boolean {
    if (this.skip > 0) {
      this.skip--;
      return false;
    }
    if (nowMs < this.ignoreUntil || !(dtMs > 0)) return false;
    const v = dtMs > SAMPLE_CAP_MS ? SAMPLE_CAP_MS : dtMs;
    if (this.count === WINDOW) this.sum -= this.samples[this.head];
    else this.count++;
    this.samples[this.head] = v;
    this.sum += v;
    this.head = (this.head + 1) % WINDOW;
    if (this.count < WINDOW) return false;

    const avg = this.sum / WINDOW;
    if (avg > DEGRADE_MS) {
      this.goodFor = 0;
      if (this.level >= 2) return false;
      this.hold = nowMs - this.lastUpgradeAt < FLAP_MS ? Math.min(this.hold * 2, MAX_HOLD_MS) : BASE_HOLD_MS;
      this.level = (this.level + 1) as QualityLevel;
      this.resetWindow();
      return true;
    }
    if (avg < UPGRADE_MS && this.level > 0) {
      this.goodFor += v;
      if (this.goodFor >= this.hold) {
        this.level = (this.level - 1) as QualityLevel;
        this.lastUpgradeAt = nowMs;
        this.resetWindow();
        return true;
      }
      return false;
    }
    this.goodFor = 0;
    return false;
  }
}
