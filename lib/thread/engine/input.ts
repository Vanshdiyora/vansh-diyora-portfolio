import { GRAB_MAX_STRETCH, SUBSTEP, type ThreadPhysics } from './physics';

/**
 * Window-level interaction with the thread. The canvas itself is `pointer-events: none`:
 * nothing here blocks clicks, text selection (except while a grab is in progress) or
 * scrolling.
 *
 *  - Mouse / pen hover: the pointer repels the thread (handled in the physics step).
 *  - Mouse / pen press within GRAB_RADIUS of the visible thread (and not on an
 *    interactive element): grab and pluck. `preventDefault` is called on that one
 *    pointerdown only, to stop text selection.
 *  - Over a text glyph the thread yields to the text: the cursor does not repel it (so
 *    the line stays where it is drawn, beside the text), and a press is never
 *    default-prevented. Only a press right on the drawn line (TEXT_GRAB_RADIUS) can
 *    become a grab, and only once it moves (TEXT_GRAB_SLOP) — so clicks, double-clicks
 *    and drags that start on the text select it as usual (hero name, timeline copy,
 *    case-study header), while dragging the line itself still plucks it.
 *  - Touch: passive listeners only. Points near the finger's path adopt part of the
 *    finger's velocity, so the thread can be flicked while the page keeps scrolling.
 */

export const DEFAULT_NO_GRAB_SELECTOR =
  'a,button,input,textarea,select,label,summary,[role="button"],[contenteditable],[data-no-grab]';

/** Max distance (px) between the pointer and the thread to grab / show the grab cursor. */
export const GRAB_RADIUS = 28;
/** On a text glyph: max distance (px) from the drawn line to grab. */
export const TEXT_GRAB_RADIUS = 5;
/** On a text glyph the grab starts only after the pointer has moved this far (px). */
const TEXT_GRAB_SLOP = 4;
/** Reach of a finger (px either side of its path). */
const TOUCH_RADIUS = 44;
/** Pulled this far from its rest place, the thread slips out of the "fingers". */
const SLIP_STRETCH = GRAB_MAX_STRETCH * 2.4;
/** Weight of the newest sample in the pointer-velocity EMA. */
const VELOCITY_SMOOTHING = 0.4;
/** A release this long after the last move carries no velocity (the hand had stopped). */
const STALE_VELOCITY_MS = 90;
const MAX_RELEASE_SPEED = 4000;
/** Drag distance (px) after which the click that follows the release is swallowed. */
const CLICK_SLOP = 4;
const CLICK_SUPPRESS_MS = 400;
/** Fraction of the finger's velocity a touched point aims for. */
const TOUCH_GAIN = 0.3;
/** How strongly (× falloff) a touched point adopts that velocity per touchmove. */
const TOUCH_BLEND = 0.55;
const TOUCH_MAX_SPEED = 2600;
const MAX_TOUCHES = 5;
/** A finger resting still this long no longer keeps the engine awake (battery). */
const TOUCH_IDLE_MS = 300;

export interface InputHost {
  /** Rendered positions (document space, 2n) — what the visitor sees. */
  readonly rendered: Float32Array;
  /** False until the thread has positions. */
  isReady(): boolean;
  /** First / last drawn point index (inclusive). */
  visibleStart(): number;
  visibleEnd(): number;
  /** Is (x, y) (document space) within `margin` px of the thread's bounding box? */
  nearThread(x: number, y: number, margin: number): boolean;
  /** Current repel radius, px. */
  repelRadius(): number;
  wake(): void;
}

interface TouchTrack {
  id: number;
  active: boolean;
  x: number;
  y: number;
  sx: number;
  sy: number;
  t: number;
}

type CursorState = '' | 'grab' | 'grabbing';

function validSelector(selector: string | undefined): string {
  if (!selector) return DEFAULT_NO_GRAB_SELECTOR;
  try {
    document.createDocumentFragment().querySelector(selector);
    return selector;
  } catch {
    return DEFAULT_NO_GRAB_SELECTOR;
  }
}

export class ThreadInput {
  private enabled = false;
  private attached = false;
  private readonly selector: string;

