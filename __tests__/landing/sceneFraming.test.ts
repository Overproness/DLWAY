import { describe, it, expect } from "vitest";
import {
  frameSubject,
  framingGap,
  mixFraming,
  MIN_ZOOM,
  UNFRAMED,
  type Framing,
  type ProjectedSubject,
  type Rect,
  type SceneLayout,
} from "../../components/marketing/landing/sceneFraming";

const HEADER = 64;

function layout(width: number, height: number, copy: Rect): SceneLayout {
  return { width, height, top: HEADER, copy: [copy] };
}

/** Where a framing puts the subject on screen. */
function place(subject: ProjectedSubject, f: Framing, { width: w, height: h }: SceneLayout) {
  const x = w / 2 + (subject.x - w / 2) * f.zoom + f.x * w;
  const y = h / 2 + (subject.y - h / 2) * f.zoom + f.y * h;
  return { left: x - subject.rx * f.zoom, right: x + subject.rx * f.zoom, top: y - subject.ry * f.zoom, bottom: y + subject.ry * f.zoom, x, y };
}

describe("frameSubject beside the copy", () => {
  // A wide desktop: copy in a column on the left, the subject well to its right.
  const desktop = layout(1920, 960, { left: 216, top: 300, right: 744, bottom: 700 });

  it("leaves a composition that already clears the copy alone", () => {
    const subject = { x: 1200, y: 480, rx: 300, ry: 300 };
    expect(frameSubject(subject, desktop.copy[0], desktop)).toEqual({ zoom: 1, x: 0, y: 0 });
  });

  it("slides a subject that reaches into the copy just clear of it", () => {
    const subject = { x: 1050, y: 500, rx: 350, ry: 350 };
    const f = frameSubject(subject, desktop.copy[0], desktop);
    expect(f.zoom).toBe(1);
    expect(f.y).toBe(0);
    expect(place(subject, f, desktop).left).toBeCloseTo(744 + framingGap(1920));
  });

  it("scales a subject down to fit between the copy and the far edge", () => {
    const laptop = layout(1280, 600, { left: 24, top: 80, right: 560, bottom: 580 });
    const subject = { x: 700, y: 300, rx: 400, ry: 400 };
    const f = frameSubject(subject, laptop.copy[0], laptop);
    const placed = place(subject, f, laptop);
    expect(f.zoom).toBeLessThan(1);
    expect(placed.left).toBeCloseTo(560 + framingGap(1280));
    expect(placed.right).toBeCloseTo(1280);
  });

  it("keeps a subject left of copy that sits on the right", () => {
    const right = layout(1440, 800, { left: 820, top: 200, right: 1290, bottom: 650 });
    const subject = { x: 760, y: 400, rx: 280, ry: 280 };
    const f = frameSubject(subject, right.copy[0], right);
    expect(place(subject, f, right).right).toBeLessThanOrEqual(820 - framingGap(1440) + 1e-6);
    expect(f.zoom).toBe(1);
  });

  it("never zooms in on a small subject", () => {
    const subject = { x: 1300, y: 480, rx: 40, ry: 40 };
    expect(frameSubject(subject, desktop.copy[0], desktop).zoom).toBe(1);
  });
});

describe("frameSubject above the copy", () => {
  // A phone: the copy spans the width in the lower part of the screen.
  const phone = layout(390, 844, { left: 24, top: 330, right: 366, bottom: 742 });

  it("centres the subject in the band between the header and the copy", () => {
    const subject = { x: 240, y: 430, rx: 330, ry: 330 };
    const f = frameSubject(subject, phone.copy[0], phone);
    const placed = place(subject, f, phone);
    const gap = framingGap(390);
    expect(f.zoom).toBeLessThan(1);
    expect(placed.x).toBeCloseTo(195);
    expect(placed.bottom).toBeLessThanOrEqual(330 - gap + 1e-6);
    expect(placed.top).toBeGreaterThanOrEqual(HEADER + gap / 2 - 1e-6);
    expect(placed.right - placed.left).toBeLessThanOrEqual(390 + 1e-6);
  });

  it("keeps the copy clear at the smallest zoom when the band is too short", () => {
    const cramped = layout(390, 844, { left: 24, top: 120, right: 366, bottom: 742 });
    const subject = { x: 195, y: 420, rx: 300, ry: 300 };
    const f = frameSubject(subject, cramped.copy[0], cramped);
    expect(f.zoom).toBe(MIN_ZOOM);
    expect(place(subject, f, cramped).bottom).toBeCloseTo(120 - framingGap(390));
  });

  it("fits a network above long phone copy without cutting it off behind the header", () => {
    const architect = layout(390, 844, { left: 24, top: 215, right: 366, bottom: 740 });
    const subject = { x: 210, y: 422, rx: 365, ry: 260 };
    const f = frameSubject(subject, architect.copy[0], architect);
    const placed = place(subject, f, architect);
    expect(placed.top).toBeGreaterThanOrEqual(HEADER + framingGap(390) / 2 - 1e-6);
    expect(placed.bottom).toBeLessThanOrEqual(215 - framingGap(390) + 1e-6);
  });
});

describe("frameSubject edge cases", () => {
  it("leaves the view unframed when the copy has no size yet", () => {
    const empty = layout(800, 600, { left: 0, top: 0, right: 0, bottom: 0 });
    expect(frameSubject({ x: 400, y: 300, rx: 100, ry: 100 }, empty.copy[0], empty)).toBe(UNFRAMED);
  });
});

describe("mixFraming", () => {
  it("blends between two framings", () => {
    const a = { zoom: 1, x: 0, y: 0 };
    const b = { zoom: 0.5, x: 0.2, y: -0.1 };
    expect(mixFraming(a, b, 0)).toEqual(a);
    expect(mixFraming(a, b, 1)).toEqual(b);
    expect(mixFraming(a, b, 0.5)).toEqual({ zoom: 0.75, x: 0.1, y: -0.05 });
  });
});
