/* ------------------------------------------------------------------
   "The Forward Pass" — the landing page's WebGL corridor
   (ported from design/3d-scroll-prototype/script.js).

   One fixed world the camera flies through: a portal, a cloud of raw
   data, a structured lattice, the layers of a network, the training
   core, and deployment endpoints. The camera's position is a pure
   function of `stage` (0 = hero station … 6 = exit), so whatever drives
   the page — snapped scrolling, a scrollbar drag, an anchor jump — the
   flight follows.

   Loaded through a dynamic import so three.js stays out of the page's
   initial bundle.
   ------------------------------------------------------------------ */

import * as THREE from "three";
import { frameSubject, mixFraming, UNFRAMED, type Framing, type ProjectedSubject, type SceneLayout } from "./sceneFraming";

type OpacityKey = "dust" | "edge" | "frame" | "halo" | "pulse" | "ring" | "orbit";

interface Palette {
  /** Fallbacks for the --primary / --accent / --background tokens. */
  primary: string;
  accent: string;
  background: string;
  dim: string;
  /** Additive blending is dark-only: on a white page it blows every glow out to pure white. */
  additive: boolean;
  fogNear: number;
  fogFar: number;
  opacity: Record<OpacityKey, number>;
  emissive: number;
  hemiSky: number;
  hemiGround: number;
  hemi: number;
  key: number;
  fill: number;
}

const PALETTES: Record<"dark" | "light", Palette> = {
  dark: {
    primary: "hsl(252, 92%, 70%)",
    accent: "hsl(292, 84%, 70%)",
    background: "hsl(240, 10%, 4%)",
    dim: "hsl(240, 8%, 34%)",
    additive: true,
    fogNear: 14,
    fogFar: 84,
    opacity: { dust: 0.5, edge: 0.3, frame: 0.28, halo: 0.5, pulse: 0.95, ring: 0.55, orbit: 0.6 },
    emissive: 0.75,
    hemiSky: 0xffffff,
    hemiGround: 0x0a0a12,
    hemi: 0.6,
    key: 1.25,
    fill: 0.5,
  },
  light: {
    primary: "hsl(252, 78%, 56%)",
    accent: "hsl(292, 70%, 52%)",
    background: "hsl(0, 0%, 100%)",
    dim: "hsl(240, 8%, 72%)",
    additive: false,
    fogNear: 16,
    fogFar: 92,
    opacity: { dust: 0.26, edge: 0.22, frame: 0.2, halo: 0.22, pulse: 0.85, ring: 0.4, orbit: 0.45 },
    emissive: 0.16,
    hemiSky: 0xffffff,
    hemiGround: 0xc9c9d6,
    hemi: 1.15,
    key: 1.0,
    fill: 0.3,
  },
};

// The prototype was tuned on three r128's legacy lighting, which scaled
// punctual/hemisphere light by PI internally. r155+ lights are physically
// based, so the same intensities need that factor applied by hand.
const LIGHT_SCALE = Math.PI;

/* One station per chapter plus the exit station. The camera rests at
   station i while chapter i is on screen. */
// Ingest rests beyond the portal's last ring; the other chapters keep their original stations.
const STATION_Z = [14, -32, -62, -96, -172, -206, -246];
const STATION_X = [-1.6, -1.8, 2.0, -2.0, 2.2, -1.6, 0];
const STATION_Y = [0.3, -0.5, 0.6, -0.6, 0.5, -0.3, 0];
export const EXIT_STAGE = STATION_Z.length - 1;
/** The camera looks this far down the corridor, turned toward its centre line by this much of its offset from it. */
const LOOK_AHEAD = 26;
const LOOK_FOLLOW = 0.3;
const FOV = 46;

const LAYER_Z = [-100, -113, -126, -139, -150, -160];
const LAYER_COUNTS = [35, 48, 48, 35, 20, 9];
const LAYER_HW = [5.5, 5.5, 5.2, 4.6, 3.6, 2.4];
const LAYER_HH = [3.6, 3.6, 3.4, 3.0, 2.4, 1.6];

const CORE_Z = -186;
const HUB_Z = -212;
const ENDPOINT_Z = -226;
const SEED = 20260819;

/* What each chapter's copy has to leave clear: the dense or bright part of its stop, as a
   camera-facing ellipse (centre, half-width and half-height in world units). Thin lines, dust
   and the nodes the camera is flying past may still cross the copy, as they do on a wide screen. */
const SUBJECTS: { at: [number, number, number]; rx: number; ry: number }[] = [
  { at: [0, 0, 2], rx: 4, ry: 4 }, // the portal's mouth
  { at: [0, 0, -56], rx: 9.3, ry: 5.3 }, // the lattice ahead
  { at: [0, 0, LAYER_Z[0]], rx: 6.6, ry: 4.7 }, // the network, seen through the lattice
  { at: [0, 0, LAYER_Z[1]], rx: 5.8, ry: 3.9 }, // the original tangled network, beyond the foreground layer
  { at: [0, 0, CORE_Z], rx: 4.6, ry: 4.6 }, // the training core inside its rings
  { at: [0, 0, HUB_Z], rx: 0.9, ry: 0.9 }, // the trained model at the hub
];
/** How much of the flight between two stations keeps each station's framing before easing to the next. */
const FRAMING_HOLD = 0.15;

