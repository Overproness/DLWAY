// Opt-in: the OpenCV code the Image Lab writes is run in a real Python (OpenCV, NumPy, scikit-image) on the test picture, and what it gives is compared with what the lab itself shows. A student copies
// that code; it must run, and it must do what the screen did. Skipped unless DLWAY_LIVE_PYTHON is set (and `python` has opencv-python, numpy and scikit-image).
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import ref from "../fixtures/vision/reference.json";
import { applyStack, fromRgb, toOpenCvPython, type VisionStep } from "../../lib/vision";

const ENABLED = !!process.env.DLWAY_LIVE_PYTHON;
const rgb = fromRgb(ref.width, ref.height, ref.rgb);

function runPython(steps: VisionStep[]): number[] {
  const code = toOpenCvPython(steps).join("\n");
  const harness = [
    "import json, sys",
    "payload = json.load(sys.stdin)",
    "import numpy as np",
    "img = np.array(payload['rgb'], dtype=np.uint8).reshape(payload['height'], payload['width'], 3)",
    "exec(compile(payload['code'], 'image-lab-code', 'exec'))",
    "print(json.dumps([int(v) for v in np.asarray(img).reshape(-1)]))",
  ].join("\n");
  const result = spawnSync("python", ["-I", "-c", harness], { input: JSON.stringify({ rgb: ref.rgb, width: ref.width, height: ref.height, code }), encoding: "utf8", maxBuffer: 1 << 26 });
  if (result.status !== 0) throw new Error(`The code did not run:\n${code}\n${result.stderr}`);
  return JSON.parse(result.stdout.trim().split("\n").pop()!);
}

/** The lab's picture as the numbers Python prints: one per pixel for grey, three per pixel for colour. */
function labPicture(steps: VisionStep[]): number[] {
  const out = applyStack(rgb, steps);
  if (out.channels === 1) return Array.from(out.data);
  const rgbOnly: number[] = [];
  for (let i = 0; i < out.data.length; i += 4) rgbOnly.push(out.data[i], out.data[i + 1], out.data[i + 2]);
  return rgbOnly;
}

const maxDifference = (a: number[], b: number[]) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);

describe.skipIf(!ENABLED)("the OpenCV code the Image Lab writes, run for real", () => {
  const cases: [string, VisionStep[], number][] = [
    ["grey, blur, Canny", [{ op: "grayscale" }, { op: "gaussian_blur", size: 5, sigma: 0 }, { op: "canny", low: 50, high: 150, l2: false, auto: false }], 0],
    ["CLAHE", [{ op: "grayscale" }, { op: "clahe", clipLimit: 2, tiles: 8 }], 0],
    ["edge-keeping blur on colour", [{ op: "bilateral", diameter: 9, sigmaColor: 60, sigmaSpace: 60 }], 1],
    ["local binary patterns", [{ op: "grayscale" }, { op: "lbp", points: 8, radius: 1, method: "uniform" }], 1],
    ["threshold and outlines", [{ op: "grayscale" }, { op: "threshold", mode: "otsu", value: 0 }, { op: "contours", mode: "all", minArea: 4, simplify: 0 }], 0],
    ["threshold and simplified outlines", [{ op: "grayscale" }, { op: "threshold", mode: "binary", value: 100 }, { op: "contours", mode: "external", minArea: 0, simplify: 2 }], 0],
  ];
  for (const [name, steps, tolerance] of cases) {
    it(`${name}: Python gives the lab's picture`, () => {
      const python = runPython(steps);
      const lab = labPicture(steps);
      expect(python).toHaveLength(lab.length);
      expect(maxDifference(python, lab)).toBeLessThanOrEqual(tolerance);
    });
  }

  it("Hough lines and circles: the code runs and draws what was found, as the lab does", () => {
    const lines: VisionStep[] = [{ op: "grayscale" }, { op: "canny", low: 50, high: 150, l2: false, auto: false }, { op: "hough_lines", threshold: 25, thetaDegrees: 1 }];
    const circles: VisionStep[] = [{ op: "grayscale" }, { op: "gaussian_blur", size: 5, sigma: 0 }, { op: "hough_circles", minDist: 10, cannyHigh: 100, accumulator: 15, minRadius: 5, maxRadius: 14 }];
    for (const steps of [lines, circles]) {
      const python = runPython(steps);
      const lab = labPicture(steps);
      expect(python).toHaveLength(lab.length);
      // Lines are drawn pixel by pixel in slightly different ways, so the two pictures are compared by how much white they hold.
      const pythonWhite = python.filter((v) => v === 255).length;
      const labWhite = lab.filter((v) => v === 255).length;
      expect(pythonWhite).toBeGreaterThan(0);
      expect(labWhite).toBeGreaterThan(0);
      expect(Math.abs(pythonWhite - labWhite) / Math.max(pythonWhite, labWhite)).toBeLessThan(0.5);
    }
  });
});
