/**
 * Render-time "plucked string" overlay: a decaying standing wave displacing each point
 * along its normal. Fundamental A·e^(−4t/d)·sin(π·s)·sin(2π·f·t) plus a faint second
 * harmonic, s = i/(n−1). It never feeds back into the physics.
 */

const FUNDAMENTAL_HZ = 11;
const HARMONIC_GAIN = 0.22;
const HARMONIC_PHASE = 0.6;
/** Last fraction of the duration over which the wave fades fully to zero. */
const TAIL = 0.15;

export class Vibration {
  private amplitude = 0;
  private duration = 0;
  private start = 0;
  private running = false;
  private readonly mode1: Float32Array;
  private readonly mode2: Float32Array;

  constructor(private readonly n: number) {
    this.mode1 = new Float32Array(n);
    this.mode2 = new Float32Array(n);
    const span = Math.max(1, n - 1);
    for (let i = 0; i < n; i++) {
      const s = i / span;
      this.mode1[i] = Math.sin(Math.PI * s);
      this.mode2[i] = Math.sin(2 * Math.PI * s);
    }
  }

  /** Start (or re-excite) the vibration at engine time `now` (seconds). */
  trigger(amplitude: number, duration: number, now: number): void {
    if (!(amplitude > 0) || !(duration > 0) || !Number.isFinite(amplitude) || !Number.isFinite(duration)) return;
    const remaining = this.running ? this.amplitude * this.envelope(now - this.start) : 0;
    this.amplitude = Math.max(amplitude, remaining);
    this.duration = duration;
    this.start = now;
    this.running = true;
  }

  stop(): void {
    this.running = false;
  }

  isActive(now: number): boolean {
    if (this.running && now - this.start >= this.duration) this.running = false;
    return this.running;
  }

  private envelope(t: number): number {
    const d = this.duration;
    if (t >= d) return 0;
    const u = t / d;
    const tail = u > 1 - TAIL ? (1 - u) / TAIL : 1;
    return Math.exp((-4 * t) / d) * tail * tail * (3 - 2 * tail);
  }

  /**
   * Displace `out` (render positions, 2n) along normals computed from `ref` (current
   * physics positions). Segment `breakIndex` → +1 is treated as two free ends.
   */
  apply(out: Float32Array, ref: Float32Array, now: number, breakIndex: number): void {
    if (!this.isActive(now)) return;
    const t = now - this.start;
    // Frame time can trail a trigger stamped mid-frame by a fraction of a frame.
    if (t <= 0) return;
    const env = this.envelope(t);
    if (env <= 0) return;
    const d = this.duration;
    const w = 2 * Math.PI * FUNDAMENTAL_HZ * t;
    const a1 = this.amplitude * env * Math.sin(w);
    const a2 = this.amplitude * HARMONIC_GAIN * env * Math.exp((-2 * t) / d) * Math.sin(2 * w + HARMONIC_PHASE);
    const n = this.n;
    const last = n - 1;
    const { mode1, mode2 } = this;
    for (let i = 0; i < n; i++) {
      const off = a1 * mode1[i] + a2 * mode2[i];
      if (off === 0) continue;
      let ia = i > 0 && i - 1 !== breakIndex ? i - 1 : i;
      let ib = i < last && i !== breakIndex ? i + 1 : i;
      if (ia === ib) {
        // Isolated point (both neighbours cut): nothing to orient against.
        if (i > 0) ia = i - 1;
        else if (i < last) ib = i + 1;
        else continue;
      }
      const tx = ref[ib * 2] - ref[ia * 2];
      const ty = ref[ib * 2 + 1] - ref[ia * 2 + 1];
      const len = Math.sqrt(tx * tx + ty * ty);
      if (len < 1e-6) continue;
      out[i * 2] += (-ty / len) * off;
      out[i * 2 + 1] += (tx / len) * off;
    }
  }
}
