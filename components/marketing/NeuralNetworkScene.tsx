"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { useReducedMotion } from "framer-motion";
import { useTheme } from "@/hooks/use-theme";
import { NetworkIllustration } from "@/components/marketing/NetworkIllustration";

interface NeuralNetworkSceneProps {
  className?: string;
}

// Feed-forward layer sizes, left (input) to right (output).
const LAYER_SIZES = [4, 6, 6, 6, 3];
const X_SPAN = 5.6;
const LAYER_Y_SPAN = 2.7;
const NODE_Y_JITTER = 0.18;
// Real depth per layer (not just a hairline z-jitter) — this is what makes
// each layer read as a volume of nodes rather than a flat vertical line, so
// rotation actually reveals nodes passing in front of / behind one another.
const LAYER_Z_JITTER = 1.2;
const NODE_RADIUS = 0.17;
const CAMERA_Z = 8.8;
const CAMERA_FOV = 44;
// A fixed three-quarter starting angle so the very first frame already shows
// depth (near layer larger, far layer smaller) instead of a flat head-on
// view — the old scene only revealed its 3D-ness after idle rotation had
// drifted for a while.
const BASE_ROTATION = { x: -0.16, y: -0.42 };
const IDLE_SPIN_SPEED = 0.05; // rad/s — one slow revolution roughly every two minutes
const PULSE_COUNT = 8;
const SEED = 20260818;

interface NetNode {
  x: number;
  y: number;
  z: number;
  layer: number;
}

interface NetEdge {
  a: NetNode;
  b: NetNode;
}

interface PulseState {
  path: NetNode[];
  segment: number;
  t: number;
  speed: number;
  pause: number;
}

/** Deterministic PRNG (Park-Miller) so the layout is stable across remounts/StrictMode's double-invoke. */
function makeRng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function buildNetwork() {
  const rng = makeRng(SEED);
  const layers: NetNode[][] = LAYER_SIZES.map((count, li) => {
    const x = -X_SPAN / 2 + (li * X_SPAN) / (LAYER_SIZES.length - 1);
    const gap = LAYER_Y_SPAN / (count + 1);
    return Array.from({ length: count }, (_, i) => ({
      x,
      y: -LAYER_Y_SPAN / 2 + gap * (i + 1) + (rng() - 0.5) * NODE_Y_JITTER,
      z: (rng() - 0.5) * LAYER_Z_JITTER,
      layer: li,
    }));
  });
  const nodes = layers.flat();

  // Full bipartite connectivity between adjacent layers — a dense, all-to-all
  // mesh is what reads as "a neural network" at a glance. Sparser wiring
  // (e.g. nearest-neighbor only) looks like an arbitrary scatter of lines.
  const edges: NetEdge[] = [];
  for (let li = 0; li < layers.length - 1; li++) {
    for (const a of layers[li]) {
      for (const b of layers[li + 1]) edges.push({ a, b });
    }
  }
  return { nodes, edges, layers };
}

/**
 * Reads a `H S% L%` CSS custom property and returns it as a THREE.Color.
 * Explicitly tags the input as sRGB: three.js's Color.setStyle() otherwise
 * resolves it against ColorManagement.workingColorSpace, which silently
 * shifts CSS-authored HSL triples (this is what made the previous version's
 * "match the page background" clear color render as a mismatched gray box
 * instead of true black).
 */
function readCssColor(name: string): THREE.Color {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const [h, s, l] = raw.split(/\s+/);
  return new THREE.Color().setStyle(`hsl(${h}, ${s}, ${l})`, THREE.SRGBColorSpace);
}

let cachedGlowTexture: THREE.Texture | null = null;
function getGlowTexture(): THREE.Texture {
  if (cachedGlowTexture) return cachedGlowTexture;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.2, "rgba(255,255,255,0.85)");
  gradient.addColorStop(0.5, "rgba(255,255,255,0.22)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  cachedGlowTexture = new THREE.CanvasTexture(canvas);
  cachedGlowTexture.needsUpdate = true;
  return cachedGlowTexture;
}

