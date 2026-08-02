"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { useReducedMotion } from "framer-motion";
import { useTheme } from "@/hooks/use-theme";
import { NetworkIllustration } from "@/components/marketing/NetworkIllustration";

interface NeuralNetworkSceneProps {
  className?: string;
}

// Feed-forward layer sizes, left (input) to right (output) — same reading
// order as the original flat SVG diagram, just laid out with real depth now.
const LAYER_SIZES = [4, 6, 6, 6, 3];
const SPREAD_X = 3.2;
const SPREAD_Y = 1.25;
const DEPTH_JITTER = 0.9;
const PULSE_COUNT = 9;
// Full bipartite connectivity between adjacent layers (28 nodes -> 114 edges)
// read as a tangled hairball once tilted in 3D. Connecting each node to only
// its nearest neighbors by y-position keeps the "layers of a network" shape
// legible instead.
const NEAREST_K = 2;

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

/** Deterministic PRNG (Park-Miller) so the layout is stable across remounts/StrictMode's double-invoke. */
function makeRng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function buildNetwork(): { nodes: NetNode[]; edges: NetEdge[] } {
  const rng = makeRng(20260802);
  const nodes: NetNode[] = [];
  const layers: NetNode[][] = [];

  LAYER_SIZES.forEach((count, li) => {
    const x = -SPREAD_X + (li * (SPREAD_X * 2)) / (LAYER_SIZES.length - 1);
    const gap = (SPREAD_Y * 2) / (count + 1);
    const layerNodes: NetNode[] = [];
    for (let i = 0; i < count; i++) {
      const y = -SPREAD_Y + gap * (i + 1);
      const z = (rng() - 0.5) * DEPTH_JITTER;
      const node: NetNode = { x, y, z, layer: li };
      nodes.push(node);
      layerNodes.push(node);
    }
    layers.push(layerNodes);
  });

  const edges: NetEdge[] = [];
  for (let li = 0; li < layers.length - 1; li++) {
    const from = layers[li];
    const to = layers[li + 1];
    for (const a of from) {
      const nearest = [...to]
        .sort((n1, n2) => Math.abs(n1.y - a.y) - Math.abs(n2.y - a.y))
        .slice(0, Math.min(NEAREST_K, to.length));
      for (const b of nearest) edges.push({ a, b });
    }
  }
  return { nodes, edges };
}

function parseHslVar(raw: string): THREE.Color {
  const parts = raw.trim().split(/\s+/).map((v) => parseFloat(v));
  const [h, s, l] = [parts[0] || 0, parts[1] || 0, parts[2] || 0];
  return new THREE.Color().setHSL(h / 360, s / 100, l / 100);
}