  private pointerPresent = false;
  /** The (non-dragging) pointer is over a text glyph near the thread: no repel. */
  private overText = false;
  /** A press on text right on the line: becomes a grab once it moves (−1 = none). */
  private pendingId = -1;
  private pendingIndex = -1;
  private pendingX = 0;
  private pendingY = 0;
  /** <html> user-select before a grab that started on text ('' = untouched). */
  private savedUserSelect: string | null = null;
  private pointerX = 0;
  private pointerY = 0;
  private wasNear = false;

  private dragging = false;
  private dragId = -1;
  private dragX = 0;
  private dragY = 0;
  private lastDocX = 0;
  private lastDocY = 0;
  private lastT = 0;
  private vx = 0;
  private vy = 0;
  private moved = 0;
  private suppressClickUntil = 0;

  private cursor: CursorState = '';
  private savedCursor = '';

  private readonly touches: TouchTrack[] = [];
  private touchCount = 0;
  private lastTouchAt = 0;
  private readonly vel = new Float32Array(2);
  /** Reused for glyph hit tests (pointer events only — never per frame). */
  private glyphRange: Range | null = null;

  constructor(
    private readonly physics: ThreadPhysics,
    private readonly host: InputHost,
    noGrabSelector?: string,
  ) {
    this.selector = validSelector(noGrabSelector);
    for (let i = 0; i < MAX_TOUCHES; i++) {
      this.touches.push({ id: -1, active: false, x: 0, y: 0, sx: 0, sy: 0, t: 0 });
    }
  }

