import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Boxes,
  BrainCircuit,
  ChevronDown,
  Code,
  Database,
  Rocket,
  Sparkles,
  Waypoints,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { LANDING_AUDIENCES, LANDING_FAQ, LANDING_MODULES, LANDING_PRINCIPLES, type LandingModule } from "@/lib/content/landing";

/* The home page below the 3D journey: what the product is, module by module, in ordinary
   server-rendered HTML. The journey above tells the story in six short lines over a canvas; this
   is the part a reader in a hurry, a screen reader or a search engine can take in directly.
   It scrolls normally (the snapping stops at the journey's last stop) and paints over the
   fixed scene. */

const ICONS: Record<LandingModule["icon"], LucideIcon> = {
  code: Code,
  boxes: Boxes,
  database: Database,
  workflow: Workflow,
  waypoints: Waypoints,
  book: BookOpen,
  chart: BarChart3,
  rocket: Rocket,
  tune: BrainCircuit,
  sparkles: Sparkles,
};

const EYEBROW = "mb-3 font-display text-[12.5px] font-semibold uppercase tracking-[0.15em] text-accent-text";
const H2 = "font-display text-3xl font-bold tracking-tight md:text-[2.6rem] md:leading-[1.08]";
const SECTION = "border-t border-border px-6 py-20 md:py-28";
const WRAP = "container mx-auto max-w-6xl";

const FACTS = [
  { value: "0", label: "installs, drivers or environments to set up" },
  { value: "70+", label: "data-preparation transforms in PrepFlow" },
  { value: "7", label: "database engines you can query live" },
  { value: "3", label: "runtimes in the tab: Python, JavaScript and TensorFlow.js" },
];

