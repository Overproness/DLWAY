// Opt-in: contour tracing and the outline measurements against a real OpenCV on many random pictures (specks, blobs, rings, lines, shapes touching the edge), in every retrieval mode and both
// point-keeping modes: the same outlines, the same points in the same order, the same hierarchy, and the same area, length, box, hull area and simplified outline. Skipped unless
// DLWAY_LIVE_PYTHON is set (and `python` has opencv-python and numpy).
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { approxPolyDP, arcLength, boundingRect, contourArea, contourCentroid, convexHull, drawContours, findContours, gray, type ContourApprox, type ContourMode, type Raster } from "../../lib/vision";

const ENABLED = !!process.env.DLWAY_LIVE_PYTHON;

let seed = 12345;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

/** Noise at a chosen density, or a few filled shapes with holes punched in them, or both. */
function picture(kind: number): Raster {
  const width = 3 + Math.floor(random() * 38);
  const height = 3 + Math.floor(random() * 38);
  const img = gray(width, height);
  if (kind === 0 || kind === 2) {
    const density = kind === 2 ? 0.06 : 0.15 + random() * 0.7;
    for (let i = 0; i < img.data.length; i++) if (random() < density) img.data[i] = 255;
  }
  if (kind === 1 || kind === 2) {
    for (let s = 0; s < 8; s++) {
      const cx = random() * width;
      const cy = random() * height;
      const r = 1 + random() * Math.max(width, height) * 0.4;
      const value = s % 3 === 2 ? 0 : 255;
      const square = random() < 0.4;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (square ? Math.abs(x - cx) < r && Math.abs(y - cy) < r * 0.6 : (x - cx) ** 2 + (y - cy) ** 2 < r * r) img.data[y * width + x] = value;
    }
  }
  return img;
}

const MODES: ContourMode[] = ["external", "list", "ccomp", "tree"];
const APPROXES: ContourApprox[] = ["none", "simple"];

const HARNESS = `
import json, sys
import cv2
import numpy as np
cases = json.load(sys.stdin)
modes = {"external": cv2.RETR_EXTERNAL, "list": cv2.RETR_LIST, "ccomp": cv2.RETR_CCOMP, "tree": cv2.RETR_TREE}
approxes = {"none": cv2.CHAIN_APPROX_NONE, "simple": cv2.CHAIN_APPROX_SIMPLE}
out = []
for case in cases:
    img = np.array(case["data"], dtype=np.uint8).reshape(case["height"], case["width"])
    found, hierarchy = cv2.findContours(img, modes[case["mode"]], approxes[case["approx"]])
    entry = {"contours": [c.reshape(-1, 2).tolist() for c in found], "hierarchy": [] if hierarchy is None else hierarchy[0].tolist(), "measures": []}
    for c in found:
        length = cv2.arcLength(c, True)
        m = cv2.moments(c)
        entry["measures"].append({
            "area": cv2.contourArea(c), "length": length, "open": cv2.arcLength(c, False), "box": list(cv2.boundingRect(c)),
            "centroid": [m["m10"] / m["m00"], m["m01"] / m["m00"]] if m["m00"] != 0 else None,
            "hull": cv2.contourArea(cv2.convexHull(c)),
            "poly": {str(e): cv2.approxPolyDP(c, e, True).reshape(-1, 2).tolist() for e in case["eps"]},
            "polyOpen": cv2.approxPolyDP(c, 1.5, False).reshape(-1, 2).tolist(),
        })
    canvas = np.zeros_like(img)
    cv2.drawContours(canvas, found, -1, 255, 1)
    entry["drawn"] = canvas.reshape(-1).tolist()
    # Simplified outlines have slanted sides of any steepness, the harder thing to draw.
    slanted = np.zeros_like(img)
    cv2.drawContours(slanted, [cv2.approxPolyDP(c, 3, True) for c in found], -1, 255, 1)
    entry["drawnSimplified"] = slanted.reshape(-1).tolist()
    out.append(entry)
print(json.dumps(out))
`;

