/* ------------------------------------------------------------------
   Framing the landing scene around its copy.

   The scene was composed for a wide screen: each chapter's copy on one
   side, the thing the chapter is about on the other. On a smaller
   laptop the copy takes a bigger share of the viewport and the subject
   slides in behind it; on a phone the copy spans the width, and the
   narrow field of view blows every subject up to fill the screen.

   So each stop's view is framed for the actual layout: scaled down and
   slid over (a lens shift: the camera does not move or turn, so the
   flight and its perspective stay exactly as they were) until the
   subject clears its copy, beside it where there is room and above it
   where there is not. A wide-screen composition that already clears
   its copy is left alone.
   ------------------------------------------------------------------ */

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Where the page's copy sits over the scene, in viewport px. */
export interface SceneLayout {
  width: number;
  height: number;
  /** Bottom edge of the fixed header; the scene shows through below it. */
  top: number;
  /** One rectangle per chapter. */
  copy: Rect[];
}

/** A subject as the unframed camera shows it: centre and radii, in viewport px. */
export interface ProjectedSubject {
  x: number;
  y: number;
  rx: number;
  ry: number;
}

/** A scale about the viewport centre, then a shift given as fractions of the viewport size. */
export interface Framing {
  zoom: number;
  x: number;
  y: number;
}

export const UNFRAMED: Framing = { zoom: 1, x: 0, y: 0 };

/** Below this the projection is so wide that the corridor reads as a fisheye; the copy has to cope instead. */
export const MIN_ZOOM = 0.3;

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Space kept between a subject and the copy. */
export function framingGap(width: number) {
  return clamp(width * 0.025, 16, 48);
}

/**
 * Frames one stop: the subject as large as it can be (never larger than the camera shows it)
 * without touching the copy, beside the copy or above it, whichever leaves it larger.
 */
export function frameSubject(subject: ProjectedSubject, copy: Rect, layout: SceneLayout): Framing {
  const { width: w, height: h } = layout;
  if (!(copy.right > copy.left && copy.bottom > copy.top && subject.rx > 0 && subject.ry > 0)) return UNFRAMED;
  const gap = framingGap(w);
  const cx = w / 2;
  const cy = h / 2;

  // Beside the copy, on the side away from it.
  const copyOnLeft = copy.left + copy.right < w;
  const sideFrom = copyOnLeft ? copy.right + gap : 0;
  const sideTo = copyOnLeft ? w : copy.left - gap;
  const besideZoom = Math.min(1, (sideTo - sideFrom) / (2 * subject.rx));

  // Above it, between the header and the copy's first line.
  const aboveFrom = layout.top + gap / 2;
  const aboveTo = copy.top - gap;
  const aboveZoom = Math.min(1, (aboveTo - aboveFrom) / (2 * subject.ry), w / (2 * subject.rx));

  if (besideZoom >= aboveZoom) {
    const zoom = Math.max(MIN_ZOOM, besideZoom);
    // Where scaling alone leaves the subject; from there it moves only as far as it has to.
    const x = cx + (subject.x - cx) * zoom;
    const lo = sideFrom + subject.rx * zoom;
    const hi = sideTo - subject.rx * zoom;
    // Too big even at the smallest zoom: the copy stays clear and the screen edge cuts the subject.
    const target = lo <= hi ? clamp(x, lo, hi) : copyOnLeft ? lo : hi;
    return { zoom, x: (target - x) / w, y: 0 };
  }

  const zoom = Math.max(MIN_ZOOM, aboveZoom);
  const x = cx + (subject.x - cx) * zoom;
  const y = cy + (subject.y - cy) * zoom;
  const lo = aboveFrom + subject.ry * zoom;
  const hi = aboveTo - subject.ry * zoom;
  return { zoom, x: (cx - x) / w, y: ((lo <= hi ? (lo + hi) / 2 : hi) - y) / h };
}

/** `t` = 0 gives `a`, 1 gives `b`. */
export function mixFraming(a: Framing, b: Framing, t: number): Framing {
  return { zoom: a.zoom + (b.zoom - a.zoom) * t, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}