export function LandingOverview() {
  return (
    <div className="relative z-[2] bg-background">
      <section id="overview" aria-labelledby="overview-title" className={SECTION}>
        <div className={`${WRAP} grid gap-12 lg:grid-cols-[1.1fr_0.9fr] lg:gap-20`}>
          <div>
            <p className={EYEBROW}>What it is</p>
            <h2 id="overview-title" className={H2}>
              One workspace for the whole machine learning workflow
            </h2>
            <div className="mt-6 space-y-4 text-[17px] leading-relaxed text-muted-foreground">
              <p>
                <strong className="font-semibold text-foreground">DLWAY</strong> (short for &ldquo;Deep Learning, Your Way&rdquo;) is a
                machine learning workspace that runs entirely in your browser. Load a dataset, clean it, design a neural network, train it on
                your own GPU, chart the results and export the model, without leaving the tab and without installing anything.
              </p>
              <p>
                The work usually spread across a notebook, a visual pipeline tool, a dashboard product and a couple of dataset sites sits in
                one project here. Each module reads what the others produce, so data loaded once is ready for preparation, training and
                charting.
              </p>
            </div>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/studio"
                className="landing-brand group inline-flex items-center gap-2 rounded-[11px] px-5 py-3 text-[15px] font-semibold text-primary-foreground shadow-[0_8px_26px_hsl(var(--primary)/0.28)] transition-transform duration-200 hover:-translate-y-px"
              >
                Open Studio <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-[3px]" aria-hidden="true" />
              </Link>
              <Link
                href="/docs/quick-start"
                className="inline-flex items-center gap-2 rounded-[11px] border border-border px-5 py-3 text-[15px] font-semibold transition-colors hover:bg-muted"
              >
                Quick start guide
              </Link>
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-px self-start overflow-hidden rounded-2xl border border-border bg-border">
            {FACTS.map((fact) => (
              <div key={fact.label} className="flex flex-col-reverse gap-2 bg-card p-4 min-[380px]:p-6">
                <dt className="text-sm leading-snug text-muted-foreground">{fact.label}</dt>
                <dd className="landing-brand-text font-display text-4xl font-bold tracking-tight md:text-5xl">{fact.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section id="modules" aria-labelledby="modules-title" className={`${SECTION} bg-muted/30`}>
        <div className={WRAP}>
          <div className="max-w-2xl">
            <p className={EYEBROW}>Inside the Studio</p>
            <h2 id="modules-title" className={H2}>
              Every stage has its own tool, and they share one project
            </h2>
            <p className="mt-5 text-[17px] leading-relaxed text-muted-foreground">
              Use only the code editor, only the visual tools, or move between them. A model drawn on the canvas becomes code you can edit; a
              dataset cleaned in PrepFlow is there to train on.
            </p>
          </div>
          <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {LANDING_MODULES.map((module) => {
              const Icon = ICONS[module.icon];
              return (
                <li key={module.name}>
                  <Link
                    href={module.href}
                    className="group flex h-full flex-col rounded-2xl border border-border bg-card p-6 transition-colors hover:border-primary/40"
                  >
                    <span className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10">
                      <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
                    </span>
                    <h3 className="mb-2 font-display text-lg font-semibold">{module.name}</h3>
                    <p className="flex-1 text-sm leading-relaxed text-muted-foreground">{module.summary}</p>
                    <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-primary">
                      Read the guide
                      <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-[3px]" aria-hidden="true" />
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      <section id="local-first" aria-labelledby="local-first-title" className={SECTION}>
        <div className={WRAP}>
          <div className="max-w-2xl">
            <p className={EYEBROW}>Local first</p>
            <h2 id="local-first-title" className={H2}>
              It runs on your machine, so your data stays there
            </h2>
          </div>
          <div className="mt-12 grid gap-10 md:grid-cols-3">
            {LANDING_PRINCIPLES.map((principle, index) => (
              <div key={principle.title} className="border-t-2 border-primary/50 pt-5">
                <span className="font-mono text-xs text-muted-foreground">{String(index + 1).padStart(2, "0")}</span>
                <h3 className="mb-3 mt-2 font-display text-xl font-semibold">{principle.title}</h3>
                <p className="text-[15px] leading-relaxed text-muted-foreground">{principle.body}</p>
              </div>
            ))}
          </div>
          <p className="mt-10 text-sm text-muted-foreground">
            The details are in{" "}
            <Link href="/docs/privacy-and-storage" className="font-medium text-primary underline-offset-4 hover:underline">
              Privacy and storage
            </Link>{" "}
            and the{" "}
            <Link href="/privacy" className="font-medium text-primary underline-offset-4 hover:underline">
              privacy policy
            </Link>
            .
          </p>
        </div>
      </section>

      <section id="who-its-for" aria-labelledby="audience-title" className={`${SECTION} bg-muted/30`}>
        <div className={WRAP}>
          <div className="max-w-2xl">
            <p className={EYEBROW}>Who it is for</p>
            <h2 id="audience-title" className={H2}>
              Built for people who want to get to the model
            </h2>
          </div>
          <ul className="mt-12 grid gap-4 sm:grid-cols-2">
            {LANDING_AUDIENCES.map((audience) => (
              <li key={audience.title} className="rounded-2xl border border-border bg-card p-6">
                <h3 className="mb-2 font-display text-lg font-semibold">{audience.title}</h3>
                <p className="text-[15px] leading-relaxed text-muted-foreground">{audience.body}</p>
              </li>
            ))}
          </ul>
          <p className="mt-8 text-sm text-muted-foreground">
            New to machine learning? Start with the{" "}
            <Link href="/tutorials" className="font-medium text-primary underline-offset-4 hover:underline">
              tutorials
            </Link>
            .
            {/* Pricing is switched off for now:
            Wondering about cost? See{" "}
            <Link href="/pricing" className="font-medium text-primary underline-offset-4 hover:underline">
              pricing
            </Link>
            . */}
          </p>
        </div>
      </section>

      <section id="faq" aria-labelledby="faq-title" className={SECTION}>
        <div className={`${WRAP} grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20`}>
          <div>
            <p className={EYEBROW}>Questions</p>
            <h2 id="faq-title" className={H2}>
              Frequently asked
            </h2>
            <p className="mt-5 text-[15px] leading-relaxed text-muted-foreground">
              Something else on your mind?{" "}
              <Link href="/contact" className="font-medium text-primary underline-offset-4 hover:underline">
                Ask us
              </Link>
              .
            </p>
          </div>
          {/* Native disclosure widgets: they work without scripts, and the answers are in the page either way. */}
          <div className="divide-y divide-border border-y border-border">
            {LANDING_FAQ.map((item) => (
              <details key={item.question} className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 font-display text-lg font-semibold [&::-webkit-details-marker]:hidden">
                  <h3 className="text-left">{item.question}</h3>
                  <ChevronDown className="h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" aria-hidden="true" />
                </summary>
                <p className="max-w-[65ch] pb-6 text-[15px] leading-relaxed text-muted-foreground">{item.answer}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="start-title" className={`${SECTION} text-center`}>
        <div className="mx-auto max-w-2xl">
          <h2 id="start-title" className={H2}>
            Open a tab. <em className="landing-brand-text not-italic">Train a model.</em>
          </h2>
          <p className="mx-auto mt-5 max-w-xl text-[17px] leading-relaxed text-muted-foreground">
            Nothing to install.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link
              href="/studio"
              className="landing-brand group inline-flex items-center gap-2 rounded-[13px] px-7 py-4 text-base font-semibold text-primary-foreground shadow-[0_8px_26px_hsl(var(--primary)/0.28)] transition-transform duration-200 hover:-translate-y-px"
            >
              Open Studio <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-[3px]" aria-hidden="true" />
            </Link>
            <Link href="/docs" className="inline-flex items-center gap-2 rounded-[13px] border border-border px-7 py-4 text-base font-semibold transition-colors hover:bg-muted">
              Read the docs
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
