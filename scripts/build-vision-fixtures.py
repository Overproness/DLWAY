"""Builds __tests__/fixtures/vision/reference.json: the outputs of OpenCV that lib/vision must match.

Run by hand (the output is committed, so the tests need no Python):

    python scripts/build-vision-fixtures.py

The test pictures are made here with fixed numbers, and the file carries them, so nothing depends on a random generator.
"""
import json
import pathlib
import sys

import cv2
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "__tests__" / "fixtures" / "vision" / "reference.json"

H, W = 40, 48
rng = np.random.RandomState(7)


def make_rgb():
    yy, xx = np.mgrid[0:H, 0:W]
    img = np.zeros((H, W, 3), dtype=np.float64)
    img[..., 0] = 40 + 3 * xx            # a horizontal ramp in red
    img[..., 1] = 60 + 2 * yy            # a vertical ramp in green
    img[..., 2] = 90
    img[8:22, 6:20] = (220, 200, 40)       # a bright rectangle
    cv2.circle(img, (34, 22), 9, (30, 60, 200), -1)   # a filled circle
    cv2.line(img, (2, 36), (45, 30), (250, 250, 250), 1)
    img[30:34, 4:9] = (10, 10, 10)
    img += rng.randn(H, W, 3) * 4
    return np.clip(np.round(img), 0, 255).astype(np.uint8)


rgb = make_rgb()
gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)


def flat(a):
    return np.asarray(a).reshape(-1).tolist()


out = {
    "versions": {"opencv": cv2.__version__, "numpy": np.__version__, "python": sys.version.split()[0]},
    "width": W,
    "height": H,
    "rgb": flat(rgb),
    "gray": flat(gray),
}

# Colour
hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
out["hsv"] = flat(hsv)
out["inrange"] = {"lo": [20, 100, 100], "hi": [40, 255, 255], "mask": flat(cv2.inRange(hsv, np.array([20, 100, 100]), np.array([40, 255, 255])))}

# Blur
out["blur"] = {
    "box3": flat(cv2.blur(gray, (3, 3))),
    "box5": flat(cv2.blur(gray, (5, 5))),
    "gauss5": flat(cv2.GaussianBlur(gray, (5, 5), 0)),
    "gauss7": flat(cv2.GaussianBlur(gray, (7, 7), 0)),
    "gauss9": flat(cv2.GaussianBlur(gray, (9, 9), 0)),
    "gauss5_s1_5": flat(cv2.GaussianBlur(gray, (5, 5), 1.5)),
    "median3": flat(cv2.medianBlur(gray, 3)),
    "median5": flat(cv2.medianBlur(gray, 5)),
}
out["gaussianKernels"] = {str(k): flat(cv2.getGaussianKernel(k, 0, cv2.CV_64F)) for k in (3, 5, 7, 9, 11)}

# Gradients (float output so nothing is clipped)
out["gradients"] = {
    "sobel_dx3": flat(cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)),
    "sobel_dy3": flat(cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)),
    "scharr_dx": flat(cv2.Scharr(gray, cv2.CV_32F, 1, 0)),
    "scharr_dy": flat(cv2.Scharr(gray, cv2.CV_32F, 0, 1)),
    "laplacian": flat(cv2.Laplacian(gray, cv2.CV_32F, ksize=1)),
    "sobel_dx5": flat(cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=5)),
}

# Canny
out["canny"] = {
    "50_150": flat(cv2.Canny(gray, 50, 150)),
    "50_150_l2": flat(cv2.Canny(gray, 50, 150, L2gradient=True)),
    "30_90": flat(cv2.Canny(gray, 30, 90)),
    "100_200": flat(cv2.Canny(gray, 100, 200)),
}

# Thresholds
otsu_t, otsu = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
out["threshold"] = {
    "binary_100": flat(cv2.threshold(gray, 100, 255, cv2.THRESH_BINARY)[1]),
    "binary_inv_100": flat(cv2.threshold(gray, 100, 255, cv2.THRESH_BINARY_INV)[1]),
    "trunc_100": flat(cv2.threshold(gray, 100, 255, cv2.THRESH_TRUNC)[1]),
    "tozero_100": flat(cv2.threshold(gray, 100, 255, cv2.THRESH_TOZERO)[1]),
    "otsu_value": float(otsu_t),
    "otsu": flat(otsu),
    "adaptive_mean_11_2": flat(cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY, 11, 2)),
    "adaptive_gauss_11_2": flat(cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 11, 2)),
    "adaptive_mean_inv_7_5": flat(cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, 7, 5)),
}

