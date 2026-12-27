import type { PhysicsParams } from '../types';

/**
 * Verlet / position-based simulation of the thread.
 *
 * Every point is pulled toward its own target by a damped spring and coupled to its
 * neighbours by soft distance constraints whose rest length is the CURRENT target
 * segment length (so, at rest, the constraints agree with the shape). The pointer
 * acts as a round obstacle (repel), can hold one point (grab), and touches inject
 * velocity (pluck). Everything runs in document space on preallocated typed arrays —
 * nothing in here allocates once constructed.
 */

/** Fixed physics substep, seconds. */
export const SUBSTEP = 1 / 120;
/** Longest frame the simulation integrates (tab resume, long tasks). */
export const MAX_FRAME_DT = 1 / 30;
/** Upper bound for substeps per animation frame (MAX_FRAME_DT / SUBSTEP). */
export const MAX_SUBSTEPS = 4;

export const DEFAULT_PHYSICS: Readonly<PhysicsParams> = Object.freeze({
  stiffness: 0.12,
  damping: 0.86,
  tension: 0.5,
});

/** Hard velocity cap, px per substep (≈ 7200 px/s) — keeps the solver stable. */
const MAX_STEP_SPEED = 60;
/** Compressed segments resist less than stretched ones: a thread slackens, it doesn't push. */
const COMPRESSION_RESPONSE = 0.5;

/**
 * Transverse "string tension": each point's deviation from its target is pulled toward the
 * mean deviation of its neighbours (a discrete wave equation on the displacement). It keeps
 * the rest shape exact while letting deformations spread smoothly and travel as waves.
 * Per-substep value at the default tension (0.5); scales linearly with `tension` and is
 * clamped so that 2·coupling + spring stays inside the verlet stability bound (< 2(1 + damping)).
 */
const LATERAL_COUPLING = 0.9;
const STABILITY_BOUND = 3.4;

/** Minimum points either side of a grabbed point whose spring is softened so the thread can stretch… */
export const GRAB_SOFT_SPAN = 8;
/** …widened to cover at least this much arc length (px) on densely sampled threads. */
const GRAB_SOFT_LENGTH = 260;
const GRAB_MIN_STIFFNESS = 0.02;
/** Stretch (px from the grabbed point's target) beyond which the pull saturates. */
export const GRAB_MAX_STRETCH = 220;

