"use client";

import { motion, useReducedMotion } from "framer-motion";
import { useId, useMemo } from "react";

interface NetworkIllustrationProps {
  className?: string;
  /** Nodes per layer, left to right. */
  layers?: number[];
}

const VIEW_W = 640;
const VIEW_H = 440;

export function NetworkIllustration({ className, layers = [3, 5, 5, 2] }: NetworkIllustrationProps) {
  const reduceMotion = useReducedMotion();
  const uid = useId();

  const { nodes, edges } = useMemo(() => {
    const layerX = layers.map((_, i) => 60 + (i * (VIEW_W - 120)) / (layers.length - 1));
    const nodes: { id: string; x: number; y: number; layer: number }[] = [];
    layers.forEach((count, li) => {
      const gap = VIEW_H / (count + 1);
      for (let i = 0; i < count; i++) {
        nodes.push({ id: `${li}-${i}`, x: layerX[li], y: gap * (i + 1), layer: li });
      }
    });
    const edges: { id: string; x1: number; y1: number; x2: number; y2: number; delay: number }[] = [];
    for (let li = 0; li < layers.length - 1; li++) {
      const from = nodes.filter((n) => n.layer === li);
      const to = nodes.filter((n) => n.layer === li + 1);
      from.forEach((a, ai) => {
        to.forEach((b, bi) => {
          edges.push({
            id: `${a.id}->${b.id}`,
            x1: a.x,
            y1: a.y,
            x2: b.x,
            y2: b.y,
            delay: (ai + bi) * 0.015,
          });
        });
      });
    }
    return { nodes, edges };
  }, [layers]);

  // A handful of edges get an animated "signal" traveling along them to
  // suggest forward-pass / data flow, not just decoration.
  const activeEdges = useMemo(() => {
    const step = Math.max(1, Math.floor(edges.length / 7));
    return edges.filter((_, i) => i % step === 0).slice(0, 7);
  }, [edges]);

  return (
    <svg
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      className={className}
      role="img"
      aria-label="Stylized diagram of a neural network with connected layers"
    >
      <defs>
        <linearGradient id={`${uid}-node`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="hsl(var(--primary))" />
          <stop offset="100%" stopColor="hsl(var(--accent))" />
        </linearGradient>
        <radialGradient id={`${uid}-signal`}>
          <stop offset="0%" stopColor="hsl(var(--accent))" stopOpacity="1" />
          <stop offset="100%" stopColor="hsl(var(--accent))" stopOpacity="0" />
        </radialGradient>
      </defs>

      {edges.map((e) => (
        <motion.line
          key={e.id}
          x1={e.x1}
          y1={e.y1}
          x2={e.x2}
          y2={e.y2}
          stroke="hsl(var(--foreground))"
          strokeOpacity={0.08}
          strokeWidth={1}
          initial={reduceMotion ? false : { pathLength: 0, opacity: 0 }}
          whileInView={{ pathLength: 1, opacity: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, delay: e.delay }}
        />
      ))}

      {!reduceMotion &&
        activeEdges.map((e, i) => (
          <motion.circle
            key={`signal-${e.id}`}
            r={4}
            fill={`url(#${uid}-signal)`}
            initial={{ cx: e.x1, cy: e.y1, opacity: 0 }}
            animate={{ cx: [e.x1, e.x2], cy: [e.y1, e.y2], opacity: [0, 1, 0] }}
            transition={{
              duration: 1.8,
              repeat: Infinity,
              repeatDelay: 2.5,
              delay: i * 0.5,
              ease: "easeInOut",
            }}
          />
        ))}

      {nodes.map((n, i) => (
        <motion.circle
          key={n.id}
          cx={n.x}
          cy={n.y}
          r={7}
          fill={`url(#${uid}-node)`}
          initial={reduceMotion ? false : { scale: 0, opacity: 0 }}
          whileInView={{ scale: 1, opacity: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.35, delay: i * 0.02, ease: [0.16, 1, 0.3, 1] }}
        />
      ))}
    </svg>
  );
}
