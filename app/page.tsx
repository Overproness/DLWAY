"use client"

import Link from "next/link";
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { TechLogo, type TechSlug } from "@/components/marketing/TechLogo";
import { NetworkIllustration } from "@/components/marketing/NetworkIllustration";
import { motion } from "framer-motion";

// Three.js is a large module only this hero graphic needs — code-split it so
// the rest of the landing page's JS doesn't wait on it. The flat SVG diagram
// is a legitimate (not just leftover) instant-paint placeholder while the
// heavier interactive scene loads in.
const NeuralNetworkScene = dynamic(
  () => import("@/components/marketing/NeuralNetworkScene").then((m) => m.NeuralNetworkScene),
  { ssr: false, loading: () => <NetworkIllustration className="absolute inset-0 h-full w-full" /> },
);
import {
  Sparkles, ArrowRight, Terminal, Play, Rocket,
  Code2, Zap, LineChart, ShieldCheck, Database, Boxes,
} from "lucide-react";

const techLogos: { slug: TechSlug; label: string }[] = [
  { slug: "pytorch", label: "PyTorch" },
  { slug: "tensorflow", label: "TensorFlow" },
  { slug: "python", label: "Python" },
  { slug: "webgpu", label: "WebGPU" },
  { slug: "webassembly", label: "WebAssembly" },
  { slug: "typescript", label: "TypeScript" },
];

const features = [
  {
    icon: Boxes,
    title: "Visual Model Builder",
    desc: "Drag layers onto a canvas, wire them together, and export clean TensorFlow.js, Keras, or PyTorch code with live parameter and memory estimates.",
  },
  {
    icon: Code2,
    title: "A real IDE, zero installs",
    desc: "Monaco editor, multi-file workspaces, split view, and an integrated terminal.",
  },
  {
    icon: Zap,
    title: "GPU-accelerated training",
    desc: "WebGL and WebGPU for near-native speed, with live loss and accuracy charts.",
  },
  {
    icon: Database,
    title: "Data Hub",
    desc: "Ingest CSV, Parquet, images, or whole folders. Preview and filter in a responsive grid, with parsing that runs off the main thread.",
  },
  {
    icon: LineChart,
    title: "Analytics dashboards",
    desc: "Tableau-style shelves for building charts, plus a live resource monitor.",
  },
  {
    icon: ShieldCheck,
    title: "Private by design",
    desc: "Python runs via Pyodide and models train client-side. Nothing leaves your machine unless you choose to share it.",
  },
];

const workflow = [
  { icon: Terminal, title: "Write or design", desc: "Code in Python or JavaScript, or sketch an architecture visually and let DLWΛY generate it." },
  { icon: Play, title: "Train & inspect", desc: "Run training on your GPU through the browser and watch metrics update live." },
  { icon: Rocket, title: "Ship it", desc: "Export quantized artifacts, browser bundles, or server wrappers from the Deployment panel." },
];

const stats = [
  { value: "0", label: "Installs required" },
  { value: "100%", label: "Client-side execution" },
  { value: "3", label: "Runtimes: Python, JS, TF.js" },
  { value: "<1s", label: "From tab to workspace" },
];