  /** Attach / detach every listener. Disabling drops a grab in place (no fling). */
  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) {
      this.attach();
    } else {
      this.pendingId = -1;
      this.release(false);
      this.detach();
      this.pointerPresent = false;
      this.overText = false;
      this.wasNear = false;
      this.clearTouches();
      this.physics.repelOn = false;
      this.setCursor('');
    }
  }

  get isDragging(): boolean {
    return this.dragging;
  }

  /** A finger is down AND moved recently. */
  get isTouching(): boolean {
    return this.touchCount > 0 && performance.now() - this.lastTouchAt < TOUCH_IDLE_MS;
  }

  /** Push pointer state into the physics (document space). Call once per frame before stepping. */
  sync(scrollX: number, scrollY: number): void {
    const ph = this.physics;
    ph.activeStart = this.host.visibleStart();
    ph.activeEnd = this.host.visibleEnd();
    if (this.dragging) {
      ph.repelOn = false;
      ph.grabX = this.dragX + scrollX;
      ph.grabY = this.dragY + scrollY;
      return;
    }
    if (this.enabled && this.pointerPresent && !this.overText) {
      ph.repelOn = true;
      ph.repelX = this.pointerX + scrollX;
      ph.repelY = this.pointerY + scrollY;
      ph.repelRadius = this.host.repelRadius();
    } else {
      ph.repelOn = false;
    }
  }

  /** After stepping: if the thread was pulled past its slip point, it escapes the grip. */
  afterStep(): void {
    if (this.dragging && this.physics.grabStretch > SLIP_STRETCH) this.release(false);
  }

  dispose(): void {
    this.setEnabled(false);
    this.setCursor('');
  }

  /* ---------------------------------------------------------------- */

  private attach(): void {
    if (this.attached) return;
    this.attached = true;
    const passiveCapture: AddEventListenerOptions = { passive: true, capture: true };
    window.addEventListener('pointermove', this.onPointerMove, passiveCapture);
    window.addEventListener('pointerdown', this.onPointerDown, { capture: true });
    window.addEventListener('pointerup', this.onPointerUp, passiveCapture);
    window.addEventListener('pointercancel', this.onPointerCancel, passiveCapture);
    window.addEventListener('pointerout', this.onPointerOut, passiveCapture);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('touchstart', this.onTouchStart, passiveCapture);
    window.addEventListener('touchmove', this.onTouchMove, passiveCapture);
    window.addEventListener('touchend', this.onTouchEnd, passiveCapture);
    window.addEventListener('touchcancel', this.onTouchEnd, passiveCapture);
    window.addEventListener('click', this.onClick, { capture: true });
    document.addEventListener('selectstart', this.onSelectStart, { capture: true });
    document.addEventListener('dragstart', this.onDragStart, { capture: true });
  }

  private detach(): void {
    if (!this.attached) return;
    this.attached = false;
    window.removeEventListener('pointermove', this.onPointerMove, true);
    window.removeEventListener('pointerdown', this.onPointerDown, true);
    window.removeEventListener('pointerup', this.onPointerUp, true);
    window.removeEventListener('pointercancel', this.onPointerCancel, true);
    window.removeEventListener('pointerout', this.onPointerOut, true);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('touchstart', this.onTouchStart, true);
    window.removeEventListener('touchmove', this.onTouchMove, true);
    window.removeEventListener('touchend', this.onTouchEnd, true);
    window.removeEventListener('touchcancel', this.onTouchEnd, true);
    window.removeEventListener('click', this.onClick, true);
    document.removeEventListener('selectstart', this.onSelectStart, true);
    document.removeEventListener('dragstart', this.onDragStart, true);
  }

  private setCursor(next: CursorState): void {
    if (next === this.cursor) return;
    const style = document.documentElement.style;
    if (this.cursor === '') this.savedCursor = style.cursor;
    style.cursor = next === '' ? this.savedCursor : next;
    this.cursor = next;
  }

  private blocked(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest(this.selector) !== null;
  }

  /** Whether the viewport point lands on a rendered text glyph (its character box). */
  private onTextGlyph(clientX: number, clientY: number): boolean {
    const doc = document as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    let node: Node | null = null;
    let offset = 0;
    if (typeof doc.caretPositionFromPoint === 'function') {
      const pos = doc.caretPositionFromPoint(clientX, clientY);
      if (pos) {
        node = pos.offsetNode;
        offset = pos.offset;
      }
    } else if (typeof document.caretRangeFromPoint === 'function') {
      const range = document.caretRangeFromPoint(clientX, clientY);
      if (range) {
        node = range.startContainer;
        offset = range.startOffset;
      }
    }
    if (!node || node.nodeType !== Node.TEXT_NODE) return false;
    const length = node.textContent?.length ?? 0;
    if (length === 0) return false;
    const range = (this.glyphRange ??= document.createRange());
    // The caret sits between two characters; test both neighbours.
    for (let o = Math.max(0, offset - 1); o <= offset && o < length; o++) {
      range.setStart(node, o);
      range.setEnd(node, o + 1);
      const rects = range.getClientRects();
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        if (r.width > 0 && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Thread point to grab for a press at (clientX, clientY), or −1: within GRAB_RADIUS of
   * the drawn line in clear space, within TEXT_GRAB_RADIUS on a text glyph (`onText`).
   */
  private grabIndex(clientX: number, clientY: number, onText: boolean): number {
    return this.hitTest(
      clientX + window.scrollX,
      clientY + window.scrollY,
      onText ? TEXT_GRAB_RADIUS : GRAB_RADIUS,
    );
  }

  /** Nearest visible point index within `maxDist` of (x, y) (document space), or −1. */
  private hitTest(x: number, y: number, maxDist: number): number {
    const P = this.host.rendered;
    const last = (P.length >> 1) - 1;
    const s = Math.max(0, Math.min(last, this.host.visibleStart()));
    const e = Math.max(s, Math.min(last, this.host.visibleEnd()));
    const brk = this.physics.breakIndex;
    let best = -1;
    let bestD2 = maxDist * maxDist;
    if (s === e) {
      const dx = P[s * 2] - x;
      const dy = P[s * 2 + 1] - y;
      return dx * dx + dy * dy <= bestD2 ? s : -1;
    }
    for (let i = s; i < e; i++) {
      if (i === brk) continue;
      const ax = P[i * 2];
      const ay = P[i * 2 + 1];
      const abx = P[i * 2 + 2] - ax;
      const aby = P[i * 2 + 3] - ay;
      const ab2 = abx * abx + aby * aby;
      const px = x - ax;
      const py = y - ay;
      let t = ab2 > 1e-9 ? (px * abx + py * aby) / ab2 : 0;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const dx = px - abx * t;
      const dy = py - aby * t;
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = t < 0.5 ? i : i + 1;
      }
    }
    return best;
  }

  private updateHover(clientX: number, clientY: number, target: EventTarget | null): void {
    if (!this.enabled || this.dragging || !this.host.isReady()) return;
    const x = clientX + window.scrollX;
    const y = clientY + window.scrollY;
    const near = this.host.nearThread(x, y, this.host.repelRadius());
    if (near || this.wasNear || this.physics.repelEngaged) this.host.wake();
    this.wasNear = near;
    // Only near the thread does it matter whether the pointer is over text.
    const onText = near && this.onTextGlyph(clientX, clientY);
    this.overText = onText;
    const hovering = near && !this.blocked(target) && this.grabIndex(clientX, clientY, onText) >= 0;
    this.setCursor(hovering ? 'grab' : '');
  }

  private trackDrag(clientX: number, clientY: number, t: number): void {
    const x = clientX + window.scrollX;
    const y = clientY + window.scrollY;
    const dt = (t - this.lastT) / 1000;
    const dx = x - this.lastDocX;
    const dy = y - this.lastDocY;
    if (dt > 0.0005) {
      this.vx += (dx / dt - this.vx) * VELOCITY_SMOOTHING;
      this.vy += (dy / dt - this.vy) * VELOCITY_SMOOTHING;
    }
    this.moved += Math.sqrt(dx * dx + dy * dy);
    this.lastDocX = x;
    this.lastDocY = y;
    this.lastT = t;
    this.dragX = clientX;
    this.dragY = clientY;
  }

  /** Let go of the thread; `fling` carries the smoothed pointer velocity into the release. */
  private release(fling: boolean): void {
    if (!this.dragging) return;
    this.dragging = false;
    this.dragId = -1;
    let vx = 0;
    let vy = 0;
    if (fling) {
      vx = this.vx;
      vy = this.vy;
      const speed = Math.sqrt(vx * vx + vy * vy);
      if (speed > MAX_RELEASE_SPEED) {
        vx *= MAX_RELEASE_SPEED / speed;
        vy *= MAX_RELEASE_SPEED / speed;
      }
      // The grabbed point only moved as fast as the (saturating) stretch allowed.
      const s = this.physics.grabStretch;
      if (s > 1e-3) {
        const ratio = (GRAB_MAX_STRETCH * Math.tanh(s / GRAB_MAX_STRETCH)) / s;
        vx *= ratio;
        vy *= ratio;
      }
    }
    this.physics.endGrab(vx, vy);
    if (this.savedUserSelect !== null) {
      document.documentElement.style.userSelect = this.savedUserSelect;
      this.savedUserSelect = null;
    }
    if (this.moved > CLICK_SLOP) this.suppressClickUntil = performance.now() + CLICK_SUPPRESS_MS;
    this.setCursor('');
    this.host.wake();
  }

  private clearTouches(): void {
    for (let i = 0; i < this.touches.length; i++) this.touches[i].active = false;
    this.touchCount = 0;
  }

  private findTouch(id: number): TouchTrack | null {
    for (let i = 0; i < this.touches.length; i++) {
      const tr = this.touches[i];
      if (tr.active && tr.id === id) return tr;
    }
    return null;
  }

  private startTouch(touch: Touch, t: number): void {
    for (let i = 0; i < this.touches.length; i++) {
      const tr = this.touches[i];
      if (tr.active) continue;
      tr.active = true;
      tr.id = touch.identifier;
      tr.x = touch.clientX;
      tr.y = touch.clientY;
      tr.sx = window.scrollX;
      tr.sy = window.scrollY;
      tr.t = t;
      this.touchCount++;
      return;
    }
  }

  /** Points within TOUCH_RADIUS of the finger's path (a→b, document space) adopt part of its velocity. */
  private pluck(ax: number, ay: number, bx: number, by: number, fvx: number, fvy: number): void {
    const speed = Math.sqrt(fvx * fvx + fvy * fvy);
    if (!(speed > 0)) return;
    if (speed > TOUCH_MAX_SPEED) {
      fvx *= TOUCH_MAX_SPEED / speed;
      fvy *= TOUCH_MAX_SPEED / speed;
    }
    const tvx = fvx * SUBSTEP * TOUCH_GAIN;
    const tvy = fvy * SUBSTEP * TOUCH_GAIN;
    const P = this.host.rendered;
    const last = (P.length >> 1) - 1;
    const s = Math.max(0, this.host.visibleStart());
    const e = Math.min(last, this.host.visibleEnd());
    const abx = bx - ax;
    const aby = by - ay;
    const ab2 = abx * abx + aby * aby;
    const W2 = TOUCH_RADIUS * TOUCH_RADIUS;
    const vel = this.vel;
    let touched = false;
    for (let i = s; i <= e; i++) {
      const px = P[i * 2] - ax;
      const py = P[i * 2 + 1] - ay;
      let t = ab2 > 1e-9 ? (px * abx + py * aby) / ab2 : 0;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const dx = px - abx * t;
      const dy = py - aby * t;
      const d2 = dx * dx + dy * dy;
      if (d2 >= W2) continue;
      let f = 1 - Math.sqrt(d2) / TOUCH_RADIUS;
      f *= f;
      const blend = TOUCH_BLEND * f;
      this.physics.velocityOf(i, vel);
      this.physics.setVelocity(i, vel[0] + (tvx - vel[0]) * blend, vel[1] + (tvy - vel[1]) * blend);
      touched = true;
    }
    if (touched) this.host.wake();
  }

  /* ---------------------------------------------------------------- */

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (!this.enabled || this.dragging || e.defaultPrevented) return;
    if (e.pointerType === 'touch' || e.button !== 0 || !e.isPrimary) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const root = document.documentElement;
    // Presses on the page scrollbars.
    if (e.clientX >= root.clientWidth || e.clientY >= root.clientHeight) return;
    if (!this.host.isReady() || this.blocked(e.target)) return;
    const onText = this.onTextGlyph(e.clientX, e.clientY);
    const index = this.grabIndex(e.clientX, e.clientY, onText);
    this.pendingId = -1;
    if (index < 0) return;
    if (onText) {
      // Leave the press to the browser (caret, double-click, selection) unless it turns
      // into a drag of the line itself.
      this.pendingId = e.pointerId;
      this.pendingIndex = index;
      this.pendingX = e.clientX;
      this.pendingY = e.clientY;
      return;
    }
    e.preventDefault();
    this.beginDrag(e.pointerId, index, e.clientX, e.clientY, e.timeStamp);
  };

  private beginDrag(pointerId: number, index: number, clientX: number, clientY: number, t: number): void {
    const x = clientX + window.scrollX;
    const y = clientY + window.scrollY;
    this.dragging = true;
    this.dragId = pointerId;
    this.dragX = clientX;
    this.dragY = clientY;
    this.lastDocX = x;
    this.lastDocY = y;
    this.lastT = t;
    this.vx = 0;
    this.vy = 0;
    this.moved = 0;
    this.physics.beginGrab(index, x, y);
    this.setCursor('grabbing');
    this.host.wake();
  }

  /** A pending press on text moved far enough: drop the started selection and grab. */
  private commitPending(e: PointerEvent): void {
    const index = this.pendingIndex;
    this.pendingId = -1;
    window.getSelection()?.removeAllRanges();
    const root = document.documentElement.style;
    this.savedUserSelect = root.userSelect;
    root.userSelect = 'none';
    this.beginDrag(e.pointerId, index, e.clientX, e.clientY, e.timeStamp);
    // Count the slop already travelled so the release swallows the click as for any drag.
    this.moved = Math.hypot(e.clientX - this.pendingX, e.clientY - this.pendingY);
  }

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    this.pointerPresent = true;
    this.pointerX = e.clientX;
    this.pointerY = e.clientY;
    if (this.dragging) {
      if (e.pointerId !== this.dragId) return;
      this.trackDrag(e.clientX, e.clientY, e.timeStamp);
      this.host.wake();
      return;
    }
    if (e.pointerId === this.pendingId) {
      if (!this.enabled || (e.buttons & 1) === 0) {
        this.pendingId = -1;
      } else if (Math.hypot(e.clientX - this.pendingX, e.clientY - this.pendingY) >= TEXT_GRAB_SLOP) {
        this.commitPending(e);
        return;
      }
    }
    this.updateHover(e.clientX, e.clientY, e.target);
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (e.pointerId === this.pendingId) this.pendingId = -1;
    if (!this.dragging || e.pointerId !== this.dragId) return;
    // Measure the pause BEFORE folding the up-event in: a hand that stopped first carries no fling.
    const idle = e.timeStamp - this.lastT;
    const moved = e.clientX !== this.dragX || e.clientY !== this.dragY;
    if (moved) this.trackDrag(e.clientX, e.clientY, e.timeStamp);
    this.release(moved || idle < STALE_VELOCITY_MS);
    this.updateHover(e.clientX, e.clientY, e.target);
  };

  private readonly onPointerCancel = (e: PointerEvent): void => {
    if (e.pointerId === this.pendingId) this.pendingId = -1;
    if (this.dragging && e.pointerId === this.dragId) this.release(false);
  };

  private readonly onPointerOut = (e: PointerEvent): void => {
    if (e.pointerType === 'touch' || e.relatedTarget !== null) return;
    // The pointer left the document.
    this.pointerPresent = false;
    this.overText = false;
    this.wasNear = false;
    if (!this.dragging) this.setCursor('');
    this.host.wake();
  };

  private readonly onBlur = (): void => {
    this.pendingId = -1;
    this.release(false);
    this.pointerPresent = false;
    this.overText = false;
    this.wasNear = false;
    this.clearTouches();
    this.setCursor('');
    this.host.wake();
  };

  private readonly onSelectStart = (e: Event): void => {
    if (this.dragging) e.preventDefault();
  };

  private readonly onDragStart = (e: Event): void => {
    if (this.dragging) e.preventDefault();
  };

  private readonly onClick = (e: MouseEvent): void => {
    if (this.suppressClickUntil === 0) return;
    const swallow = performance.now() < this.suppressClickUntil;
    this.suppressClickUntil = 0;
    if (swallow) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  private readonly onTouchStart = (e: TouchEvent): void => {
    if (!this.enabled) return;
    const list = e.changedTouches;
    for (let i = 0; i < list.length; i++) {
      if (!this.findTouch(list[i].identifier)) this.startTouch(list[i], e.timeStamp);
    }
    this.lastTouchAt = performance.now();
    this.host.wake();
  };

  private readonly onTouchMove = (e: TouchEvent): void => {
    if (!this.enabled) return;
    const ready = this.host.isReady();
    const sx = window.scrollX;
    const sy = window.scrollY;
    const list = e.changedTouches;
    for (let i = 0; i < list.length; i++) {
      const touch = list[i];
      const tr = this.findTouch(touch.identifier);
      if (!tr) {
        this.startTouch(touch, e.timeStamp);
        continue;
      }
      const dt = Math.max((e.timeStamp - tr.t) / 1000, 1 / 240);
      if (ready) {
        this.pluck(
          tr.x + tr.sx,
          tr.y + tr.sy,
          touch.clientX + sx,
          touch.clientY + sy,
          (touch.clientX - tr.x) / dt,
          (touch.clientY - tr.y) / dt,
        );
      }
      tr.x = touch.clientX;
      tr.y = touch.clientY;
      tr.sx = sx;
      tr.sy = sy;
      tr.t = e.timeStamp;
    }
    this.lastTouchAt = performance.now();
    this.host.wake();
  };

  private readonly onTouchEnd = (e: TouchEvent): void => {
    const list = e.changedTouches;
    for (let i = 0; i < list.length; i++) {
      const tr = this.findTouch(list[i].identifier);
      if (tr) {
        tr.active = false;
        this.touchCount--;
      }
    }
    if (this.touchCount < 0) this.touchCount = 0;
    this.host.wake();
  };
}
