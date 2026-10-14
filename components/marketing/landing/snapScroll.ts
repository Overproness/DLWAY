/* ------------------------------------------------------------------
   Section snapping for the landing page.

   The page keeps real document scroll (so the scrollbar, anchors,
   find-in-page and scroll restoration all keep working), but inside the
   snap zone every wheel gesture, swipe or key press moves exactly one
   section, animated by us. Native scrolls that bypass those handlers
   (scrollbar drags, anchor jumps) are settled onto the nearest section
   once they end. Below the last snap point the page scrolls freely.

   The hard part is wheel input: a trackpad fling keeps emitting wheel
   events for a second or more after the finger lifts, so "one event
   stream" ≠ "one intent". WheelGesture groups events into gestures and
   lets each gesture commit at most one step, however long the fingers
   stay down.

   The other half is owning the gesture at all: browsers decide on the
   FIRST wheel event of a trackpad gesture whether the page may cancel
   it. Leave that one event alone and the rest of the gesture, momentum
   included, arrives non-cancelable and scrolls the page natively by
   finger distance. See SnapScroller.onWheel.
   ------------------------------------------------------------------ */

import { flightDuration } from "./sceneMotion";

/** Quiet time between wheel events that ends a gesture. */
export const GESTURE_GAP_MS = 180;
/** Travel (px) a gesture needs before it commits a step. */
export const STEP_THRESHOLD_PX = 12;
/** Smallest travel that still counts once a gesture ends (slow single notches on macOS report ~4px). */
export const FLUSH_MIN_PX = 3;
/** A momentum tail can only be broken by a new push this long after the step fired. */
const SURGE_MIN_AGE_MS = 250;
const SURGE_MIN_PX = 6;
const RECENT = 4;
/** Spacing of wheel events on an idle page; one that took longer to arrive covers several of them. */
const NOMINAL_EVENT_MS = 16;
/** A gesture whose first event is this lopsided is a sideways swipe (history navigation), not trackpad noise. */
const SIDEWAYS_MIN_PX = 4;

export class WheelGesture {
  private lastTime = -Infinity;
  private dir = 0;
  private travel = 0;
  private fired = false;
  private firedAt = 0;
  private peak = 0;
  private recent: number[] = [];

  /**
   * Registers an event against the current gesture, starting a new gesture on
   * a pause, a reversal, or a fresh push on top of a decaying momentum tail.
   * Returns true while the gesture has already produced its step — the
   * caller should swallow the event.
   */
  track(delta: number, time: number): boolean {
    const mag = Math.abs(delta);
    const sign = Math.sign(delta);
    if (!sign) return this.fired;

    const recentMax = this.recent.length ? Math.max(...this.recent) : 0;
    const decaying = this.fired && time - this.firedAt >= SURGE_MIN_AGE_MS && recentMax < this.peak * 0.5;
    // A busy page gets several wheel events merged into one large one. Spread over the time it
    // covers, that is the same tail as before, not a fresh push.
    const paced = mag / Math.max(1, (time - this.lastTime) / NOMINAL_EVENT_MS);
    const surge = decaying && paced >= SURGE_MIN_PX && paced > recentMax * 2;

    if (time - this.lastTime > GESTURE_GAP_MS || sign !== this.dir || surge) {
      this.dir = sign;
      this.travel = 0;
      this.fired = false;
      this.peak = 0;
      this.recent = [];
    }

    this.lastTime = time;
    this.peak = Math.max(this.peak, mag);
    this.recent.push(mag);
    if (this.recent.length > RECENT) this.recent.shift();
    return this.fired;
  }

  /** Adds travel to the current (tracked) gesture; returns its direction once it commits. */
  commit(delta: number, time: number): -1 | 0 | 1 {
    if (this.fired) return 0;
    this.travel += Math.abs(delta);
    if (this.travel < STEP_THRESHOLD_PX) return 0;
    return this.fire(time);
  }

  /** Called after a quiet gap: a gesture too small to commit while moving still counts once it has ended. */
  flush(time: number): -1 | 0 | 1 {
    if (this.fired || time - this.lastTime < GESTURE_GAP_MS || this.travel < FLUSH_MIN_PX) return 0;
    return this.fire(time);
  }

  private fire(time: number): -1 | 1 {
    this.fired = true;
    this.firedAt = time;
    return this.dir as -1 | 1;
  }
}