# Morphology, on a binary picture
binary = otsu
kernels = {
    "rect3": cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3)),
    "ellipse5": cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)),
    "cross3": cv2.getStructuringElement(cv2.MORPH_CROSS, (3, 3)),
    "rect5x3": cv2.getStructuringElement(cv2.MORPH_RECT, (5, 3)),
}
out["kernels"] = {name: {"rows": int(k.shape[0]), "cols": int(k.shape[1]), "data": flat(k)} for name, k in kernels.items()}
morph = {}
for name, k in kernels.items():
    morph[f"erode_{name}"] = flat(cv2.erode(binary, k))
    morph[f"dilate_{name}"] = flat(cv2.dilate(binary, k))
for name in ("rect3", "ellipse5"):
    k = kernels[name]
    morph[f"open_{name}"] = flat(cv2.morphologyEx(binary, cv2.MORPH_OPEN, k))
    morph[f"close_{name}"] = flat(cv2.morphologyEx(binary, cv2.MORPH_CLOSE, k))
    morph[f"gradient_{name}"] = flat(cv2.morphologyEx(gray, cv2.MORPH_GRADIENT, k))
    morph[f"tophat_{name}"] = flat(cv2.morphologyEx(gray, cv2.MORPH_TOPHAT, k))
    morph[f"blackhat_{name}"] = flat(cv2.morphologyEx(gray, cv2.MORPH_BLACKHAT, k))
morph["erode_rect3_x2"] = flat(cv2.erode(binary, kernels["rect3"], iterations=2))
morph["dilate_ellipse5_gray"] = flat(cv2.dilate(gray, kernels["ellipse5"]))
out["morphology"] = morph
out["binary"] = flat(binary)

# Histogram
out["histogram"] = {"counts": flat(cv2.calcHist([gray], [0], None, [256], [0, 256])), "equalized": flat(cv2.equalizeHist(gray))}

# Edge-keeping blur and local contrast (CLAHE): single-precision in OpenCV, so the tests allow one grey level.
out["bilateral"] = {
    # d = 5 is left out on purpose: the wheel's own fast path for that size truncates where the general code rounds, so cv2 itself gives two answers.
    "gray_d9": flat(cv2.bilateralFilter(gray, 9, 75, 75)),
    "gray_d11": flat(cv2.bilateralFilter(gray, 11, 40, 40)),
    "gray_auto": flat(cv2.bilateralFilter(gray, 0, 40, 2.0)),
    "gray_narrow": flat(cv2.bilateralFilter(gray, 7, 10, 3)),
    "rgb_d7": flat(cv2.bilateralFilter(rgb, 7, 60, 60)),
    "rgb_d9": flat(cv2.bilateralFilter(rgb, 9, 25, 25)),
}
clahe = {}
for key, clip, tiles in (("c2_t8", 2.0, 8), ("c4_t4", 4.0, 4), ("c1_t7", 1.0, 7), ("c40_t2", 40.0, 2), ("c3_t1", 3.0, 1), ("c2_t5", 2.0, 5)):
    clahe[key] = flat(cv2.createCLAHE(clipLimit=clip, tileGridSize=(tiles, tiles)).apply(gray))
out["clahe"] = clahe

# Texture and shape descriptors (scikit-image) and lines and circles (OpenCV)
from skimage.feature import hog as sk_hog, local_binary_pattern as sk_lbp
out["lbp"] = {
    "default_8_1": flat(sk_lbp(gray, 8, 1, "default")),
    "ror_8_1": flat(sk_lbp(gray, 8, 1, "ror")),
    "uniform_8_1": flat(sk_lbp(gray, 8, 1, "uniform")),
    "uniform_16_2": flat(sk_lbp(gray, 16, 2, "uniform")),
    "default_4_1": flat(sk_lbp(gray, 4, 1, "default")),
}
out["hog"] = {
    "o9_c8_b2": [float(v) for v in sk_hog(gray, orientations=9, pixels_per_cell=(8, 8), cells_per_block=(2, 2), block_norm="L2-Hys", feature_vector=True)],
    "o9_c8_b1": [float(v) for v in sk_hog(gray, orientations=9, pixels_per_cell=(8, 8), cells_per_block=(1, 1), block_norm="L2-Hys", feature_vector=True)],
    "o6_c10_b2": [float(v) for v in sk_hog(gray, orientations=6, pixels_per_cell=(10, 10), cells_per_block=(2, 2), block_norm="L2-Hys", feature_vector=True)],
}
edges = cv2.Canny(gray, 50, 150)
hough = {}
for key, rho, theta, thr in (("r1_t1_40", 1, np.pi / 180, 40), ("r1_t1_25", 1, np.pi / 180, 25), ("r2_t2_20", 2, 2 * np.pi / 180, 20)):
    lines = cv2.HoughLines(edges, rho, theta, thr)
    hough[key] = [] if lines is None else [[float(l[0][0]), float(l[0][1])] for l in lines]