/**
 * Interactive 3D feed-forward network. Instanced, lit icosahedron nodes give
 * real shading/occlusion as the network slowly rotates, a full bipartite
 * edge mesh reads unambiguously as "a neural network", and pulses travel one
 * complete input -> output path (hopping layer to layer) rather than
 * teleporting along a single edge, so the motion reads as a forward pass.
 * Falls back to the static SVG diagram when WebGL is unavailable, and
 * renders one still frame (no rAF loop, no pointer tracking) under
 * prefers-reduced-motion.
 */
export function NeuralNetworkScene({ className }: NeuralNetworkSceneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const reduceMotion = useReducedMotion();
  const { resolvedTheme } = useTheme();
  // Lazy-probed once at mount, synchronously, rather than discovered inside
  // the setup effect — setting state from inside an effect body (vs. an
  // event/subscription callback) triggers an extra cascading render.
  const [unsupported] = useState(() => {
    if (typeof document === "undefined") return false;
    const probe = document.createElement("canvas");
    return !(probe.getContext("webgl2") || probe.getContext("webgl"));
  });

  useEffect(() => {
    if (unsupported) return;
    const container = containerRef.current;
    if (!container) return;
    // Re-bound as a fresh const so TS keeps it narrowed to non-null inside the
    // nested resize/pointermove closures below (unlike containerRef.current).
    const el: HTMLDivElement = container;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "low-power" });

    const isDark = resolvedTheme === "dark";
    const { nodes, edges, layers } = buildNetwork();
    const primary = readCssColor("--primary");
    const accent = readCssColor("--accent");
    const background = readCssColor("--background");
    const foreground = readCssColor("--foreground");
    const white = new THREE.Color(1, 1, 1);
    const glowTexture = getGlowTexture();

    const layerColor = (layer: number) => primary.clone().lerp(accent, layer / (LAYER_SIZES.length - 1));

    const scene = new THREE.Scene();
    // An opaque canvas cleared to the page's own --background, rather than a
    // transparent one: with dozens of overlapping translucent edges/glow
    // sprites (full bipartite connectivity), a transparent canvas blends
    // each layer against transparent black *inside* the canvas first and
    // only composites over the true page color as one final step — so dense
    // overlaps darken toward black instead of the real backdrop, visible as
    // muddy smudges on a light page. Compositing against the true
    // background from the start (via setStyle(..., SRGBColorSpace), not
    // setHSL, which reads the CSS custom property correctly) avoids that
    // whole bug class in both themes.
    scene.background = background;
    scene.fog = new THREE.Fog(background, 6, 13);

    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 30);
    camera.position.set(0, 0, CAMERA_Z);

    const group = new THREE.Group();
    group.rotation.x = BASE_ROTATION.x;
    group.rotation.y = BASE_ROTATION.y;
    scene.add(group);

    // ── Lights — key + fill so the lit node spheres show a real shaded
    // highlight that sweeps across them as the group rotates. That shading
    // change (plus real occlusion between edges and nodes) is what reads as
    // "3D" rather than flat, camera-facing glow dots. ──
    const hemi = new THREE.HemisphereLight(0xffffff, isDark ? 0x0a0a12 : 0xd7d7e4, isDark ? 0.7 : 1.0);
    const key = new THREE.DirectionalLight(0xffffff, isDark ? 1.4 : 1.15);
    key.position.set(3.5, 4.5, 5);
    const fill = new THREE.DirectionalLight(0xffffff, isDark ? 0.55 : 0.4);
    fill.color.copy(accent);
    fill.position.set(-4, -2.5, -3);
    scene.add(hemi, key, fill);

    // ── Edges (one LineSegments draw call, vertex-colored per endpoint's layer) ──
    // Full bipartite connectivity means dozens of lines overlap at each
    // fan's crossing point. Under additive blending (dark theme) that
    // overlap reads as sparkle — under normal blending (light theme)
    // stacking saturated color instead muddies into dark smudges, so light
    // mode leans the line color toward neutral --foreground (same fix the
    // static SVG fallback already uses for its edges).
    const edgeColorFor = (layer: number) =>
      isDark ? layerColor(layer) : layerColor(layer).clone().lerp(foreground, 0.65);
    const edgePositions = new Float32Array(edges.length * 6);
    const edgeColors = new Float32Array(edges.length * 6);
    edges.forEach((edge, i) => {
      const o = i * 6;
      edgePositions.set([edge.a.x, edge.a.y, edge.a.z, edge.b.x, edge.b.y, edge.b.z], o);
      const ca = edgeColorFor(edge.a.layer);
      const cb = edgeColorFor(edge.b.layer);
      edgeColors.set([ca.r, ca.g, ca.b, cb.r, cb.g, cb.b], o);
    });
    const edgeGeometry = new THREE.BufferGeometry();
    edgeGeometry.setAttribute("position", new THREE.BufferAttribute(edgePositions, 3));
    edgeGeometry.setAttribute("color", new THREE.BufferAttribute(edgeColors, 3));
    const edgeMaterial = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: isDark ? 0.32 : 0.14,
      blending: isDark ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false,
    });
    const edgeLines = new THREE.LineSegments(edgeGeometry, edgeMaterial);
    group.add(edgeLines);

    // ── Nodes: instanced lit spheres, one draw call regardless of count, so
    // rotation shows real per-instance shading instead of repositioned sprites. ──
    const nodeGeometry = new THREE.IcosahedronGeometry(NODE_RADIUS, 1);
    const nodeMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.45,
      metalness: 0.12,
      emissiveIntensity: isDark ? 0.6 : 0.25,
    });
    nodeMaterial.emissive.copy(primary).lerp(accent, 0.5);
    const nodeMesh = new THREE.InstancedMesh(nodeGeometry, nodeMaterial, nodes.length);
    const dummy = new THREE.Object3D();
    nodes.forEach((n, i) => {
      dummy.position.set(n.x, n.y, n.z);
      dummy.updateMatrix();
      nodeMesh.setMatrixAt(i, dummy.matrix);
      nodeMesh.setColorAt(i, layerColor(n.layer));
    });
    if (nodeMesh.instanceColor) nodeMesh.instanceColor.needsUpdate = true;
    group.add(nodeMesh);

    // ── Soft halo behind each node — a cheap stand-in for bloom post-processing. ──
    const haloPositions = new Float32Array(nodes.length * 3);
    const haloColors = new Float32Array(nodes.length * 3);
    nodes.forEach((n, i) => {
      haloPositions.set([n.x, n.y, n.z], i * 3);
      const c = layerColor(n.layer);
      haloColors.set([c.r, c.g, c.b], i * 3);
    });
    const haloGeometry = new THREE.BufferGeometry();
    haloGeometry.setAttribute("position", new THREE.BufferAttribute(haloPositions, 3));
    haloGeometry.setAttribute("color", new THREE.BufferAttribute(haloColors, 3));
    const haloMaterial = new THREE.PointsMaterial({
      size: NODE_RADIUS * 5.5,
      map: glowTexture,
      vertexColors: true,
      transparent: true,
      opacity: isDark ? 0.5 : 0.3,
      blending: isDark ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const halo = new THREE.Points(haloGeometry, haloMaterial);
    group.add(halo);

    // ── Data pulses: each travels one full input -> output path (hopping
    // layer to layer every ~second) instead of teleporting along a single
    // random edge, so the motion reads as an actual forward pass. ──
    const pulseRng = makeRng(SEED + 1);
    const randomPath = () => layers.map((layer) => layer[Math.floor(pulseRng() * layer.length)]);
    const pulses: PulseState[] = Array.from({ length: PULSE_COUNT }, (_, i) => ({
      path: randomPath(),
      segment: 0,
      t: 0,
      speed: 0.5 + (i % 3) * 0.14,
      pause: pulseRng() * 2.5,
    }));
    const pulsePositions = new Float32Array(PULSE_COUNT * 3);
    const pulseColors = new Float32Array(PULSE_COUNT * 3);
    const pulseGeometry = new THREE.BufferGeometry();
    pulseGeometry.setAttribute("position", new THREE.BufferAttribute(pulsePositions, 3));
    pulseGeometry.setAttribute("color", new THREE.BufferAttribute(pulseColors, 3));
    const pulseMaterial = new THREE.PointsMaterial({
      size: NODE_RADIUS * 6.5,
      map: glowTexture,
      vertexColors: true,
      transparent: true,
      opacity: 1,
      blending: isDark ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const pulsePoints = new THREE.Points(pulseGeometry, pulseMaterial);
    if (!reduceMotion) group.add(pulsePoints);
    const scratchColor = new THREE.Color();

    // ── Sizing ──
    function resize() {
      const rect = el.getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(w, h, true);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }

    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    container.appendChild(renderer.domElement);
    resize();

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);

    // ── Pointer parallax ──
    const pointer = { x: 0, y: 0 };

    function handlePointerMove(e: PointerEvent) {
      const rect = el.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    }
    function handlePointerLeave() {
      pointer.x = 0;
      pointer.y = 0;
    }

    if (!reduceMotion) {
      container.addEventListener("pointermove", handlePointerMove);
      container.addEventListener("pointerleave", handlePointerLeave);
    }

    let rafId = 0;
    let lastTime = performance.now();
    let spin = 0;

    function renderFrame(time: number) {
      const dt = Math.min(0.05, (time - lastTime) / 1000);
      lastTime = time;

      spin += dt * IDLE_SPIN_SPEED;
      group.rotation.y = BASE_ROTATION.y + spin + pointer.x * 0.3;
      group.rotation.x = BASE_ROTATION.x + pointer.y * -0.16;

      pulses.forEach((pulse, i) => {
        if (pulse.pause > 0) {
          pulse.pause -= dt;
        } else {
          pulse.t += dt * pulse.speed;
          if (pulse.t >= 1) {
            pulse.t = 0;
            pulse.segment += 1;
            if (pulse.segment >= pulse.path.length - 1) {
              pulse.segment = 0;
              pulse.path = randomPath();
              pulse.pause = 0.3 + pulseRng() * 1.4;
            }
          }
        }
        const a = pulse.path[pulse.segment];
        const b = pulse.path[pulse.segment + 1];
        const o = i * 3;
        pulsePositions[o] = a.x + (b.x - a.x) * pulse.t;
        pulsePositions[o + 1] = a.y + (b.y - a.y) * pulse.t;
        pulsePositions[o + 2] = a.z + (b.z - a.z) * pulse.t;
        const progress = (pulse.segment + pulse.t) / (pulse.path.length - 1);
        scratchColor.copy(primary).lerp(accent, progress).lerp(white, 0.35);
        pulseColors[o] = scratchColor.r;
        pulseColors[o + 1] = scratchColor.g;
        pulseColors[o + 2] = scratchColor.b;
      });
      pulseGeometry.attributes.position.needsUpdate = true;
      pulseGeometry.attributes.color.needsUpdate = true;

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(renderFrame);
    }

    if (reduceMotion) {
      renderer.render(scene, camera);
    } else {
      rafId = requestAnimationFrame(renderFrame);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      container.removeEventListener("pointermove", handlePointerMove);
      container.removeEventListener("pointerleave", handlePointerLeave);
      edgeGeometry.dispose();
      edgeMaterial.dispose();
      nodeGeometry.dispose();
      nodeMaterial.dispose();
      haloGeometry.dispose();
      haloMaterial.dispose();
      pulseGeometry.dispose();
      pulseMaterial.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
    };
  }, [reduceMotion, resolvedTheme, unsupported]);

  if (unsupported) {
    return <NetworkIllustration className={className} />;
  }

  return (
    <div
      ref={containerRef}
      className={className}
      role="img"
      aria-label="Interactive 3D diagram of a neural network with data flowing between layers"
    />
  );
}