/** Index of the next snap point strictly past `y` in `dir`, or -1 if there is none. */
export function pickTarget(points: number[], y: number, dir: -1 | 1, tolerance = 2): number {
  if (dir > 0) return points.findIndex((p) => p > y + tolerance);
  for (let i = points.length - 1; i >= 0; i--) if (points[i] < y - tolerance) return i;
  return -1;
}

export function nearestIndex(points: number[], y: number): number {
  let best = 0;
  for (let i = 1; i < points.length; i++) {
    if (Math.abs(points[i] - y) < Math.abs(points[best] - y)) best = i;
  }
  return best;
}

/** Continuous position through the snap points: exactly `i` at points[i], clamped at both ends. */
export function progressAt(points: number[], y: number): number {
  const n = points.length;
  if (!n || y <= points[0]) return 0;
  for (let i = 0; i < n - 1; i++) {
    if (y < points[i + 1]) return i + (y - points[i]) / Math.max(1, points[i + 1] - points[i]);
  }
  return n - 1;
}

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function normalizeWheelDelta(e: WheelEvent): number {
  if (e.deltaMode === 1) return e.deltaY * 16;
  if (e.deltaMode === 2) return e.deltaY * window.innerHeight;
  return e.deltaY;
}

/**
 * When the input happened rather than when a busy main thread got round to it, so a dropped
 * frame cannot split one gesture into two.
 */
function eventTime(e: Event): number {
  const now = performance.now();
  // Falls back for engines that stamp events on another clock.
  return e.timeStamp > 0 && e.timeStamp <= now && now - e.timeStamp < 5000 ? e.timeStamp : now;
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
}

function activatesOnSpace(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return isEditable(target) || target.closest("button, a, summary, [role='button']") !== null;
}

const KEY_STEPS: Record<string, -1 | 1> = { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 };
const TOLERANCE = 2;
const SWIPE_COMMIT_PX = 48;
const FLICK_PX = 20;
const FLICK_SPEED = 0.35; // px/ms
const SETTLE_MS = 450;

interface Animation {
  index: number;
  from: number;
  to: number;
  start: number;
  duration: number;
  written: number;
}

interface TouchTrack {
  x: number;
  y: number;
  time: number;
  mode: "snap" | "native" | null;
  fired: boolean;
}

export interface SnapScrollerOptions {
  /** Ascending document offsets of each snap point. Below the last one the page scrolls freely. */
  measure: () => number[];
  /** Animation length for a jump spanning `steps` sections. */
  duration?: (steps: number) => number;
}

export class SnapScroller {
  private points: number[] = [];
  private anim: Animation | null = null;
  private queued: -1 | 0 | 1 = 0;
  private raf = 0;
  private wheel = new WheelGesture();
  /** The run of wheel events in progress: whether we cancelled it from its first event on. */
  private wheelRun = { at: -Infinity, claimed: false, sideways: false };
  private flushTimer = 0;
  private settleTimer = 0;
  private touch: TouchTrack | null = null;
  private readonly duration: (steps: number) => number;

  constructor(private readonly options: SnapScrollerOptions) {
    this.duration = options.duration ?? flightDuration;
  }

  attach() {
    this.points = this.options.measure();
    window.addEventListener("wheel", this.onWheel, { passive: false });
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("touchstart", this.onTouchStart, { passive: true });
    window.addEventListener("touchmove", this.onTouchMove, { passive: false });
    window.addEventListener("touchend", this.onTouchEnd);
    window.addEventListener("touchcancel", this.onTouchCancel);
    window.addEventListener("resize", this.onResize);
    // Asserted to `object` so TS (whose DOM lib always declares onscrollend) doesn't narrow `window` to never.
    if ("onscrollend" in (window as object)) window.addEventListener("scrollend", this.onScrollEnd);
    else window.addEventListener("scroll", this.onScrollDebounced, { passive: true });
    // A restored or deep-linked position mid-section lands on its section.
    this.settle(true);
  }

  detach() {
    window.removeEventListener("wheel", this.onWheel);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("touchstart", this.onTouchStart);
    window.removeEventListener("touchmove", this.onTouchMove);
    window.removeEventListener("touchend", this.onTouchEnd);
    window.removeEventListener("touchcancel", this.onTouchCancel);
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("scrollend", this.onScrollEnd);
    window.removeEventListener("scroll", this.onScrollDebounced);
    cancelAnimationFrame(this.raf);
    clearTimeout(this.flushTimer);
    clearTimeout(this.settleTimer);
    this.anim = null;
  }