function readThemeColors() {
  const styles = getComputedStyle(document.documentElement);
  const primary = parseHslVar(styles.getPropertyValue("--primary"));
  const accent = parseHslVar(styles.getPropertyValue("--accent"));
  const background = parseHslVar(styles.getPropertyValue("--background"));
  return { primary, accent, background };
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

interface PulseState {
  edgeIndex: number;
  t: number;
  speed: number;
  delay: number;
}

/**
 * Interactive 3D feed-forward network — replaces the old flat SVG diagram.
 * Pointer parallax tilts the network, data pulses travel along its edges
 * continuously, and depth fog sells real 3D rather than a flat illustration.
 * Falls back to the original static SVG when WebGL is unavailable, and
 * renders one still frame (no rAF loop, no pointer tracking) under
 * prefers-reduced-motion.
 */
export function NeuralNetworkScene({ className }: NeuralNetworkSceneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const reduceMotion = useReducedMotion();
  const { resolvedTheme } = useTheme();
  const [unsupported, setUnsupported] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // Re-bound as a fresh const so TS keeps it narrowed to non-null inside the
    // nested resize/pointermove closures below (unlike containerRef.current).
    const el: HTMLDivElement = container;

    let renderer: THREE.WebGLRenderer;
    try {
      // alpha:true + additive blending is a known combination for producing
      // dark compositing artifacts where the browser blends the transparent
      // WebGL canvas over the page (premultiplied-alpha mismatch). Instead,
      // clear to the page's own --background color (opaque) — pixel-identical
      // to true transparency here since the hero section has no other
      // background layered under it, without that whole bug class.
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "low-power" });
    } catch {
      setUnsupported(true);
      return;
    }

    const { nodes, edges } = buildNetwork();
    const { primary, accent, background } = readThemeColors();
    const glowTexture = getGlowTexture();

    const scene = new THREE.Scene();
    scene.background = background;
    scene.fog = new THREE.Fog(background.getHex(), 4.2, 9.5);

    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 20);
    camera.position.set(0, 0, 6.4);

    const group = new THREE.Group();
    scene.add(group);

    const layerColor = (layer: number) =>
      primary.clone().lerp(accent, layer / (LAYER_SIZES.length - 1));

    // ── Edges (one LineSegments draw call, vertex-colored per endpoint's layer) ──
    const edgePositions = new Float32Array(edges.length * 6);
    const edgeColors = new Float32Array(edges.length * 6);
    edges.forEach((edge, i) => {
      const o = i * 6;
      edgePositions.set([edge.a.x, edge.a.y, edge.a.z, edge.b.x, edge.b.y, edge.b.z], o);
      const ca = layerColor(edge.a.layer);
      const cb = layerColor(edge.b.layer);
      edgeColors.set([ca.r, ca.g, ca.b, cb.r, cb.g, cb.b], o);
    });
    const edgeGeometry = new THREE.BufferGeometry();
    edgeGeometry.setAttribute("position", new THREE.BufferAttribute(edgePositions, 3));
    edgeGeometry.setAttribute("color", new THREE.BufferAttribute(edgeColors, 3));
    const edgeMaterial = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      depthTest: false,
      fog: true,
    });
    const edgeLines = new THREE.LineSegments(edgeGeometry, edgeMaterial);
    group.add(edgeLines);

    // ── Nodes (one Points draw call, soft glow sprite, size-attenuated) ──
    const nodePositions = new Float32Array(nodes.length * 3);
    const nodeColors = new Float32Array(nodes.length * 3);
    nodes.forEach((n, i) => {
      nodePositions.set([n.x, n.y, n.z], i * 3);
      const c = layerColor(n.layer);
      nodeColors.set([c.r, c.g, c.b], i * 3);
    });
    const nodeGeometry = new THREE.BufferGeometry();
    nodeGeometry.setAttribute("position", new THREE.BufferAttribute(nodePositions, 3));
    nodeGeometry.setAttribute("color", new THREE.BufferAttribute(nodeColors, 3));
    const nodeMaterial = new THREE.PointsMaterial({
      size: 0.3,
      map: glowTexture,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      depthTest: false,
      sizeAttenuation: true,
      fog: true,
    });
    const nodePoints = new THREE.Points(nodeGeometry, nodeMaterial);
    group.add(nodePoints);

    // ── Data pulses traveling along random edges, continuously ──
    const pulsePositions = new Float32Array(PULSE_COUNT * 3);
    const pulseColors = new Float32Array(PULSE_COUNT * 3);
    const pulseGeometry = new THREE.BufferGeometry();
    pulseGeometry.setAttribute("position", new THREE.BufferAttribute(pulsePositions, 3));
    pulseGeometry.setAttribute("color", new THREE.BufferAttribute(pulseColors, 3));
    const pulseMaterial = new THREE.PointsMaterial({
      size: 0.46,
      map: glowTexture,
      vertexColors: true,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      depthTest: false,
      sizeAttenuation: true,
      fog: true,
    });
    const pulsePoints = new THREE.Points(pulseGeometry, pulseMaterial);
    const pulseColor = accent.clone().lerp(new THREE.Color(1, 1, 1), 0.3);

    const pulses: PulseState[] = Array.from({ length: PULSE_COUNT }, (_, i) => ({
      edgeIndex: Math.floor((i / PULSE_COUNT) * edges.length),
      t: 0,
      speed: 0.35 + (i % 3) * 0.12,
      delay: (i / PULSE_COUNT) * 2.2,
    }));

    if (!reduceMotion) group.add(pulsePoints);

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
    const rotation = { x: 0.04, y: 0.18 };
    let idleAngle = 0.14;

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

    function renderFrame(time: number) {
      const dt = Math.min(0.05, (time - lastTime) / 1000);
      lastTime = time;

      if (!reduceMotion) {
        idleAngle += dt * 0.045;
        const targetY = idleAngle + pointer.x * 0.32;
        const targetX = pointer.y * -0.18;
        rotation.y += (targetY - rotation.y) * 0.045;
        rotation.x += (targetX - rotation.x) * 0.045;

        pulses.forEach((pulse, i) => {
          if (pulse.delay > 0) {
            pulse.delay -= dt;
          } else {
            pulse.t += dt * pulse.speed;
            if (pulse.t >= 1) {
              pulse.t = 0;
              pulse.edgeIndex = Math.floor(Math.random() * edges.length);
              pulse.delay = 0.4 + Math.random() * 1.8;
            }
          }
          const edge = edges[pulse.edgeIndex];
          const fade = pulse.delay > 0 ? 0 : Math.sin(Math.min(1, pulse.t) * Math.PI);
          const o = i * 3;
          pulsePositions[o] = edge.a.x + (edge.b.x - edge.a.x) * pulse.t;
          pulsePositions[o + 1] = edge.a.y + (edge.b.y - edge.a.y) * pulse.t;
          pulsePositions[o + 2] = edge.a.z + (edge.b.z - edge.a.z) * pulse.t;
          // Fade toward the (opaque) background color, not black — under normal
          // alpha blending, scaling color toward black at fixed opacity would
          // render as a solid dark dot instead of fading out of view.
          pulseColors[o] = background.r + (pulseColor.r - background.r) * fade;
          pulseColors[o + 1] = background.g + (pulseColor.g - background.g) * fade;
          pulseColors[o + 2] = background.b + (pulseColor.b - background.b) * fade;
        });
        pulseGeometry.attributes.position.needsUpdate = true;
        pulseGeometry.attributes.color.needsUpdate = true;
      }

      group.rotation.y = rotation.y;
      group.rotation.x = rotation.x;

      renderer.render(scene, camera);
      if (!reduceMotion) rafId = requestAnimationFrame(renderFrame);
    }

    if (reduceMotion) {
      group.rotation.y = rotation.y;
      group.rotation.x = rotation.x;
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
      pulseGeometry.dispose();
      pulseMaterial.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
    };
  }, [reduceMotion, resolvedTheme]);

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
