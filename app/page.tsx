"use client"

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { motion } from "framer-motion";
import {
  Cpu, Zap, ArrowRight, Terminal, Sparkles, ShieldCheck, Workflow,
  Database, LineChart, Rocket, Code2, Boxes, Play
} from "lucide-react";

const codePreview = `import torch
import torch.nn as nn
from torch.utils.data import DataLoader

class NeuralNetwork(nn.Module):
    def __init__(self):
        super().__init__()
        self.layers = nn.Sequential(
            nn.Linear(784, 512),
            nn.ReLU(),
            nn.Dropout(0.2),
            nn.Linear(512, 256),
            nn.ReLU(),
            nn.Linear(256, 10)
        )

    def forward(self, x):
        return self.layers(x)

model = NeuralNetwork()
optimizer = torch.optim.Adam(model.parameters())
criterion = nn.CrossEntropyLoss()`;

const features = [
  {
    icon: Code2,
    title: "A real IDE, zero installs",
    desc: "Monaco-powered editor with multi-file workspaces, split view, an integrated terminal, and a command palette — running the moment the tab opens.",
  },
  {
    icon: Boxes,
    title: "Visual Model Builder",
    desc: "Drag layers onto a canvas, wire them together, and export clean TensorFlow.js, Keras, or PyTorch code with live parameter and memory estimates.",
  },
  {
    icon: Zap,
    title: "GPU-accelerated training",
    desc: "TensorFlow.js taps WebGL and WebGPU for near-native training speed, with live loss and accuracy charts streamed from a dedicated worker.",
  },
  {
    icon: Database,
    title: "Data Hub",
    desc: "Ingest CSV, JSON, or entire folders. Preview, sort, and filter datasets in a responsive grid — parsing runs off the main thread.",
  },
  {
    icon: LineChart,
    title: "Analytics dashboards",
    desc: "Tableau-style shelves for building charts from your data, plus a real-time resource monitor for CPU, memory, and GPU context.",
  },
  {
    icon: ShieldCheck,
    title: "Private by design",
    desc: "Python runs via Pyodide and models train client-side. Your code and data never leave your machine unless you choose to share them.",
  },
];

const workflow = [
  {
    step: "01",
    icon: Terminal,
    title: "Write or design",
    desc: "Code in Python or JavaScript, or sketch your architecture visually and let DLWΛY generate the code.",
  },
  {
    step: "02",
    icon: Play,
    title: "Train & inspect",
    desc: "Run training on your GPU through the browser and watch metrics, resources, and estimates update live.",
  },
  {
    step: "03",
    icon: Rocket,
    title: "Ship it",
    desc: "Export quantized artifacts, browser bundles, or server wrappers — straight from the Deployment panel.",
  },
];

const stats = [
  { value: "0", label: "Installs required" },
  { value: "100%", label: "Client-side execution" },
  { value: "3", label: "Runtimes: Python, JS, TF.js" },
  { value: "<1s", label: "From tab to workspace" },
];

const techLogos = ["PyTorch", "TensorFlow", "Pyodide", "WebGPU", "Monaco", "WebAssembly"];