/** Repel push at zero distance, as a multiple of (spring step × radius). Sets the bend depth. */
const REPEL_GAIN = 0.62;
/** Cap on the repel push per substep, px — the thread is shoved, never teleported. */
const REPEL_MAX_PUSH = 3.5;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export class ThreadPhysics {
  readonly n: number;
  /** Current positions (document space, 2n). */
  readonly pos: Float32Array;
  /** Positions one substep ago (verlet velocity = pos − prev). */
  readonly prev: Float32Array;
  /** Spring targets (document space, 2n). */
  readonly target: Float32Array;
  /** Rest length of segment i → i+1 (n − 1). */
  readonly rest: Float32Array;
  /** Targets as of the previous updateRestLengths() call (detects moving shapes). */
  private readonly lastTarget: Float32Array;
  private hasLastTarget = false;
  /** Per-point spring multiplier (grab softening). */
  private readonly stiffMul: Float32Array;

  private readonly params: PhysicsParams = { ...DEFAULT_PHYSICS };
  private kSub = 0;
  private dampSub = 0;
  private tensionSub = 0;
  private coupleSub = 0;

  /** Constraint iterations per substep (quality dependent). */
  iterations = 2;
  /** Segment breakIndex → breakIndex+1 is not constrained (snapped thread). −1 = none. */
  breakIndex = -1;

  /** Index range (inclusive) that interaction may affect — the visible part of the thread. */
  activeStart = 0;
  activeEnd: number;

  /** Repel field (document space). */
  repelOn = false;
  repelX = 0;
  repelY = 0;
  repelRadius = 90;
  /** True when the repel field moved at least one point since the last beginFrame(). */
  repelEngaged = false;

  /** Grabbed point index, −1 when free. grabX/Y = pointer in document space. */
  grabIndex = -1;
  grabX = 0;
  grabY = 0;
  /** Distance between the pointer and the grabbed point's target, px (updated each substep). */
  grabStretch = 0;

  /** Largest per-substep displacement measured by measure(), px. */
  maxSpeed = 0;
  /** Largest |pos − target| measured by measure(), px. */
  maxDev = 0;
  /** Largest target displacement since the previous updateRestLengths() call, px. */
  targetMotion = 0;

  constructor(n: number) {
    this.n = n;
    this.pos = new Float32Array(n * 2);
    this.prev = new Float32Array(n * 2);
    this.target = new Float32Array(n * 2);
    this.rest = new Float32Array(Math.max(0, n - 1));
    this.lastTarget = new Float32Array(n * 2);
    this.stiffMul = new Float32Array(n).fill(1);
    this.activeEnd = n - 1;
    this.updateCoefficients();
  }

  /** Merge physics parameters (each clamped to 0..1) and recompute per-substep coefficients. */
  setParams(p: Partial<PhysicsParams>): void {
    if (p.stiffness !== undefined && Number.isFinite(p.stiffness)) this.params.stiffness = clamp01(p.stiffness);
    if (p.damping !== undefined && Number.isFinite(p.damping)) this.params.damping = clamp01(p.damping);
    if (p.tension !== undefined && Number.isFinite(p.tension)) this.params.tension = clamp01(p.tension);
    this.updateCoefficients();
  }

  getParams(): Readonly<PhysicsParams> {
    return this.params;
  }

  /** Params are defined per 1/60 s; convert them to the fixed substep. */
  private updateCoefficients(): void {
    const e = SUBSTEP * 60;
    this.kSub = 1 - Math.pow(1 - this.params.stiffness, e);
    this.dampSub = Math.pow(this.params.damping, e);
    this.tensionSub = 1 - Math.pow(1 - this.params.tension, e);
    this.coupleSub = Math.min(LATERAL_COUPLING * 2 * this.params.tension, (STABILITY_BOUND - this.kSub) / 2);
  }

  /** Place every point on its target with zero velocity. */
  snapToTargets(): void {
    this.pos.set(this.target);
    this.prev.set(this.target);
  }

  /**
   * Rest lengths follow the current target shape. Call once per frame after the targets
   * were evaluated; also measures how far the targets moved since the previous call.
   */
  updateRestLengths(): void {
    const t = this.target;
    const rest = this.rest;
    for (let i = 0; i < rest.length; i++) {
      const a = i * 2;
      const dx = t[a + 2] - t[a];
      const dy = t[a + 3] - t[a + 1];
      rest[i] = Math.sqrt(dx * dx + dy * dy);
    }
    const last = this.lastTarget;
    let m2 = 0;
    if (this.hasLastTarget) {
      for (let i = 0; i < t.length; i += 2) {
        const dx = t[i] - last[i];
        const dy = t[i + 1] - last[i + 1];
        const d2 = dx * dx + dy * dy;
        if (d2 > m2) m2 = d2;
      }
    }
    this.targetMotion = Math.sqrt(m2);
    last.set(t);
    this.hasLastTarget = true;
  }

  /** Reset per-frame flags. */
  beginFrame(): void {
    this.repelEngaged = false;
  }

  /** Advance the simulation by one fixed substep. */
  step(): void {
    const { pos, prev, target, stiffMul, n } = this;
    const k = this.kSub;
    const damp = this.dampSub;
    const c = this.coupleSub;
    const g = this.grabIndex;
    const brk = this.breakIndex;
    const last = n - 1;
    const vmax2 = MAX_STEP_SPEED * MAX_STEP_SPEED;

    // Deviation of point i − 1 BEFORE this substep, carried through the sweep (Jacobi-style).
    let pex = 0;
    let pey = 0;
    for (let i = 0; i < n; i++) {
      const ix = i * 2;
      const iy = ix + 1;
      const x = pos[ix];
      const y = pos[iy];
      const ex = x - target[ix];
      const ey = y - target[iy];

      // Discrete Laplacian of the deviation; free ends and the cut mirror the point itself.
      let lx = 0;
      let ly = 0;
      if (c > 0) {
        const hasPrev = i > 0 && i - 1 !== brk;
        const hasNext = i < last && i !== brk;
        const ax = hasPrev ? pex : ex;
        const ay = hasPrev ? pey : ey;
        const bx = hasNext ? pos[ix + 2] - target[ix + 2] : ex;
        const by = hasNext ? pos[ix + 3] - target[ix + 3] : ey;
        lx = (ax + bx) * 0.5 - ex;
        ly = (ay + by) * 0.5 - ey;
      }
      pex = ex;
      pey = ey;
      if (i === g) continue;

      let vx = (x - prev[ix]) * damp;
      let vy = (y - prev[iy]) * damp;
      const v2 = vx * vx + vy * vy;
      if (v2 > vmax2) {
        const s = MAX_STEP_SPEED / Math.sqrt(v2);
        vx *= s;
        vy *= s;
      }
      prev[ix] = x;
      prev[iy] = y;
      const kk = k * stiffMul[i];
      pos[ix] = x + vx - ex * kk + lx * c;
      pos[iy] = y + vy - ey * kk + ly * c;
    }

    if (g >= 0) this.applyGrab();
    else if (this.repelOn) this.applyRepel();

    this.solveConstraints();
  }

  private applyRepel(): void {
    const { pos, target } = this;
    const R = this.repelRadius;
    if (R <= 0) return;
    const R2 = R * R;
    const cx = this.repelX;
    const cy = this.repelY;
    const maxPush = Math.min(REPEL_MAX_PUSH, REPEL_GAIN * this.kSub * R);
    const brk = this.breakIndex;
    const last = this.n - 1;
    const end = Math.min(this.activeEnd, last);
    for (let i = Math.max(0, this.activeStart); i <= end; i++) {
      const ix = i * 2;
      const dx = pos[ix] - cx;
      const dy = pos[ix + 1] - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 >= R2) continue;
      const d = Math.sqrt(d2);
      const f = 1 - d / R;
      const push = maxPush * f * f;
      // Push along the shape's normal, away from the cursor: the thread BENDS away instead of
      // being squeezed along its own length (which the constraints would simply resist).
      const a = (i > 0 && i - 1 !== brk ? i - 1 : i) * 2;
      const b = (i < last && i !== brk ? i + 1 : i) * 2;
      const tx = target[b] - target[a];
      const ty = target[b + 1] - target[a + 1];
      const tl = Math.sqrt(tx * tx + ty * ty);
      let ux: number;
      let uy: number;
      if (tl > 1e-6) {
        ux = -ty / tl;
        uy = tx / tl;
        if (dx * ux + dy * uy < 0) {
          ux = -ux;
          uy = -uy;
        }
      } else if (d > 1e-3) {
        ux = dx / d;
        uy = dy / d;
      } else {
        continue;
      }
      pos[ix] += ux * push;
      pos[ix + 1] += uy * push;
      this.repelEngaged = true;
    }
  }

  private applyGrab(): void {
    const { pos, prev, target } = this;
    const g = this.grabIndex * 2;
    const tx = target[g];
    const ty = target[g + 1];
    const ox = this.grabX - tx;
    const oy = this.grabY - ty;
    const len = Math.sqrt(ox * ox + oy * oy);
    this.grabStretch = len;
    let x = this.grabX;
    let y = this.grabY;
    if (len > 1e-3) {
      // Soft saturation: the further you pull, the harder the thread resists (≤ GRAB_MAX_STRETCH).
      const s = (GRAB_MAX_STRETCH * Math.tanh(len / GRAB_MAX_STRETCH)) / len;
      x = tx + ox * s;
      y = ty + oy * s;
    }
    prev[g] = pos[g];
    prev[g + 1] = pos[g + 1];
    pos[g] = x;
    pos[g + 1] = y;
  }

  private solveConstraints(): void {
    const t = this.tensionSub;
    if (t <= 0 || this.n < 2) return;
    const iters = this.iterations;
    const last = this.n - 2;
    for (let it = 0; it < iters; it++) {
      // Alternate sweep direction so corrections propagate symmetrically.
      if ((it & 1) === 0) {
        for (let i = 0; i <= last; i++) this.relax(i, t);
      } else {
        for (let i = last; i >= 0; i--) this.relax(i, t);
      }
    }
  }

  private relax(i: number, t: number): void {
    if (i === this.breakIndex) return;
    const pos = this.pos;
    const a = i * 2;
    const c = a + 2;
    const dx = pos[c] - pos[a];
    const dy = pos[c + 1] - pos[a + 1];
    const d2 = dx * dx + dy * dy;
    if (d2 < 1e-10) return;
    const wa = i === this.grabIndex ? 0 : 1;
    const wc = i + 1 === this.grabIndex ? 0 : 1;
    const w = wa + wc;
    if (w === 0) return;
    const d = Math.sqrt(d2);
    const err = d - this.rest[i];
    const s = ((err > 0 ? err : err * COMPRESSION_RESPONSE) / d) * (t / w);
    const sx = dx * s;
    const sy = dy * s;
    pos[a] += sx * wa;
    pos[a + 1] += sy * wa;
    pos[c] -= sx * wc;
    pos[c + 1] -= sy * wc;
  }

  /** Hold point `index`; its neighbours' springs soften so the thread can stretch. */
  beginGrab(index: number, x: number, y: number): void {
    const n = this.n;
    if (index < 0 || index >= n) return;
    this.grabIndex = index;
    this.grabX = x;
    this.grabY = y;
    this.grabStretch = 0;
    const rest = this.rest;
    const brk = this.breakIndex;
    // Soft zone: ≥ GRAB_SOFT_SPAN points and ≥ GRAB_SOFT_LENGTH px each side, never across the cut.
    let lo = index;
    let len = 0;
    while (lo > 0 && lo - 1 !== brk && (index - lo < GRAB_SOFT_SPAN || len < GRAB_SOFT_LENGTH)) {
      len += rest[lo - 1];
      lo--;
    }
    let hi = index;
    len = 0;
    while (hi < n - 1 && hi !== brk && (hi - index < GRAB_SOFT_SPAN || len < GRAB_SOFT_LENGTH)) {
      len += rest[hi];
      hi++;
    }
    const spanL = index - lo + 1;
    const spanR = hi - index + 1;
    for (let i = lo; i <= hi; i++) {
      const u = i < index ? (index - i) / spanL : (i - index) / spanR;
      // Cubic ease-in: stays soft for most of the zone, so the pull forms a broad tent.
      const s = u * u * u;
      this.stiffMul[i] = GRAB_MIN_STIFFNESS + (1 - GRAB_MIN_STIFFNESS) * s;
    }
  }

  /**
   * Let go. (vx, vy) is the release velocity in px/s — written into `prev` so the point
   * flies on and the thread snaps back with travelling waves.
   */
  endGrab(vx: number, vy: number): void {
    const gi = this.grabIndex;
    if (gi < 0) return;
    const g = gi * 2;
    let sx = vx * SUBSTEP;
    let sy = vy * SUBSTEP;
    const s2 = sx * sx + sy * sy;
    if (s2 > MAX_STEP_SPEED * MAX_STEP_SPEED) {
      const s = MAX_STEP_SPEED / Math.sqrt(s2);
      sx *= s;
      sy *= s;
    }
    this.prev[g] = this.pos[g] - (Number.isFinite(sx) ? sx : 0);
    this.prev[g + 1] = this.pos[g + 1] - (Number.isFinite(sy) ? sy : 0);
    this.grabIndex = -1;
    this.grabStretch = 0;
    this.stiffMul.fill(1);
  }

  /** Current verlet velocity of point i, px per substep (written to vel[0..1]). */
  velocityOf(i: number, vel: Float32Array): void {
    const ix = i * 2;
    vel[0] = this.pos[ix] - this.prev[ix];
    vel[1] = this.pos[ix + 1] - this.prev[ix + 1];
  }

  /** Set point i's velocity (px per substep). */
  setVelocity(i: number, vx: number, vy: number): void {
    if (i === this.grabIndex) return;
    const ix = i * 2;
    this.prev[ix] = this.pos[ix] - vx;
    this.prev[ix + 1] = this.pos[ix + 1] - vy;
  }

  /**
   * Measure the largest speed and target deviation (used for sleeping) and repair
   * any non-finite point by snapping it back onto its target.
   */
  measure(): void {
    const { pos, prev, target, n } = this;
    let s2 = 0;
    let d2 = 0;
    for (let i = 0; i < n; i++) {
      const ix = i * 2;
      const x = pos[ix];
      const y = pos[ix + 1];
      if (!(x - x === 0) || !(y - y === 0) || !(prev[ix] - prev[ix] === 0) || !(prev[ix + 1] - prev[ix + 1] === 0)) {
        pos[ix] = prev[ix] = target[ix];
        pos[ix + 1] = prev[ix + 1] = target[ix + 1];
        continue;
      }
      const vx = x - prev[ix];
      const vy = y - prev[ix + 1];
      const v2 = vx * vx + vy * vy;
      if (v2 > s2) s2 = v2;
      const ex = x - target[ix];
      const ey = y - target[ix + 1];
      const e2 = ex * ex + ey * ey;
      if (e2 > d2) d2 = e2;
    }
    this.maxSpeed = Math.sqrt(s2);
    this.maxDev = Math.sqrt(d2);
  }
}