/* Render cost here is almost all pixels: a full-viewport canvas of translucent sprites. On a
   high-density screen that is four times the work of a standard one, and where the browser
   composites in software (Firefox does on a fair share of laptops) every frame's canvas is
   copied back off the GPU as well. So the drawing buffer shrinks, a step at a time, whenever
   frames stop arriving on time. It never grows back: a scene that flickers between two sizes
   looks worse than one that stays slightly soft. */
const MAX_PIXEL_RATIO = 2;
const MIN_PIXEL_RATIO = 0.75;
const QUALITY_STEPS = [1, 0.82, 0.67, 0.55, 0.45];
/** A frame slower than this missed the beat on any display of 50Hz or more. */
const SLOW_FRAME_MS = 21;
const GOVERNOR_WINDOW_MS = 700;
const GOVERNOR_MIN_FRAMES = 12;
/** Shader compilation and hydration make the first frames slow on every machine. */
const GOVERNOR_WARMUP_MS = 1500;
/** A gap this long is a hidden tab or a stalled page, not a slow renderer. */
const GOVERNOR_STALL_MS = 250;
const GOVERNOR_SETTLE_MS = 300;

interface Tint {
  /** Position along the primary → accent ramp. */
  t: number;
  /** How far the color is pulled toward the neutral dim tone. */
  mix?: number;
}
interface PointItem extends Tint {
  p: THREE.Vector3;
}
interface NodeItem extends PointItem {
  s?: number;
}
interface Segment {
  a: THREE.Vector3;
  b: THREE.Vector3;
  ta: number;
  tb: number;
  mix?: number;
}

export interface ForwardPassScene {
  setTheme(dark: boolean): void;
  resize(width: number, height: number): void;
  /** Frames each chapter's stop clear of its copy; null frames every stop as on a wide screen. */
  setLayout(layout: SceneLayout | null): void;
  /** Draws one frame. `animate: false` holds every idle animation still (reduced motion). */
  frame(stage: number, dt: number, pointer: { x: number; y: number }, animate: boolean): void;
  dispose(): void;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (t: number) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/** Park–Miller PRNG so every layout is identical across reloads. */
function makeRng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/** Uniform Catmull-Rom through the stations: exact at every station, no kink when flying past one. */
function stationCurve(values: number[], i: number, t: number) {
  const n = values.length;
  const at = (k: number) => (k < 0 ? 2 * values[0] - values[1] : k >= n ? 2 * values[n - 1] - values[n - 2] : values[k]);
  const p0 = at(i - 1);
  const p1 = at(i);
  const p2 = at(i + 1);
  const p3 = at(i + 2);
  const t2 = t * t;
  return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - 3 * p2 + p3) * t2 * t);
}

/** Reads an `H S% L%` token; three's CSS parser only understands the comma form. */
function readToken(name: string, fallback: string) {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const parts = raw.split(/\s+/);
  return parts.length === 3 ? `hsl(${parts[0]}, ${parts[1]}, ${parts[2]})` : fallback;
}