export default function Home() {
  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      {/* Hero */}
      <section className="relative pt-36 pb-24 px-6 overflow-hidden">
        <div className="absolute inset-0 bg-grid bg-grid-fade pointer-events-none" aria-hidden="true" />
        <div className="container mx-auto relative">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            className="max-w-3xl mx-auto text-center"
          >
            <div className="flex items-center justify-center gap-3 mb-8">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-primary/10 text-primary border border-primary/20">
                <Sparkles className="h-3 w-3" /> Introducing DLWΛY
              </span>
              <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-muted text-muted-foreground border border-border">
                <Cpu className="h-3 w-3" /> WebGPU ready
              </span>
            </div>

            <h1 className="font-display text-5xl md:text-6xl lg:text-7xl font-bold tracking-tight mb-6 leading-[1.05]">
              Deep learning,{" "}
              <span className="gradient-text">your way.</span>
            </h1>

            <p className="text-lg md:text-xl text-muted-foreground mb-10 max-w-2xl mx-auto leading-relaxed">
              DLWΛY is a professional-grade ML workspace that lives in your browser.
              Write code, design architectures, train on GPU, and ship models — with zero setup.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-4 mb-8">
              <Link href="/studio">
                <Button size="lg" className="gap-2 h-12 px-7 text-base glow-primary">
                  Open the Studio <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <Link href="/docs">
                <Button size="lg" variant="outline" className="gap-2 h-12 px-7 text-base">
                  Read the docs
                </Button>
              </Link>
            </div>

            <p className="text-sm text-muted-foreground">
              Free for trial · No account required · Your code never leaves your machine
            </p>
          </motion.div>

          {/* IDE preview */}
          <motion.div
            initial={{ opacity: 0, y: 32 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, delay: 0.2 }}
            className="relative max-w-4xl mx-auto mt-16 cursor-pointer select-none"
          >
            <div
              className="absolute -inset-x-8 -top-8 h-40 bg-gradient-to-r from-primary/20 via-accent/20 to-primary/20 blur-3xl pointer-events-none"
              aria-hidden="true"
            />
            <div className="relative rounded-xl border border-border bg-card overflow-hidden shadow-2xl">
              <div className="flex items-center gap-2 px-4 py-3 border-b border-border bg-muted/50">
                <div className="flex gap-1.5" aria-hidden="true">
                  <div className="h-3 w-3 rounded-full bg-destructive/50" />
                  <div className="h-3 w-3 rounded-full bg-yellow-500/50" />
                  <div className="h-3 w-3 rounded-full bg-success/50" />
                </div>
                <span className="text-xs text-muted-foreground font-mono ml-2">train_model.py — DLWΛY Studio</span>
              </div>
              <div className="p-5 font-mono text-sm leading-relaxed overflow-hidden max-h-[420px] text-left">
                {codePreview.split("\n").map((line, i) => (
                  <div key={i} className="flex">
                    <span className="text-muted-foreground/50 w-8 text-right mr-4 select-none text-xs leading-relaxed">
                      {i + 1}
                    </span>
                    <span className={
                      line.includes("import") || line.includes("from")
                        ? "text-accent"
                        : line.includes("class") || line.includes("def")
                        ? "text-primary"
                        : line.includes("nn.") || line.includes("torch.")
                        ? "text-accent"
                        : line.includes("#")
                        ? "text-muted-foreground"
                        : "text-foreground"
                    }>
                      {line || " "}
                    </span>
                  </div>
                ))}
                <div className="flex items-center mt-1">
                  <span className="text-muted-foreground/50 w-8 text-right mr-4 select-none text-xs">
                    {codePreview.split("\n").length + 1}
                  </span>
                  <span className="w-2 h-5 bg-primary animate-blink" />
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* Tech row */}
      <section className="py-10 border-y border-border bg-muted/30">
        <div className="container mx-auto px-6">
          <p className="text-center text-xs font-medium uppercase tracking-widest text-muted-foreground/70 mb-6">
            Built on the technologies you already trust
          </p>
          <div className="flex flex-wrap items-center justify-center gap-8 md:gap-14">
            {techLogos.map((name) => (
              <span key={name} className="font-display text-sm font-medium text-muted-foreground/70 tracking-wide">
                {name}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="py-28 px-6">
        <div className="container mx-auto">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="max-w-2xl mb-16"
          >
            <h2 className="font-display text-3xl md:text-4xl font-bold tracking-tight mb-4">
              The whole ML workflow, one tab
            </h2>
            <p className="text-lg text-muted-foreground leading-relaxed">
              From raw data to a deployed model — DLWΛY replaces the notebook, the IDE,
              the dashboard, and the deploy script.
            </p>
          </motion.div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {features.map((f, i) => (
              <motion.div
                key={f.title}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.07 }}
              >
                <Card className="p-6 h-full border-border/80 hover:border-primary/40 transition-colors group">
                  <div className="h-11 w-11 rounded-lg bg-primary/10 flex items-center justify-center mb-5 group-hover:bg-primary/15 transition-colors">
                    <f.icon className="h-5 w-5 text-primary" />
                  </div>
                  <h3 className="text-base font-semibold mb-2">{f.title}</h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">{f.desc}</p>
                </Card>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Workflow */}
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

          <div className="grid md:grid-cols-3 gap-6">
            {workflow.map((w, i) => (
              <motion.div
                key={w.step}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className="relative rounded-xl border border-border bg-card p-6"
              >
                <span className="font-mono text-xs text-primary font-semibold">{w.step}</span>
                <div className="flex items-center gap-3 mt-4 mb-3">
                  <div className="h-9 w-9 rounded-lg bg-primary/10 flex items-center justify-center">
                    <w.icon className="h-4 w-4 text-primary" />
                  </div>
                  <h3 className="font-semibold">{w.title}</h3>
                </div>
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
            <div className="absolute inset-0 gradient-brand opacity-[0.07]" aria-hidden="true" />
            <div className="absolute inset-0 bg-grid bg-grid-fade pointer-events-none" aria-hidden="true" />
            <div className="relative px-8 py-20 text-center">
              <Workflow className="h-8 w-8 text-primary mx-auto mb-6" aria-hidden="true" />
              <h2 className="font-display text-3xl md:text-4xl font-bold tracking-tight mb-4">
                Find your way in.
              </h2>
              <p className="text-muted-foreground mb-10 max-w-md mx-auto text-lg">
                The Studio is one click away — no signup, no download, no GPU queue.
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                <Link href="/studio">
                  <Button size="lg" className="h-12 px-8 text-base gap-2 glow-primary">
                    Launch DLWΛY Studio <ArrowRight className="h-4 w-4" />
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
};