  /** Scroll position mapped onto the snap points (see progressAt). */
  progress(): number {
    return progressAt(this.points, window.scrollY);
  }

  /** Jumps straight to a section, retargeting any animation already running. */
  goTo(index: number) {
    if (!this.points.length) return;
    const i = Math.max(0, Math.min(this.points.length - 1, index));
    this.queued = 0;
    const steps = Math.max(1, Math.abs(this.progress() - i));
    this.animateTo(i, this.duration(steps));
  }

  /* ---------------- movement ---------------- */

  private step(dir: -1 | 1) {
    if (this.anim) {
      if (dir !== Math.sign(this.anim.to - window.scrollY)) {
        // A reversal is a new destination, not a request to finish a long flight first.
        const target = pickTarget(this.points, window.scrollY, dir, TOLERANCE);
        this.queued = 0;
        if (target >= 0) this.animateTo(target, this.duration(Math.max(1, Math.abs(this.progress() - target))));
        return;
      }
      // One step of look-ahead: a deliberate new gesture mid-flight runs next
      // instead of being dropped, but can never stack into a multi-skip.
      this.queued = dir;
      return;
    }
    const target = pickTarget(this.points, window.scrollY, dir, TOLERANCE);
    if (target >= 0) this.animateTo(target, this.duration(1));
  }

  private maxScroll() {
    return document.documentElement.scrollHeight - window.innerHeight;
  }

  private animateTo(index: number, duration: number) {
    const to = Math.min(this.points[index], this.maxScroll());
    const from = window.scrollY;
    cancelAnimationFrame(this.raf);
    if (Math.abs(to - from) <= TOLERANCE) {
      this.anim = null;
      return;
    }
    this.anim = { index, from, to, start: performance.now(), duration, written: from };
    this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    const anim = this.anim;
    if (!anim) return;
    // Someone else moved the page (scrollbar grab, anchor jump): yield to them.
    if (Math.abs(window.scrollY - anim.written) > TOLERANCE) {
      this.anim = null;
      this.queued = 0;
      return;
    }
    const t = Math.min(1, (now - anim.start) / anim.duration);
    window.scrollTo({ top: anim.from + (anim.to - anim.from) * easeInOutCubic(t), behavior: "instant" });
    anim.written = window.scrollY;
    if (t < 1) {
      this.raf = requestAnimationFrame(this.tick);
      return;
    }
    this.anim = null;
    const queued = this.queued;
    this.queued = 0;
    if (queued) this.step(queued);
  };

  private jumpTo(index: number) {
    cancelAnimationFrame(this.raf);
    this.anim = null;
    this.queued = 0;
    window.scrollTo({ top: Math.min(this.points[index], this.maxScroll()), behavior: "instant" });
  }

  private settle(instant = false) {
    if (this.anim || this.touch || !this.points.length) return;
    const y = window.scrollY;
    if (y >= this.points[this.points.length - 1] - TOLERANCE) return;
    const i = nearestIndex(this.points, y);
    if (Math.abs(this.points[i] - y) <= TOLERANCE) return;
    if (instant) this.jumpTo(i);
    else this.animateTo(i, SETTLE_MS);
  }

  /** Whether input moving in `dir` from `y` belongs to us rather than native scrolling. */
  private owns(y: number, dir: -1 | 1): boolean {
    if (this.anim) return true;
    if (!this.points.length) return false;
    // At the very top, upward input stays native (overscroll, pull-to-refresh).
    if (dir < 0 && y <= TOLERANCE) return false;
    const last = this.points[this.points.length - 1];
    return y < last - TOLERANCE || (dir < 0 && y <= last + TOLERANCE);
  }

  /**
   * Whether a wheel event at `y` has to be cancelled before its direction can be trusted.
   * Wider than `owns`: it takes zero and sideways deltas and upward input at the very top too.
   */
  private claims(y: number, dir: -1 | 0 | 1): boolean {
    if (this.anim) return true;
    if (!this.points.length) return false;
    const last = this.points[this.points.length - 1];
    if (y < last - TOLERANCE) return true;
    // Parked on the last snap point: downward input scrolls on freely, anything else may be a step back up.
    return y <= last + TOLERANCE && dir <= 0;
  }

  /* ---------------- input ---------------- */

