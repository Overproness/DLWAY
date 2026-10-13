import { describe, it, expect } from "vitest";
import {
  WheelGesture,
  GESTURE_GAP_MS,
  pickTarget,
  nearestIndex,
  progressAt,
} from "../../components/marketing/landing/snapScroll";

type WheelEventLike = [delta: number, time: number];

/** Feeds events the way SnapScroller.onWheel does and returns every committed step. */
function run(gesture: WheelGesture, events: WheelEventLike[]): number[] {
  const steps: number[] = [];
  for (const [delta, time] of events) {
    if (gesture.track(delta, time)) continue;
    const step = gesture.commit(delta, time);
    if (step) steps.push(step);
  }
  return steps;
}

/** A trackpad swipe: a short finger ramp, then an exponentially decaying momentum tail at 60Hz. */
function fling(start: number, sign = 1): WheelEventLike[] {
  const events: WheelEventLike[] = [];
  let t = start;
  for (const d of [2, 4, 10, 25, 40]) {
    events.push([d * sign, t]);
    t += 16;
  }
  for (let v = 38; v >= 0.8; v *= 0.93) {
    events.push([Math.max(1, Math.round(v)) * sign, t]);
    t += 16;
  }
  return events;
}

describe("landing snap scrolling: WheelGesture", () => {
  it("a single mouse-wheel notch moves one section", () => {
    expect(run(new WheelGesture(), [[100, 0]])).toEqual([1]);
  });

  it("a fast spin of several notches is one gesture, not several sections", () => {
    const spin: WheelEventLike[] = [[100, 0], [100, 60], [100, 130], [100, 210], [100, 300]];
    expect(run(new WheelGesture(), spin)).toEqual([1]);
  });

  it("a notch after a pause starts a new gesture", () => {
    const g = new WheelGesture();
    expect(run(g, [[100, 0], [100, 50]])).toEqual([1]);
    expect(run(g, [[100, 50 + GESTURE_GAP_MS + 1]])).toEqual([1]);
  });

  it("a trackpad fling's momentum tail never commits a second step", () => {
    const events = fling(0);
    expect(events.length).toBeGreaterThan(40); // the tail really does outlast a section animation
    expect(run(new WheelGesture(), events)).toEqual([1]);
  });

  it("a fresh swipe on top of a decaying tail is recognised as a new gesture", () => {
    const first = fling(0);
    // Cut the first fling mid-tail and start pushing again without any quiet gap.
    const tail = first.filter(([, t]) => t <= 600);
    const resume = tail[tail.length - 1][1] + 16;
    const second = fling(resume);
    expect(run(new WheelGesture(), [...tail, ...second])).toEqual([1, 1]);
  });

  it("reversing direction mid-stream commits the opposite way", () => {
    const events: WheelEventLike[] = [[40, 0], [30, 16], [-20, 32], [-30, 48]];
    expect(run(new WheelGesture(), events)).toEqual([1, -1]);
  });

  it("a tiny gesture commits only once it has ended", () => {
    const g = new WheelGesture();
    expect(run(g, [[4, 0]])).toEqual([]);
    expect(g.flush(GESTURE_GAP_MS - 1)).toBe(0);
    expect(g.flush(GESTURE_GAP_MS)).toBe(1);
    expect(g.flush(GESTURE_GAP_MS + 50)).toBe(0); // and only once
  });

  it("a long finger-down drag is one step, however far the fingers travel", () => {
    // Three seconds of steady movement whose speed wobbles, then a lift into a momentum tail.
    const events: WheelEventLike[] = [];
    let t = 0;
    for (let i = 0; i < 190; i++, t += 16) events.push([Math.round(14 + 8 * Math.sin(i / 7)), t]);
    for (let v = events[events.length - 1][0]; v >= 0.8; v *= 0.93, t += 16) events.push([Math.max(1, Math.round(v)), t]);
    expect(run(new WheelGesture(), events)).toEqual([1]);
  });

  it("tail events merged by a busy page do not read as a fresh push", () => {
    const events = fling(0);
    // From 400ms on the page stalls: every four events arrive as one, carrying their summed delta.
    const head = events.filter(([, time]) => time < 400);
    const rest = events.filter(([, time]) => time >= 400);
    const merged: WheelEventLike[] = [];
    for (let i = 0; i + 3 < rest.length; i += 4) {
      merged.push([rest[i][0] + rest[i + 1][0] + rest[i + 2][0] + rest[i + 3][0], rest[i + 3][1]]);
    }
    expect(run(new WheelGesture(), [...head, ...merged])).toEqual([1]);
  });

  it("a sub-pixel brush never commits", () => {
    const g = new WheelGesture();
    expect(run(g, [[1, 0], [1, 16]])).toEqual([]);
    expect(g.flush(1000)).toBe(0);
  });
});

describe("landing snap scrolling, snap point math", () => {
  const points = [0, 100, 200, 300];

  it("picks the next point in the direction of travel", () => {
    expect(pickTarget(points, 0, 1)).toBe(1);
    expect(pickTarget(points, 100, -1)).toBe(0);
    expect(pickTarget(points, 150, 1)).toBe(2);
    expect(pickTarget(points, 150, -1)).toBe(1);
  });

  it("treats a position within tolerance of a point as being on it", () => {
    expect(pickTarget(points, 99, 1)).toBe(2);
    expect(pickTarget(points, 101, -1)).toBe(0);
  });

  it("returns -1 past either end", () => {
    expect(pickTarget(points, 300, 1)).toBe(-1);
    expect(pickTarget(points, 0, -1)).toBe(-1);
  });

  it("finds the nearest point", () => {
    expect(nearestIndex(points, 40)).toBe(0);
    expect(nearestIndex(points, 160)).toBe(2);
    expect(nearestIndex(points, 900)).toBe(3);
  });

  it("maps scroll position to continuous progress, clamped at the ends", () => {
    expect(progressAt(points, -20)).toBe(0);
    expect(progressAt(points, 0)).toBe(0);
    expect(progressAt(points, 150)).toBe(1.5);
    expect(progressAt(points, 300)).toBe(3);
    expect(progressAt(points, 800)).toBe(3);
    expect(progressAt([], 50)).toBe(0);
  });
});