export default function Home() {
  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      {/* Hero */}
      <section className="relative pt-32 pb-20 px-6 overflow-hidden">
        <div className="container mx-auto relative">
          <div className="grid lg:grid-cols-2 gap-12 items-center">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6 }}
            >
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-primary/10 text-primary border border-primary/20 mb-6">
                <Sparkles className="h-3 w-3" /> Introducing DLWΛY
              </span>

              <h1 className="font-display text-4xl md:text-5xl lg:text-6xl font-bold tracking-tight mb-5 leading-[1.08]">
                Deep learning,{" "}
                <span className="gradient-text">your way.</span>
              </h1>

              <p className="text-lg text-muted-foreground mb-8 leading-relaxed max-w-lg">
                A professional-grade ML workspace that lives in your browser: write code,
                design architectures, train on GPU, ship models.
              </p>

              <div className="flex flex-wrap items-center gap-4">
                <Link href="/studio">
                  <Button size="lg" className="gap-2 h-12 px-7 text-base">
                    Open Studio <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
                <Link href="/docs">
                  <Button size="lg" variant="outline" className="gap-2 h-12 px-7 text-base">
                    Read the docs
                  </Button>
                </Link>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.8, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
              className="relative aspect-[640/440] w-full"
              aria-hidden="true"
            >
              <NeuralNetworkScene className="absolute inset-0 h-full w-full" />
            </motion.div>
          </div>
        </div>
      </section>

      {/* Trust strip — real tech logos, directly under the hero */}
      <section className="py-10 border-y border-border bg-muted/30">
        <div className="container mx-auto px-6">
          <p className="text-center text-xs font-medium uppercase tracking-widest text-muted-foreground/70 mb-6">
            Built on the technologies you already trust
          </p>
          <div className="flex flex-wrap items-center justify-center gap-x-12 gap-y-6">
            {techLogos.map((t) => (
              <div key={t.slug} className="flex items-center gap-2 text-muted-foreground/70" title={t.label}>
                <TechLogo slug={t.slug} className="h-5 w-5" />
                <span className="text-sm font-medium">{t.label}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Features — bento grid, not a repeated card row */}
      <section id="features" className="py-24 px-6">
        <div className="container mx-auto">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="max-w-2xl mb-12"
          >
            <h2 className="font-display text-3xl md:text-4xl font-bold tracking-tight mb-4">
              The whole ML workflow, one tab
            </h2>
            <p className="text-lg text-muted-foreground leading-relaxed">
              DLWΛY replaces the notebook, the IDE, the dashboard, and the deploy script.
            </p>
          </motion.div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {features.map((f, i) => (
              <motion.div
                key={f.title}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.06 }}
                className="rounded-xl border border-border/80 bg-card p-6 hover:border-primary/40 transition-colors"
              >
                <div className="h-11 w-11 rounded-lg bg-primary/10 flex items-center justify-center mb-5">
                  <f.icon className="h-5 w-5 text-primary" />
                </div>
                <h3 className="text-base font-semibold mb-2">{f.title}</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">{f.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Workflow — connected steps, not another card row */}
      <section className="py-24 px-6 bg-muted/30 border-y border-border">
        <div className="container mx-auto">
          <div className="max-w-2xl mb-16">
            <h2 className="font-display text-3xl md:text-4xl font-bold tracking-tight mb-4">
              Idea to inference in three steps
            </h2>
            <p className="text-lg text-muted-foreground">
              No environment files. No driver mismatches. No waiting for a cluster.
            </p>
          </div>

          <div className="relative grid md:grid-cols-3 gap-10 md:gap-6">
            <div
              className="hidden md:block absolute top-7 left-[16.5%] right-[16.5%] h-px bg-border"
              aria-hidden="true"
            />
            {workflow.map((w, i) => (
              <motion.div
                key={w.title}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className="relative text-center md:text-left"
              >
                <div className="relative z-10 h-14 w-14 mx-auto md:mx-0 rounded-full bg-background border border-border flex items-center justify-center mb-4">
                  <w.icon className="h-5 w-5 text-primary" />
                </div>
                <h3 className="font-semibold mb-2">{w.title}</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">{w.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Stats */}
      <section className="py-20 px-6">
        <div className="container mx-auto">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-10">
            {stats.map((s) => (
              <div key={s.label} className="text-center">
                <div className="font-display text-4xl md:text-5xl font-bold gradient-text mb-2">{s.value}</div>
                <div className="text-sm text-muted-foreground">{s.label}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="pb-28 px-6">
        <div className="container mx-auto">
          <div className="relative rounded-2xl border border-border overflow-hidden">
            <div className="absolute inset-0 gradient-brand opacity-[0.06]" aria-hidden="true" />
            <div className="relative px-8 py-20 text-center">
              <h2 className="font-display text-3xl md:text-4xl font-bold tracking-tight mb-4">
                Find your way in.
              </h2>
              <p className="text-muted-foreground mb-10 max-w-md mx-auto text-lg">
                Start free. The Studio is one click away.
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                <Link href="/studio">
                  <Button size="lg" className="h-12 px-8 text-base gap-2">
                    Open Studio <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
                <Link href="/tutorials">
                  <Button size="lg" variant="outline" className="h-12 px-8 text-base">
                    Follow a tutorial
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