  private onWheel = (e: WheelEvent) => {
    // ctrl+wheel is pinch-zoom.
    if (e.defaultPrevented || e.ctrlKey) return;
    const now = eventTime(e);
    const run = this.wheelRun;
    if (now - run.at > GESTURE_GAP_MS) {
      run.claimed = false;
      run.sideways = Math.abs(e.deltaX) >= SIDEWAYS_MIN_PX && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 2;
    }
    run.at = now;
    // Not cancelable means the browser is already scrolling this gesture natively; settle() tidies up after it.
    if (!e.cancelable || run.sideways) return;

    const y = window.scrollY;
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? 0 : normalizeWheelDelta(e);
    const dir = Math.sign(delta) as -1 | 0 | 1;

    // Cancelled before anything else is decided, and for the whole run once it has started:
    // trackpads routinely open a gesture with a zero or slightly sideways delta, and a first
    // event left alone hands the entire gesture to native scrolling.
    if (!run.claimed && !this.claims(y, dir)) return;
    run.claimed = true;
    e.preventDefault();
    if (!dir) return;

    // The tail of a gesture that already moved a section.
    if (this.wheel.track(delta, now)) return;
    if (!this.owns(y, dir)) {
      // Ours to cancel but headed into the free-scrolling part of the page; the browser will
      // not scroll a cancelled gesture, so move the page by hand. A no-op at the very top.
      window.scrollBy({ top: delta, behavior: "instant" });
      return;
    }

    const step = this.wheel.commit(delta, now);
    if (step) {
      this.step(step);
      return;
    }
    clearTimeout(this.flushTimer);
    this.flushTimer = window.setTimeout(() => {
      const late = this.wheel.flush(performance.now());
      if (late && this.owns(window.scrollY, late)) this.step(late);
    }, GESTURE_GAP_MS + 20);
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    let dir = KEY_STEPS[e.key];
    if (e.key === " ") {
      if (activatesOnSpace(e.target)) return;
      dir = e.shiftKey ? -1 : 1;
    }
    if (!dir || isEditable(e.target) || !this.owns(window.scrollY, dir)) return;
    e.preventDefault();
    this.step(dir);
  };

  private onTouchStart = (e: TouchEvent) => {
    const zoomed = (window.visualViewport?.scale ?? 1) > 1.01;
    if (e.touches.length !== 1 || zoomed) {
      this.touch = null;
      return;
    }
    const t = e.touches[0];
    this.touch = { x: t.clientX, y: t.clientY, time: performance.now(), mode: null, fired: false };
  };

  private onTouchMove = (e: TouchEvent) => {
    const track = this.touch;
    if (!track || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dy = track.y - t.clientY; // > 0 means the finger moved up: scroll down
    const dx = track.x - t.clientX;

    if (track.mode === null) {
      if (!dy && !dx) return;
      // Decided once per touch: the browser refuses preventDefault after it starts scrolling.
      const dir = dy >= 0 ? 1 : -1;
      track.mode = Math.abs(dx) > Math.abs(dy) || !this.owns(window.scrollY, dir) ? "native" : "snap";
    }
    if (track.mode !== "snap") return;
    if (e.cancelable) e.preventDefault();
    if (!track.fired && Math.abs(dy) >= SWIPE_COMMIT_PX) {
      track.fired = true;
      this.step(dy > 0 ? 1 : -1);
    }
  };

  private onTouchEnd = (e: TouchEvent) => {
    const track = this.touch;
    this.touch = null;
    if (!track || track.mode !== "snap" || track.fired) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dy = track.y - t.clientY;
    const speed = Math.abs(dy) / Math.max(1, performance.now() - track.time);
    if (Math.abs(dy) >= FLICK_PX && speed >= FLICK_SPEED) this.step(dy > 0 ? 1 : -1);
  };

  private onTouchCancel = () => {
    this.touch = null;
  };

  /* ---------------- native scroll + layout ---------------- */

  private onScrollEnd = () => {
    this.settle();
  };

  private onScrollDebounced = () => {
    if (this.anim) return;
    clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => this.settle(), 150);
  };

  private onResize = () => {
    const before = this.progress();
    const target = this.anim?.index;
    this.points = this.options.measure();
    // Mobile toolbars resize the viewport mid-drag; never yank the page out from under a finger.
    if (this.touch) return;
    // Hold the section being read (or flown to) rather than whatever pixel offset it used to have.
    if (target !== undefined) this.jumpTo(target);
    else if (before < this.points.length - 1) this.jumpTo(Math.round(before));
  };
}