out["houghLines"] = hough
out["edges"] = flat(edges)

# Circles: a picture of two circles with a little noise, and what cv2.HoughCircles finds in it
circ = np.zeros((100, 120), dtype=np.uint8)
cv2.circle(circ, (30, 34), 14, 255, 2)
cv2.circle(circ, (82, 62), 22, 255, 2)
cv2.circle(circ, (60, 20), 8, 200, -1)
circ = np.clip(circ.astype(np.int16) + np.random.RandomState(3).randint(-6, 7, circ.shape), 0, 255).astype(np.uint8)
blurred_circ = cv2.GaussianBlur(circ, (5, 5), 0)
found = cv2.HoughCircles(blurred_circ, cv2.HOUGH_GRADIENT, dp=1, minDist=20, param1=100, param2=20, minRadius=5, maxRadius=30)
out["houghCircles"] = {
    "width": 120, "height": 100, "picture": flat(blurred_circ),
    "options": {"dp": 1, "minDist": 20, "cannyHigh": 100, "accumulatorThreshold": 20, "minRadius": 5, "maxRadius": 30},
    "circles": [] if found is None else [[float(c[0]), float(c[1]), float(c[2])] for c in found[0]],
}

# Connected components
comps = {}
for connectivity in (8, 4):
    n, labels, stats, centroids = cv2.connectedComponentsWithStats(binary, connectivity=connectivity)
    comps[str(connectivity)] = {
        "count": int(n),
        "stats": [[int(v) for v in row] for row in stats],   # left, top, width, height, area
        "centroids": [[float(v) for v in row] for row in centroids],
        "labels": flat(labels),
    }
out["components"] = comps

# Contours: shapes with holes, a ring inside a hole, a line, a speck and a shape touching the edge
shapes = np.zeros((40, 48), dtype=np.uint8)
cv2.rectangle(shapes, (3, 3), (22, 22), 255, -1)
cv2.rectangle(shapes, (7, 7), (18, 18), 0, -1)
cv2.rectangle(shapes, (10, 10), (15, 15), 255, -1)
cv2.circle(shapes, (35, 12), 9, 255, -1)
cv2.fillPoly(shapes, [np.array([[6, 38], [16, 26], [26, 38]])], 255)
cv2.line(shapes, (30, 28), (45, 36), 255, 1)
shapes[1, 46] = 255
shapes[30:40, 0:3] = 255
retrieval = {"external": cv2.RETR_EXTERNAL, "list": cv2.RETR_LIST, "ccomp": cv2.RETR_CCOMP, "tree": cv2.RETR_TREE}
keeping = {"none": cv2.CHAIN_APPROX_NONE, "simple": cv2.CHAIN_APPROX_SIMPLE}
contours = {"width": 48, "height": 40, "picture": flat(shapes), "results": {}, "measures": []}
for mode, retrieve in retrieval.items():
    for approx, keep in keeping.items():
        found, hierarchy = cv2.findContours(shapes, retrieve, keep)
        contours["results"][f"{mode}_{approx}"] = {"contours": [c.reshape(-1, 2).tolist() for c in found], "hierarchy": hierarchy[0].tolist()}
found, _ = cv2.findContours(shapes, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
for c in found:
    length = cv2.arcLength(c, True)
    area = cv2.contourArea(c)
    hull = cv2.contourArea(cv2.convexHull(c))
    contours["measures"].append({
        "points": c.reshape(-1, 2).tolist(), "area": area, "length": length, "box": list(cv2.boundingRect(c)), "hull": hull,
        "corners": len(cv2.approxPolyDP(c, 0.02 * length, True)),
        "poly3": cv2.approxPolyDP(c, 3, True).reshape(-1, 2).tolist(),
    })
canvas = np.zeros_like(shapes)
cv2.drawContours(canvas, found, -1, 255, 1)
contours["drawn"] = flat(canvas)
out["contours"] = contours

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
print(f"wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size / 1024:.0f} KB)")