interface Theirs {
  contours: [number, number][][];
  hierarchy: number[][];
  measures: { area: number; length: number; open: number; box: number[]; centroid: [number, number] | null; hull: number; poly: Record<string, [number, number][]>; polyOpen: [number, number][] }[];
  drawn: number[];
  drawnSimplified: number[];
}

describe.skipIf(!ENABLED)("contours against cv2 on random pictures", { timeout: 240_000 }, () => {
  const EPS = [0.8, 1.5, 3, 6];
  const cases: { image: Raster; mode: ContourMode; approx: ContourApprox }[] = [];
  for (let i = 0; i < 400; i++) cases.push({ image: picture(i % 3), mode: MODES[i % 4], approx: APPROXES[Math.floor(i / 4) % 2] });

  let theirs: Theirs[] = [];
  const run = () => {
    if (theirs.length) return theirs;
    const input = JSON.stringify(cases.map((c) => ({ width: c.image.width, height: c.image.height, data: Array.from(c.image.data), mode: c.mode, approx: c.approx, eps: EPS })));
    const result = spawnSync("python", ["-I", "-c", HARNESS], { input, encoding: "utf8", maxBuffer: 1 << 28 });
    if (result.status !== 0) throw new Error(result.stderr);
    theirs = JSON.parse(result.stdout);
    return theirs;
  };

  const label = (i: number) => `case ${i} (${cases[i].mode}, ${cases[i].approx}, ${cases[i].image.width}×${cases[i].image.height})`;

  it("finds the same outlines, point for point, in the same order, with the same hierarchy", () => {
    run().forEach((expected, i) => {
      const found = findContours(cases[i].image, cases[i].mode, cases[i].approx);
      expect(found.contours.map((c) => c.points), label(i)).toEqual(expected.contours);
      expect(found.hierarchy, label(i)).toEqual(expected.hierarchy);
    });
  });

  it("measures each outline as cv2 does", () => {
    let checked = 0;
    run().forEach((expected, i) => {
      expected.contours.forEach((points, k) => {
        const m = expected.measures[k];
        const where = `${label(i)}, outline ${k}`;
        expect(contourArea(points), where).toBeCloseTo(m.area, 6);
        expect(arcLength(points, true), where).toBeCloseTo(m.length, 3);
        expect(arcLength(points, false), where).toBeCloseTo(m.open, 3);
        const box = boundingRect(points);
        expect([box.x, box.y, box.width, box.height], where).toEqual(m.box);
        if (m.centroid) {
          const c = contourCentroid(points);
          expect(c.x, where).toBeCloseTo(m.centroid[0], 6);
          expect(c.y, where).toBeCloseTo(m.centroid[1], 6);
        }
        expect(contourArea(convexHull(points)), where).toBeCloseTo(m.hull, 6);
        for (const eps of EPS) expect(approxPolyDP(points, eps, true), `${where}, simplified within ${eps}`).toEqual(m.poly[String(eps)]);
        expect(approxPolyDP(points, 1.5, false), `${where}, open`).toEqual(m.polyOpen);
        checked++;
      });
    });
    expect(checked).toBeGreaterThan(1000);
  });

  it("draws the traced outlines as cv2.drawContours does", () => {
    run().forEach((expected, i) => {
      const found = findContours(cases[i].image, cases[i].mode, cases[i].approx);
      const drawn = drawContours(cases[i].image.width, cases[i].image.height, found.contours.map((c) => c.points));
      expect(Array.from(drawn.data), label(i)).toEqual(expected.drawn);
      const simplified = drawContours(cases[i].image.width, cases[i].image.height, found.contours.map((c) => approxPolyDP(c.points, 3, true)));
      expect(Array.from(simplified.data), `${label(i)}, simplified`).toEqual(expected.drawnSimplified);
    });
  });
});