function makeGlowTexture() {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.18, "rgba(255,255,255,0.82)");
  g.addColorStop(0.45, "rgba(255,255,255,0.2)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/** Mounts the scene's canvas into `container`; returns null when WebGL is unavailable. */
export function createForwardPassScene(container: HTMLElement, dark: boolean): ForwardPassScene | null {
  // Firefox always resolves a real 4x multisample buffer, which on a dense screen costs more
  // than everything else in the frame put together (61 → 98 fps at 4K on an integrated GPU).
  // At that density the extra pixels already do the smoothing.
  const gecko = /\bGecko\/\d/.test(navigator.userAgent);
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: !(gecko && window.devicePixelRatio >= 1.5),
      alpha: true,
      // Straight alpha so translucent glow composites over the real page background in both themes.
      premultipliedAlpha: false,
      powerPreference: "low-power",
    });
  } catch {
    return null;
  }
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 260);
  scene.fog = new THREE.Fog(0x000000, 14, 84);
  const fog = scene.fog as THREE.Fog;

  const PRIMARY = new THREE.Color();
  const ACCENT = new THREE.Color();
  const DIM = new THREE.Color();
  const WHITE = new THREE.Color(1, 1, 1);
  const scratch = new THREE.Color();

  const hemi = new THREE.HemisphereLight(0xffffff, 0x0a0a12, 0.6 * LIGHT_SCALE);
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.25 * LIGHT_SCALE);
  keyLight.position.set(4, 5, 6);
  const fillLight = new THREE.DirectionalLight(0xffffff, 0.5 * LIGHT_SCALE);
  fillLight.position.set(-5, -3, -4);
  scene.add(hemi, keyLight, fillLight);

  /* Materials register the opacity key they read and geometry registers a
     repaint closure, so a theme flip recolors the world without rebuilding it. */
  const themedMats: { mat: THREE.Material; key: OpacityKey; additive: boolean }[] = [];
  const repaints: (() => void)[] = [];
  const nodeMaterials: THREE.MeshStandardMaterial[] = [];
  const disposables: { dispose(): void }[] = [];
  /* Sprite sizes are scaled by distance alone, not by the projection, so a framing that zooms
     the view out (frameView) has to shrink them by hand. */
  const sprites: { mat: THREE.PointsMaterial; size: number }[] = [];

  function track<T extends { dispose(): void }>(resource: T): T {
    disposables.push(resource);
    return resource;
  }

  function sprite(mat: THREE.PointsMaterial): THREE.PointsMaterial {
    sprites.push({ mat, size: mat.size });
    return mat;
  }

  function themeMat<T extends THREE.Material>(mat: T, key: OpacityKey, additive = true): T {
    themedMats.push({ mat, key, additive });
    return track(mat);
  }

  function rampColor(t: number, mix: number, out = scratch) {
    out.copy(PRIMARY).lerp(ACCENT, clamp(t, 0, 1));
    if (mix > 0) out.lerp(DIM, mix);
    return out;
  }

  const GLOW = track(makeGlowTexture());

  /* ---------------- generic builders ---------------- */

  function buildPoints(items: PointItem[], size: number, key: OpacityKey, parent: THREE.Object3D = scene) {
    const n = items.length;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    items.forEach((item, i) => pos.set([item.p.x, item.p.y, item.p.z], i * 3));
    const geo = track(new THREE.BufferGeometry());
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const colAttr = new THREE.BufferAttribute(col, 3);
    geo.setAttribute("color", colAttr);

    const mat = sprite(
      themeMat(
        new THREE.PointsMaterial({ size, map: GLOW, vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true }),
        key,
      ),
    );
    repaints.push(() => {
      items.forEach((item, i) => {
        const c = rampColor(item.t, item.mix ?? 0);
        col.set([c.r, c.g, c.b], i * 3);
      });
      colAttr.needsUpdate = true;
    });

    const obj = new THREE.Points(geo, mat);
    parent.add(obj);
    return obj;
  }

  function buildLines(segments: Segment[], key: OpacityKey) {
    const n = segments.length;
    const pos = new Float32Array(n * 6);
    const col = new Float32Array(n * 6);
    segments.forEach((s, i) => pos.set([s.a.x, s.a.y, s.a.z, s.b.x, s.b.y, s.b.z], i * 6));
    const geo = track(new THREE.BufferGeometry());
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const colAttr = new THREE.BufferAttribute(col, 3);
    geo.setAttribute("color", colAttr);

    const mat = themeMat(new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }), key);
    repaints.push(() => {
      segments.forEach((s, i) => {
        const ca = rampColor(s.ta, s.mix ?? 0);
        col.set([ca.r, ca.g, ca.b], i * 6);
        const cb = rampColor(s.tb, s.mix ?? 0);
        col.set([cb.r, cb.g, cb.b], i * 6 + 3);
      });
      colAttr.needsUpdate = true;
    });

    scene.add(new THREE.LineSegments(geo, mat));
  }

  /** Lit instanced spheres — real shading and occlusion as the camera passes. */
  function buildNodes(items: NodeItem[], radius: number, detail = 1) {
    const geo = track(new THREE.IcosahedronGeometry(radius, detail));
    const mat = track(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.1 }));
    nodeMaterials.push(mat);

    const mesh = track(new THREE.InstancedMesh(geo, mat, items.length));
    const dummy = new THREE.Object3D();
    items.forEach((item, i) => {
      dummy.position.copy(item.p);
      const s = item.s ?? 1;
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    repaints.push(() => {
      items.forEach((item, i) => mesh.setColorAt(i, rampColor(item.t, item.mix ?? 0)));
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    });

    scene.add(mesh);
  }

  /* ==================================================================
     WORLD
     ================================================================== */

  const rng = makeRng(SEED);
  const pulseSegments: Segment[] = [];

  // Ambient dust: the thing that actually sells forward motion.
  {
    const items: PointItem[] = [];
    for (let i = 0; i < 1700; i++) {
      const a = rng() * Math.PI * 2;
      const r = 3 + rng() * 20;
      items.push({ p: new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r * 0.62, 24 - rng() * 296), t: rng(), mix: 0.45 + rng() * 0.4 });
    }
    buildPoints(items, 0.13, "dust");
  }

  // 00 portal: a helical tunnel of nodes you are about to enter.
  {
    const rings = 10;
    const per = 18;
    const radius = 3.7;
    const grid: NodeItem[][] = [];
    for (let i = 0; i < rings; i++) {
      const z = 2 - i * 2.8;
      const twist = i * 0.16;
      const row: NodeItem[] = [];
      for (let j = 0; j < per; j++) {
        const a = twist + (j / per) * Math.PI * 2;
        row.push({ p: new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius, z), t: i / (rings - 1), mix: 0, s: 0.85 + rng() * 0.5 });
      }
      grid.push(row);
    }
    const flat: NodeItem[] = [];
    const segments: Segment[] = [];
    for (let ri = 0; ri < rings; ri++) {
      for (let ci = 0; ci < per; ci++) {
        const node = grid[ri][ci];
        flat.push(node);
        segments.push({ a: node.p, b: grid[ri][(ci + 1) % per].p, ta: node.t, tb: node.t, mix: 0.15 });
        if (ri < rings - 1) segments.push({ a: node.p, b: grid[ri + 1][ci].p, ta: node.t, tb: grid[ri + 1][ci].t, mix: 0.15 });
      }
    }
    buildLines(segments, "edge");
    buildNodes(flat, 0.1);
    buildPoints(flat, 0.62, "halo");
  }

  // 01 raw data: unstructured, unlabeled, scattered.
  {
    const big: PointItem[] = [];
    const small: PointItem[] = [];
    for (let i = 0; i < 1250; i++) {
      const a = rng() * Math.PI * 2;
      const r = 14 * Math.pow(rng(), 0.65);
      const item: PointItem = {
        p: new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r * 0.72, -16 - rng() * 36),
        t: rng(),
        // Most points read as "unlabeled" grey; a minority carry brand color.
        mix: rng() < 0.42 ? 0 : 0.55 + rng() * 0.35,
      };
      (i % 7 === 0 ? big : small).push(item);
    }
    buildPoints(small, 0.2, "dust");
    buildPoints(big, 0.5, "halo");
  }

  // 02 lattice: the same volume, now on a grid.
  {
    const cols = 6;
    const rows = 4;
    const slices = 8;
    const hw = 9;
    const hh = 5;
    const nodes: NodeItem[] = [];
    const grid: NodeItem[][][] = [];
    for (let s = 0; s < slices; s++) {
      const z = lerp(-56, -84, s / (slices - 1));
      const plane: NodeItem[][] = [];
      for (let y = 0; y < rows; y++) {
        const line: NodeItem[] = [];
        for (let x = 0; x < cols; x++) {
          const lit = rng() < 0.18;
          const item: NodeItem = {
            p: new THREE.Vector3(lerp(-hw, hw, x / (cols - 1)), lerp(-hh, hh, y / (rows - 1)), z),
            t: s / (slices - 1),
            mix: lit ? 0 : 0.72,
            s: lit ? 1.5 : 0.9,
          };
          line.push(item);
          nodes.push(item);
        }
        plane.push(line);
      }
      grid.push(plane);
    }
    const link = (a: NodeItem, b: NodeItem): Segment => ({ a: a.p, b: b.p, ta: a.t, tb: b.t, mix: 0.6 });
    const segments: Segment[] = [];
    for (let si = 0; si < slices; si++) {
      for (let yi = 0; yi < rows; yi++) {
        for (let xi = 0; xi < cols; xi++) {
          if (xi < cols - 1) segments.push(link(grid[si][yi][xi], grid[si][yi][xi + 1]));
          if (yi < rows - 1) segments.push(link(grid[si][yi][xi], grid[si][yi + 1][xi]));
        }
      }
    }
    buildLines(segments, "edge");
    buildNodes(nodes, 0.09);
  }

  // 03 the network: organic, loosely layered clusters you physically fly through.
  {
    const layers: NodeItem[][] = [];
    const allNodes: NodeItem[] = [];
    const scatter = makeRng(SEED + 303);
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    LAYER_Z.forEach((layerZ, li) => {
      const count = LAYER_COUNTS[li];
      const t = li / (LAYER_Z.length - 1);
      const layer: NodeItem[] = [];
      for (let n = 0; n < count; n++) {
        // Even coverage without rows or columns; jitter breaks the spiral's regularity.
        const angle = n * goldenAngle + li * 0.65 + (scatter() - 0.5) * 1.2;
        const radius = Math.sqrt((n + 0.5) / count) * (0.8 + scatter() * 0.2);
        const depth = li === 0 ? -scatter() * 3 : (scatter() - 0.5) * 4;
        const item: NodeItem = {
          p: new THREE.Vector3(
            Math.cos(angle) * radius * LAYER_HW[li],
            Math.sin(angle) * radius * LAYER_HH[li],
            layerZ + depth + (rng() - 0.5) * 0.5,
          ),
          t,
          mix: 0,
          s: (li === 0 ? 0.55 : 0.8) + rng() * 0.45,
        };
        layer.push(item);
        allNodes.push(item);
      }
      layers.push(layer);
    });

    const segments: Segment[] = [];
    for (let i = 0; i < layers.length - 1; i++) {
      const next = layers[i + 1];
      for (const [nodeIndex, node] of layers[i].entries()) {
        const connected = new Set<NodeItem>();
        for (let k = 0; k < 3; k++) {
          const target = next[Math.floor(rng() * next.length)];
          const seg: Segment = { a: node.p, b: target.p, ta: node.t, tb: target.t, mix: 0.1 };
          const pulsing = rng() < 0.05;
          // Keep the original random wiring, with one fewer link on alternate nodes.
          // Consume the same random values so the rest of the original world stays identical.
          if ((k < 2 || nodeIndex % 2 === 0) && !connected.has(target)) {
            connected.add(target);
            segments.push(seg);
            if (pulsing) pulseSegments.push(seg);
          }
        }
      }
    }
    buildLines(segments, "edge");

    buildNodes(allNodes, 0.13, 2);
    buildPoints(allNodes, 0.7, "halo");
  }

  // 04 the training core.
  const coreGroup = new THREE.Group();
  const coreRings: { mesh: THREE.Mesh; spin: number }[] = [];
  coreGroup.position.set(0, 0, CORE_Z);
  scene.add(coreGroup);

  const coreMat = track(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.2, transparent: true, opacity: 0.9 }));
  nodeMaterials.push(coreMat);
  const coreMesh = new THREE.Mesh(track(new THREE.IcosahedronGeometry(1.7, 1)), coreMat);
  coreGroup.add(coreMesh);

  const wireMat = themeMat(new THREE.LineBasicMaterial({ transparent: true, depthWrite: false }), "ring");
  const wireSource = new THREE.IcosahedronGeometry(2.05, 1);
  const coreWire = new THREE.LineSegments(track(new THREE.EdgesGeometry(wireSource)), wireMat);
  wireSource.dispose();
  coreGroup.add(coreWire);
  repaints.push(() => {
    wireMat.color.copy(rampColor(0.35, 0));
  });

  const ringAxes: [number, number, number][] = [[0, 0, 0], [Math.PI / 2.2, 0.4, 0], [0.5, Math.PI / 2.4, 0.9]];
  ringAxes.forEach((axis, i) => {
    const ringMat = themeMat(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), "ring");
    const tone = 0.4 + i * 0.28;
    repaints.push(() => {
      ringMat.color.copy(rampColor(tone, 0));
    });
    const ring = new THREE.Mesh(track(new THREE.TorusGeometry(3.0 + i * 1.25, 0.035, 6, 120)), ringMat);
    ring.rotation.set(...axis);
    coreRings.push({ mesh: ring, spin: 0.18 - i * 0.055 });
    coreGroup.add(ring);
  });

  const orbitItems: PointItem[] = [];
  for (let o = 0; o < 90; o++) {
    const a = rng() * Math.PI * 2;
    const b = Math.acos(2 * rng() - 1);
    const rr = 2.4 + rng() * 3.8;
    orbitItems.push({
      p: new THREE.Vector3(rr * Math.sin(b) * Math.cos(a), rr * Math.sin(b) * Math.sin(a), rr * Math.cos(b) * 0.5),
      t: 0.45 + rng() * 0.55,
      mix: 0,
    });
  }
  const orbit = buildPoints(orbitItems, 0.42, "orbit", coreGroup);

  const haloMat = sprite(
    themeMat(new THREE.PointsMaterial({ size: 6, map: GLOW, transparent: true, depthWrite: false, sizeAttenuation: true }), "halo"),
  );
  repaints.push(() => {
    haloMat.color.copy(rampColor(0.5, 0));
  });
  const haloGeo = track(new THREE.BufferGeometry());
  haloGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 3));
  coreGroup.add(new THREE.Points(haloGeo, haloMat));

  // 05 deployment: the trained core broadcasts packets along branching export routes.
  const exportRoutes: { curve: THREE.CubicBezierCurve3; tone: number }[] = [];
  const exportShell = new THREE.Group();
  exportShell.position.set(0, 0, HUB_Z);
  scene.add(exportShell);
  {
    const hub: NodeItem = { p: new THREE.Vector3(0, 0, HUB_Z), t: 0.55, mix: 0, s: 1.9 };
    const nodes: NodeItem[] = [hub];
    const segments: Segment[] = [];
    function route(a: THREE.Vector3, b: THREE.Vector3, ta: number, tb: number, bend: number) {
      const delta = b.clone().sub(a);
      const sideways = new THREE.Vector3(-delta.y, delta.x, 0).normalize().multiplyScalar(bend);
      const curve = new THREE.CubicBezierCurve3(
        a.clone(),
        a.clone().addScaledVector(delta, 0.28).add(sideways),
        a.clone().addScaledVector(delta, 0.72).add(sideways),
        b.clone(),
      );
      exportRoutes.push({ curve, tone: tb });
      const points = curve.getPoints(32);
      for (let j = 0; j < points.length - 1; j++) {
        segments.push({ a: points[j], b: points[j + 1], ta, tb, mix: 0.08 });
      }
    }
    const count = 9;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + 0.2;
      const r = 8.5;
      const end: NodeItem = {
        p: new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r * 0.7, ENDPOINT_Z + (rng() - 0.5) * 6),
        t: 0.75 + rng() * 0.25,
        mix: 0,
        s: 1.7,
      };
      nodes.push(end);
      route(hub.p, end.p, hub.t, end.t, i % 2 ? 1.8 : -1.8);

      for (let s = 0; s < 3; s++) {
        const sat: NodeItem = {
          p: new THREE.Vector3(end.p.x + (rng() - 0.5) * 5, end.p.y + (rng() - 0.5) * 4, end.p.z - 6 - rng() * 8),
          t: 0.85 + rng() * 0.15,
          mix: 0.25,
          s: 0.85,
        };
        nodes.push(sat);
        route(end.p, sat.p, end.t, sat.t, (s - 1) * 0.65);
      }
    }
    buildLines(segments, "edge");
    buildNodes(nodes, 0.16, 2);
    buildPoints(nodes, 0.95, "halo");

    // An open orbital shell makes the source read as a packaged, broadcasting model.
    for (let i = 0; i < 2; i++) {
      const mat = themeMat(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), "orbit");
      repaints.push(() => mat.color.copy(rampColor(0.35 + i * 0.45, 0)));
      const ring = new THREE.Mesh(track(new THREE.TorusGeometry(0.57 + i * 0.16, 0.008, 5, 100, Math.PI * 1.65)), mat);
      ring.rotation.set(0.7 + i * 0.9, i * 0.8, i * 1.9);
      exportShell.add(ring);
    }
  }

  // Every export route has its own outbound stream, including the final branches.
  const exportPacketCount = exportRoutes.length * 3;
  const exportPositions = new Float32Array(exportPacketCount * 5 * 3);
  const exportColors = new Float32Array(exportPositions.length);
  const exportGeo = track(new THREE.BufferGeometry());
  exportGeo.setAttribute("position", new THREE.BufferAttribute(exportPositions, 3));
  exportGeo.setAttribute("color", new THREE.BufferAttribute(exportColors, 3));
  const exportMat = sprite(themeMat(new THREE.PointsMaterial({
    size: 0.22, map: GLOW, vertexColors: true, transparent: true, depthWrite: false,
    sizeAttenuation: true,
  }), "pulse"));
  const exportPackets = new THREE.Points(exportGeo, exportMat);
  // Dynamic bounds would otherwise be computed from the initial zero-filled buffer.
  exportPackets.frustumCulled = false;
  scene.add(exportPackets);
  const exportPoint = new THREE.Vector3();
  repaints.push(() => {
    exportRoutes.forEach((route, r) => {
      for (let packet = 0; packet < 3; packet++) {
        for (let tail = 0; tail < 5; tail++) {
          const c = rampColor(route.tone, 0).clone().lerp(WHITE, 0.22);
          c.multiplyScalar(1 - tail * 0.16);
          exportColors.set([c.r, c.g, c.b], ((r * 3 + packet) * 5 + tail) * 3);
        }
      }
    });
    exportGeo.attributes.color.needsUpdate = true;
  });

  // Data pulses riding the edges.
  const PULSE_COUNT = Math.min(30, pulseSegments.length);
  const pulsePos = new Float32Array(PULSE_COUNT * 3);
  const pulseCol = new Float32Array(PULSE_COUNT * 3);
  const pulseGeo = track(new THREE.BufferGeometry());
  pulseGeo.setAttribute("position", new THREE.BufferAttribute(pulsePos, 3));
  pulseGeo.setAttribute("color", new THREE.BufferAttribute(pulseCol, 3));
  const pulseMat = sprite(
    track(
      new THREE.PointsMaterial({ size: 0.6, map: GLOW, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, sizeAttenuation: true }),
    ),
  );
  scene.add(new THREE.Points(pulseGeo, pulseMat));
  const pulses = Array.from({ length: PULSE_COUNT }, () => ({
    seg: pulseSegments[Math.floor(rng() * pulseSegments.length)],
    t: rng(),
    speed: 0.35 + rng() * 0.5,
  }));

  /* ==================================================================
     THEME
     ================================================================== */

  let palette = PALETTES.dark;

  function setTheme(dark: boolean) {
    palette = dark ? PALETTES.dark : PALETTES.light;
    // The tokens flip with the root `.dark` class, so read them after it changes.
    PRIMARY.setStyle(readToken("--primary", palette.primary));
    ACCENT.setStyle(readToken("--accent", palette.accent));
    DIM.setStyle(palette.dim);

    fog.color.setStyle(readToken("--background", palette.background));
    fog.near = palette.fogNear;
    fog.far = palette.fogFar;

    const blending = palette.additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    for (const entry of themedMats) {
      entry.mat.opacity = palette.opacity[entry.key];
      if (entry.additive) entry.mat.blending = blending;
      entry.mat.needsUpdate = true;
    }
    pulseMat.blending = blending;
    pulseMat.needsUpdate = true;

    for (const mat of nodeMaterials) {
      mat.emissive.copy(PRIMARY).lerp(ACCENT, 0.5);
      mat.emissiveIntensity = palette.emissive;
    }

    hemi.color.setHex(palette.hemiSky);
    hemi.groundColor.setHex(palette.hemiGround);
    hemi.intensity = palette.hemi * LIGHT_SCALE;
    keyLight.intensity = palette.key * LIGHT_SCALE;
    fillLight.color.copy(ACCENT);
    fillLight.intensity = palette.fill * LIGHT_SCALE;

    for (const repaint of repaints) repaint();
  }

  /* ==================================================================
     FRAME
     ================================================================== */

  let clock = 0;

  function aim(cam: THREE.PerspectiveCamera, x: number, y: number, z: number) {
    cam.position.set(x, y, z);
    cam.lookAt(x * LOOK_FOLLOW, y * LOOK_FOLLOW, z - LOOK_AHEAD);
  }

  function placeCamera(stage: number, pointer: { x: number; y: number }, animate: boolean) {
    const s = clamp(stage, 0, EXIT_STAGE);
    const i = Math.min(Math.floor(s), EXIT_STAGE - 1);
    const t = s - i;
    // A slow sway keeps a parked camera from reading as a frozen frame.
    const swayX = animate ? Math.sin(clock * 0.21) * 0.18 : 0;
    const swayY = animate ? Math.sin(clock * 0.27 + 1.3) * 0.1 : 0;
    aim(
      camera,
      stationCurve(STATION_X, i, t) + swayX + pointer.x * 0.9,
      stationCurve(STATION_Y, i, t) + swayY + pointer.y * 0.6,
      stationCurve(STATION_Z, i, t),
    );
    camera.rotation.z += pointer.x * 0.025;
  }

  /* ---------------- framing around the copy (sceneFraming.ts) ---------------- */

  /** One per chapter; the flight out holds the last chapter's. */
  let framings: Framing[] = SUBJECTS.map(() => UNFRAMED);
  let shown: Framing | null = null;
  const probe = new THREE.PerspectiveCamera(FOV, 1, 0.1, 260);
  const probePoint = new THREE.Vector3();
  const halfFovTan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));

  /** Where the camera, parked at chapter i's station, shows that chapter's subject. */
  function projectSubject(i: number, width: number, height: number): ProjectedSubject {
    const subject = SUBJECTS[i];
    aim(probe, STATION_X[i], STATION_Y[i], STATION_Z[i]);
    probe.updateMatrixWorld();
    const p = probePoint.set(...subject.at).applyMatrix4(probe.matrixWorldInverse);
    const depth = -p.z;
    const focal = height / 2 / halfFovTan; // px per unit of tangent
    return {
      x: width / 2 + (p.x / depth) * focal,
      y: height / 2 - (p.y / depth) * focal,
      rx: (subject.rx / depth) * focal,
      ry: (subject.ry / depth) * focal,
    };
  }

  function setLayout(layout: SceneLayout | null) {
    framings = SUBJECTS.map((_, i) => {
      const copy = layout?.copy[i];
      return layout && copy ? frameSubject(projectSubject(i, layout.width, layout.height), copy, layout) : UNFRAMED;
    });
    shown = null;
  }

  function frameView(stage: number) {
    const s = clamp(stage, 0, EXIT_STAGE);
    const i = Math.min(Math.floor(s), framings.length - 1);
    const next = framings[Math.min(i + 1, framings.length - 1)];
    const f = mixFraming(framings[i], next, smoothstep((s - i - FRAMING_HOLD) / (1 - 2 * FRAMING_HOLD)));
    if (shown && shown.zoom === f.zoom && shown.x === f.x && shown.y === f.y) return;
    shown = f;
    camera.zoom = f.zoom;
    // A lens shift: the picture slides over without the camera turning.
    camera.setViewOffset(viewWidth, viewHeight, -f.x * viewWidth, -f.y * viewHeight, viewWidth, viewHeight);
    for (const entry of sprites) entry.mat.size = entry.size * f.zoom;
  }

  let quality = 0;
  let viewWidth = 1;
  let viewHeight = 1;
  /** `since` is when the window being measured opened; frames before it are not counted. */
  const governor = { started: false, since: 0, last: -Infinity, frames: 0, slow: 0 };

  function applySize() {
    const ratio = Math.max(MIN_PIXEL_RATIO, Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO) * QUALITY_STEPS[quality]);
    renderer.setPixelRatio(ratio);
    renderer.setSize(viewWidth, viewHeight, false);
  }

  /** Steps the drawing buffer down once most frames in a window have come in late. */
  function govern(now: number) {
    const interval = now - governor.last;
    governor.last = now;
    if (interval > GOVERNOR_STALL_MS) {
      governor.since = governor.started ? Math.max(governor.since, now) : now + GOVERNOR_WARMUP_MS;
      governor.started = true;
      governor.frames = governor.slow = 0;
      return;
    }
    if (now < governor.since) return;
    governor.frames++;
    if (interval > SLOW_FRAME_MS) governor.slow++;
    if (now - governor.since < GOVERNOR_WINDOW_MS || governor.frames < GOVERNOR_MIN_FRAMES) return;

    const late = governor.slow > governor.frames / 2;
    governor.since = now;
    governor.frames = governor.slow = 0;
    if (!late || quality >= QUALITY_STEPS.length - 1) return;
    const before = renderer.getPixelRatio();
    quality++;
    applySize();
    // At the floor already, so further steps would change nothing.
    if (renderer.getPixelRatio() === before) quality = QUALITY_STEPS.length - 1;
    // Reallocating the buffer costs a frame or two of its own.
    governor.since = now + GOVERNOR_SETTLE_MS;
  }

  function frame(stage: number, dt: number, pointer: { x: number; y: number }, animate: boolean) {
    if (animate) {
      govern(performance.now());
      clock += dt;
      for (const ring of coreRings) {
        ring.mesh.rotation.z += dt * ring.spin;
        ring.mesh.rotation.x += dt * ring.spin * 0.4;
      }
      orbit.rotation.y += dt * 0.12;
      const breathe = 1 + Math.sin(clock * 1.1) * 0.035;
      coreMesh.scale.set(breathe, breathe, breathe);
      coreWire.rotation.y -= dt * 0.09;
    }

    // Outbound signals are staggered so the destinations receive a continuous stream.
    const exportEnergy = smoothstep((stage - 4.25) / 0.65);
    exportMat.opacity = palette.opacity.pulse * exportEnergy;
    exportShell.rotation.z = Math.sin(clock * 0.24) * 0.18;
    exportShell.rotation.y = clock * 0.16;
    if (exportEnergy > 0.01) {
      exportRoutes.forEach((route, r) => {
        for (let packet = 0; packet < 3; packet++) {
          const phase = clock * (r % 4 === 0 ? 0.17 : 0.22) + packet / 3 + r * 0.137;
          for (let tail = 0; tail < 5; tail++) {
            const t = ((phase - tail * 0.009) % 1 + 1) % 1;
            route.curve.getPoint(t, exportPoint);
            exportPositions.set([exportPoint.x, exportPoint.y, exportPoint.z], ((r * 3 + packet) * 5 + tail) * 3);
          }
        }
      });
      exportGeo.attributes.position.needsUpdate = true;
    }

    // Pulses only exist once you are inside the network.
    const energy = smoothstep((stage - 2.5) / 0.9);
    pulseMat.opacity = palette.opacity.pulse * energy;
    if (animate && energy > 0.01) {
      pulses.forEach((pulse, p) => {
        pulse.t += dt * pulse.speed;
        if (pulse.t > 1) {
          pulse.t = 0;
          pulse.seg = pulseSegments[Math.floor(rng() * pulseSegments.length)];
        }
        const o = p * 3;
        pulsePos[o] = lerp(pulse.seg.a.x, pulse.seg.b.x, pulse.t);
        pulsePos[o + 1] = lerp(pulse.seg.a.y, pulse.seg.b.y, pulse.t);
        pulsePos[o + 2] = lerp(pulse.seg.a.z, pulse.seg.b.z, pulse.t);
        const c = rampColor(pulse.seg.tb, 0).lerp(WHITE, palette.additive ? 0.35 : 0.05);
        pulseCol.set([c.r, c.g, c.b], o);
      });
      pulseGeo.attributes.position.needsUpdate = true;
      pulseGeo.attributes.color.needsUpdate = true;
    }

    placeCamera(stage, pointer, animate);
    frameView(stage);
    renderer.render(scene, camera);
  }

  function resize(width: number, height: number) {
    viewWidth = Math.max(1, width);
    viewHeight = Math.max(1, height);
    applySize();
    camera.aspect = viewWidth / viewHeight;
    camera.updateProjectionMatrix();
    // The view offset is in px of the old size.
    shown = null;
  }

  function dispose() {
    for (const resource of disposables) resource.dispose();
    renderer.dispose();
    canvas.remove();
  }

  setTheme(dark);
  return { setTheme, resize, setLayout, frame, dispose };
}
