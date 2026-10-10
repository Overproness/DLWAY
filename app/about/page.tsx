"use client"

import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { motion } from "framer-motion";
import Link from "next/link";
import {
  Target, Lightbulb, Users, Globe, ArrowRight, Sparkles,
} from "lucide-react";

const team = [
  {
    name: "Muhammad Wasif Shakeel",
    role: "Co-Founder",
    bg: "Data science student and full-stack developer. Works on machine learning and web applications.",
    initials: "MWS"
  },
  {
    name: "Muhammad Muntazar",
    role: "Co-Founder",
    bg: "Data science student. Works on software engineering and developer tools.",
    initials: "MM"
  },
];

const values = [
  { icon: Globe, label: "Runs in your browser" },
  { icon: Target, label: "Your data stays on your machine by default" },
  { icon: Users, label: "Built by two students" },
  { icon: Lightbulb, label: "Reads every bug report and idea" },
];

const milestones = [
  { year: "2026", event: "DLWΛY started as a way to prepare data and train models without setting anything up" },
  { year: "2026", event: "Added a desktop IDE for CUDA-accelerated training and inference" },
];

const About = () => (
  <div className="min-h-screen bg-background">
    <Navbar />

    {/* Hero */}
    <section className="pt-32 pb-16 px-6">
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
          <h1 className="font-display text-5xl md:text-6xl lg:text-7xl font-bold tracking-tight mb-6 leading-[1.1]">
            A machine learning workspace{" "}
            <span className="gradient-text">in your browser.</span>
          </h1>
          <p className="text-lg md:text-xl text-muted-foreground leading-relaxed max-w-3xl mb-10">
            DLWΛY is a place to prepare data, build models and ship them without installing
            anything. Most of the work runs in your browser, on your own computer. For heavier
            jobs you can connect a Jupyter or Kaggle server yourself.
          </p>

          <div className="flex flex-wrap items-center gap-x-10 gap-y-4 mb-10 pb-10 border-b border-border">
            {values.map((v) => (
              <div key={v.label} className="flex items-center gap-2.5 text-sm text-muted-foreground">
                <v.icon className="h-4 w-4 text-primary" />
                {v.label}
              </div>
            ))}
          </div>

          <Link href="/studio">
            <Button size="lg" className="gap-2 h-12 px-6">
              Open Studio <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        </motion.div>
      </div>
    </section>

    {/* Team — surfaced early, real founders */}
    <section className="py-20 px-6 bg-muted/30 border-y border-border">
      <div className="container mx-auto max-w-5xl">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="mb-12"
        >
          <h2 className="text-3xl md:text-4xl font-bold mb-4">The Team</h2>
          <p className="text-muted-foreground max-w-2xl">
            Two data science students building the tools we wanted when we started.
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
              <Card className="p-7 hover:border-primary/30 transition-colors">
                <div className="flex items-start gap-4">
                  <div className="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                    <span className="text-primary font-bold text-xl">{t.initials}</span>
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

    {/* Timeline */}
    <section className="py-24 px-6">
      <div className="container mx-auto max-w-3xl">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="mb-12"
        >
          <h2 className="text-3xl md:text-4xl font-bold mb-4">Our Journey</h2>
          <p className="text-muted-foreground">Key milestones in the DLWΛY story.</p>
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

    {/* CTA */}
    <section className="py-24 px-6 bg-muted/30 border-t border-border">
      <div className="container mx-auto text-center max-w-2xl">
        <h2 className="text-3xl md:text-4xl font-bold mb-4">
          Ready to build with us?
        </h2>
        <p className="text-muted-foreground mb-8">
          Start building your next model in seconds.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-4">
          <Link href="/studio">
            <Button size="lg" className="gap-2 h-12 px-6">
              Open Studio <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <Link href="/docs">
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
