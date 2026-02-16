import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import {
  Users, Target, Lightbulb, Globe, ArrowRight, Sparkles,
  Cpu, Zap, Code, BarChart3, Boxes, Rocket
} from "lucide-react";

const team = [
  { name: "Dr. Sarah Chen", role: "CEO & Co-Founder", bg: "Former Google Brain researcher with 12+ years in deep learning and neural architecture search.", initials: "SC" },
  { name: "Marcus Rodriguez", role: "CTO & Co-Founder", bg: "Ex-Meta AI infrastructure lead. Built distributed training systems serving millions of models.", initials: "MR" },
  { name: "Emily Nakamura", role: "Head of Product", bg: "Previously VP Product at Databricks. Expert in developer tools and data platform UX.", initials: "EN" },
  { name: "David Okonkwo", role: "Lead Engineer", bg: "WebGPU contributor, ex-NVIDIA. Pioneered browser-based GPU compute for ML workloads.", initials: "DO" },
];

const values = [
  { icon: Target, title: "Mission-Driven", desc: "We're on a mission to democratize AI development by removing infrastructure barriers that hold back innovation." },
  { icon: Lightbulb, title: "Innovation First", desc: "Pushing browser-based ML capabilities to their absolute limits — from WebGPU training to in-browser model deployment." },
  { icon: Users, title: "Community-Centric", desc: "Built with and for the open-source ML community. Every feature is shaped by real developer feedback." },
  { icon: Globe, title: "Accessible Globally", desc: "No GPU? No problem. Train, fine-tune, and deploy models from any device, anywhere in the world." },
];

const capabilities = [
  { icon: Code, title: "Browser IDE", desc: "Full-featured code editor with Python & JS runtimes" },
  { icon: Boxes, title: "Visual Model Builder", desc: "Drag-and-drop neural network architecture design" },
  { icon: BarChart3, title: "Data Visualization", desc: "Tableau-style dashboards with interactive charts" },
  { icon: Cpu, title: "GPU Acceleration", desc: "WebGPU-powered training at near-native speeds" },
  { icon: Zap, title: "Instant Deployment", desc: "Export and deploy models as static web apps" },
  { icon: Rocket, title: "Live Inference", desc: "Run Transformers.js models directly in the browser" },
];

const milestones = [
  { year: "2023", event: "AI Studio founded with a vision for browser-based ML" },
  { year: "2023", event: "First public beta with 500 early adopters" },
  { year: "2024", event: "WebGPU training engine launched — 10x faster inference" },
  { year: "2024", event: "10,000+ developers building models in-browser" },
  { year: "2025", event: "v2.0 released with Visual Model Builder & Data Hub" },
];

const About = () => (
  <div className="min-h-screen bg-background">
    <Navbar />

    {/* Hero */}
    <section className="pt-32 pb-20 px-6">
      <div className="container mx-auto max-w-5xl">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6 }}
        >
          <div className="flex items-center gap-3 mb-6">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-primary/10 text-primary border border-primary/20">
              <Sparkles className="h-3 w-3" /> Our Story
            </span>
          </div>
          <h1 className="text-5xl md:text-6xl lg:text-7xl font-bold tracking-tight mb-6 leading-[1.1]">
            Building the future of{" "}
            <span className="gradient-text">AI development.</span>
          </h1>
          <p className="text-lg md:text-xl text-muted-foreground leading-relaxed max-w-3xl mb-8">
            We believe the next breakthrough in AI shouldn't require a $10,000 GPU rig or a PhD in DevOps.
            AI Studio brings professional-grade machine learning tools directly to your browser —
            completely free, forever.
          </p>
          <Link to="/studio">
            <Button size="lg" className="bg-primary text-primary-foreground hover:bg-primary/90 gap-2 h-12 px-6">
              Try AI Studio Free <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        </motion.div>
      </div>
    </section>

    {/* Values */}
    <section className="py-24 px-6 bg-muted/30 border-y border-border">
      <div className="container mx-auto max-w-5xl">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="mb-12"
        >
          <h2 className="text-3xl md:text-4xl font-bold mb-4">Our Values</h2>
          <p className="text-muted-foreground max-w-2xl">
            The principles that drive everything we build.
          </p>
        </motion.div>
        <div className="grid md:grid-cols-2 gap-6">
          {values.map((v, i) => (
            <motion.div
              key={v.title}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: i * 0.1 }}
            >
              <Card className="p-6 h-full hover:border-primary/30 transition-colors group">
                <div className="flex gap-4">
                  <div className="h-12 w-12 rounded-lg bg-primary/10 flex items-center justify-center shrink-0 group-hover:bg-primary/20 transition-colors">
                    <v.icon className="h-6 w-6 text-primary" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold mb-2">{v.title}</h3>
                    <p className="text-sm text-muted-foreground leading-relaxed">{v.desc}</p>
                  </div>
                </div>
              </Card>
            </motion.div>
          ))}
        </div>
      </div>
    </section>

    {/* Capabilities */}
    <section className="py-24 px-6">
      <div className="container mx-auto max-w-5xl">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="mb-12"
        >
          <h2 className="text-3xl md:text-4xl font-bold mb-4">What we've built</h2>
          <p className="text-muted-foreground max-w-2xl">
            A complete AI/ML development environment — no downloads, no configuration, no cost.
          </p>
        </motion.div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {capabilities.map((c, i) => (
            <motion.div
              key={c.title}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: i * 0.08 }}
            >
              <Card className="p-5 hover:border-primary/30 transition-colors group">
                <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center mb-3 group-hover:bg-primary/20 transition-colors">
                  <c.icon className="h-5 w-5 text-primary" />
                </div>
                <h3 className="font-semibold mb-1">{c.title}</h3>
                <p className="text-sm text-muted-foreground">{c.desc}</p>
              </Card>
            </motion.div>
          ))}
        </div>
      </div>
    </section>

    {/* Timeline */}
    <section className="py-24 px-6 bg-muted/30 border-y border-border">
      <div className="container mx-auto max-w-3xl">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="mb-12"
        >
          <h2 className="text-3xl md:text-4xl font-bold mb-4">Our Journey</h2>
          <p className="text-muted-foreground">Key milestones in the AI Studio story.</p>
        </motion.div>
        <div className="space-y-0">
          {milestones.map((m, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, x: -20 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ delay: i * 0.1 }}
              className="flex gap-6 pb-8 last:pb-0"
            >
              <div className="flex flex-col items-center">
                <div className="h-3 w-3 rounded-full bg-primary shrink-0" />
                {i < milestones.length - 1 && <div className="w-px flex-1 bg-border mt-1" />}
              </div>
              <div className="pb-2">
                <span className="text-xs font-semibold text-primary">{m.year}</span>
                <p className="text-sm text-foreground mt-1">{m.event}</p>
              </div>
            </motion.div>
          ))}
        </div>
      </div>
    </section>

    {/* Team */}
    <section className="py-24 px-6">
      <div className="container mx-auto max-w-5xl">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="mb-12"
        >
          <h2 className="text-3xl md:text-4xl font-bold mb-4">The Team</h2>
          <p className="text-muted-foreground max-w-2xl">
            A small team of researchers, engineers, and product thinkers building the tools we wish we had.
          </p>
        </motion.div>
        <div className="grid md:grid-cols-2 gap-6">
          {team.map((t, i) => (
            <motion.div
              key={t.name}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: i * 0.1 }}
            >
              <Card className="p-6 hover:border-primary/30 transition-colors">
                <div className="flex items-start gap-4">
                  <div className="h-14 w-14 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                    <span className="text-primary font-bold text-lg">{t.initials}</span>
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold">{t.name}</h3>
                    <p className="text-sm text-primary font-medium mb-2">{t.role}</p>
                    <p className="text-sm text-muted-foreground leading-relaxed">{t.bg}</p>
                  </div>
                </div>
              </Card>
            </motion.div>
          ))}
        </div>
      </div>
    </section>

    {/* CTA */}
    <section className="py-24 px-6 bg-muted/30 border-t border-border">
      <div className="container mx-auto text-center max-w-2xl">
        <h2 className="text-3xl md:text-4xl font-bold mb-4">
          Ready to build with us?
        </h2>
        <p className="text-muted-foreground mb-8">
          AI Studio is completely free. Start building your next model in seconds.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-4">
          <Link to="/studio">
            <Button size="lg" className="bg-primary text-primary-foreground hover:bg-primary/90 gap-2 h-12 px-6">
              Open AI Studio <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <Link to="/docs">
            <Button size="lg" variant="outline" className="gap-2 h-12 px-6">
              Read the Docs
            </Button>
          </Link>
        </div>
      </div>
    </section>

    <Footer />
  </div>
);

export default About;
