"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useReducedMotion } from "framer-motion";
import { ArrowDown, ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { hasHardwareWebGL } from "@/lib/hardwareWebGL";
import { isSlowConnection, onConnectionChange } from "@/lib/net/connection";
import { SnapScroller } from "./snapScroll";
import { chapterPresentation, followStage } from "./sceneMotion";
import type { ForwardPassScene } from "./forwardPassScene";
import type { SceneLayout } from "./sceneFraming";
import { Chips, EndpointCard, MetricsCard, PipelineCard, SpecCard, trainingReadout } from "./LandingCards";

/* ------------------------------------------------------------------
   The landing page (design/3d-scroll-prototype): six chapters over a
   fixed WebGL corridor, one snapped section per scroll gesture.

   Each chapter is a one-viewport scroll slot whose copy is pinned to the
   viewport and cross-faded by scroll progress, so real document scroll
   still drives everything (see snapScroll.ts). Under reduced motion the
   same markup collapses into a plain stacked page over a still frame.
   ------------------------------------------------------------------ */

const TRAIN_INDEX = 4;
const TRAINING_MS = 4200;

const H2 = "landing-heading mb-5 font-display text-[length:clamp(34px,min(4.6vw,7.2vh),58px)] font-bold leading-[1.04] tracking-[-0.022em]";
const EYEBROW = "mb-3.5 font-display text-[12.5px] font-semibold uppercase tracking-[0.15em] text-accent-text";
const COPY = "landing-description mb-[26px] max-w-[27rem] text-[16.5px] leading-[1.6] text-muted-foreground";
const LEDE = "landing-description mb-8 max-w-[30rem] text-[length:clamp(16px,1.5vw,18.5px)] leading-[1.58] text-muted-foreground";
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const BTN_PRIMARY = cn(
  "landing-action landing-brand group inline-flex items-center gap-2 rounded-[11px] px-[22px] py-[13px] text-[15px] font-semibold text-primary-foreground",
  "shadow-[0_8px_26px_hsl(var(--primary)/0.32)] transition-[transform,box-shadow] duration-200 hover:-translate-y-px hover:shadow-[0_14px_34px_hsl(var(--primary)/0.42)]",
  FOCUS,
);
const BTN_GHOST = cn(
  "landing-action inline-flex items-center gap-2 rounded-[11px] border border-border bg-foreground/[0.04] px-[22px] py-[13px] text-[15px] font-semibold text-foreground backdrop-blur-[8px] transition-colors hover:bg-foreground/[0.08]",
  FOCUS,
);
const BTN_LG = "rounded-[13px] px-7 py-4 text-base";

function Arrow() {
  return <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-[3px]" aria-hidden="true" />;
}

interface Chapter {
  id: string;
  label: string;
  side: "left" | "right";
  content: ReactNode;
}

const CHAPTERS: Chapter[] = [
  {
    id: "start",
    label: "Start",
    side: "left",
    content: (
      <>
        <p className="mb-6 inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/10 px-3.5 py-1.5 text-[13px] font-medium text-primary">
          <span className="landing-brand h-1.5 w-1.5 rounded-full" /> Introducing DLWAY
        </p>
        <h1 className="landing-title mb-[22px] font-display text-[length:clamp(42px,min(6.2vw,9vh),78px)] font-bold leading-[1.04] tracking-[-0.022em]">
          Deep learning,
          <br />
          <em className="landing-brand-text not-italic">your way.</em>
        </h1>
        <p className={LEDE}>
          A professional-grade ML workspace that lives in your browser. Write code, design architectures, train on GPU,
          ship models, without ever touching infrastructure.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link href="/studio" className={BTN_PRIMARY}>
            Open Studio <Arrow />
          </Link>
          {/* Straight into the Studio without an account (lib/guest.ts). */}
          <a href="/try" className={BTN_GHOST}>
            Try it, no sign-up
          </a>
          <Link href="/docs" className={BTN_GHOST}>
            Read the docs
          </Link>
        </div>
      </>
    ),
  },
  {
    // Matches the navbar's "/#features" link.
    id: "features",
    label: "Ingest",
    side: "left",
    content: (
      <>
        <p className={EYEBROW}>01: Ingest</p>
        <h2 className={H2}>
          Everything
          <br />
          starts as noise.
        </h2>
        <p className={COPY}>
          Pull a dataset from anywhere and it lands in the same workspace, typed, profiled, and ready to inspect.
          No loaders to write, no schemas to hand-roll.
        </p>
        <Chips items={["CSV", "Parquet", "JSONL", "Kaggle", "Hugging Face"]} />
      </>
    ),
  },
  {
    id: "prepare",
    label: "Prepare",
    side: "right",
    content: (
      <>
        <p className={EYEBROW}>02: Prepare</p>
        <h2 className={H2}>
          Then you
          <br />
          give it order.
        </h2>
        <p className={COPY}>
          Seventy-plus canonical transforms, composed into a pipeline you can read top to bottom. Every step is
          versioned, reversible, and reproducible.
        </p>
        <PipelineCard />
      </>
    ),
  },
  {
    id: "architect",
    label: "Architect",
    side: "left",
    content: (
      <>
        <p className={EYEBROW}>03: Architect</p>
        <h2 className={H2}>
          Build the
          <br />
          network, layer
          <br />
          by layer.
        </h2>
        <p className={COPY}>
          Drag, drop, connect. Shapes are inferred live as you go, so a mismatch is caught on the canvas instead of forty
          minutes into a training run.
        </p>
        <SpecCard />
      </>
    ),
  },
  {
    id: "train",
    label: "Train",
    side: "right",
    content: (
      <>
        <p className={EYEBROW}>04: Train</p>
        <h2 className={H2}>
          Watch it
          <br />
          learn, live.
        </h2>
        <p className={COPY}>
          Training runs on your own GPU, right in the tab. Loss and accuracy stream back in real time, next to the
          architecture that is producing them.
        </p>
        <MetricsCard />
      </>
    ),
  },
  {
    id: "deploy",
    label: "Deploy",
    side: "left",
    content: (
      <>
        <p className={EYEBROW}>05: Deploy</p>
        <h2 className={H2}>
          Then send it
          <br />
          into the world.
        </h2>
        <p className={COPY}>
          One trained model, many destinations. Try it in the playground, then export a quantized artifact, a browser
          bundle or a server wrapper, from the same run.
        </p>
        <EndpointCard />
        <Chips items={["Playground", "Quantized model", "Browser bundle", "Server wrapper"]} />
      </>
    ),
  },
];

const subscribeToNothing = () => () => {};
const lacksHardwareWebGL = () => !hasHardwareWebGL();
const notAsked = () => false;

/**
 * `crawler` is set by the page when the visitor is a crawler (lib/crawlers.ts). It gets the same plain
 * stacked page that reduced motion gets, and nothing else: the scene is never imported (so three.js is
 * never downloaded), no WebGL context is made, and neither the scroll driver nor the frame loop starts.
 *
 * A browser that cannot draw the scene on a graphics card (lib/hardwareWebGL.ts) gets the same page, but
 * only the browser can tell: it is found out after hydration, with one throwaway WebGL context, before
 * the scene is imported or anything else above is started. A browser on data saver or a very slow connection (lib/net/connection.ts)
 * gets it too.
 */
export function ForwardPassLanding({ crawler = false, enhanced = true }: { crawler?: boolean; enhanced?: boolean }) {
  const [sceneFailed, setSceneFailed] = useState(false);
  const reduceMotion = useReducedMotion();
  // The browser's answer never changes, so there is nothing to subscribe to. The server, and the render
  // that hydrates its markup, assume a graphics card; the render after that has the real answer. A crawler
  // is never asked: it already gets the plain page, and asking makes a WebGL context.
  const noGraphicsCard = useSyncExternalStore(subscribeToNothing, crawler ? notAsked : lacksHardwareWebGL, notAsked);
  // Data saver or a very slow link: the same plain page, so three.js and the scene (the largest download on this page) never load.
  const slowLink = useSyncExternalStore(onConnectionChange, crawler ? notAsked : isSlowConnection, notAsked);
  const plain = crawler || noGraphicsCard || slowLink || sceneFailed;
  const sceneHostRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const outroRef = useRef<HTMLElement>(null);
  const railRef = useRef<HTMLElement>(null);
  const progressRef = useRef<HTMLSpanElement>(null);
  const scrollerRef = useRef<SnapScroller | null>(null);

  useEffect(() => {
    const host = sceneHostRef.current;
    const main = mainRef.current;
    const outro = outroRef.current;
    const rail = railRef.current;
    const progressBar = progressRef.current;
    if (!main || !outro || !rail || !progressBar) return;

    const reduce = reduceMotion === true;
    const sections = Array.from(main.querySelectorAll<HTMLElement>("[data-chapter]"));
    const blocks = sections.map((s) => s.querySelector<HTMLElement>("[data-block]")!);
    const cue = main.querySelector<HTMLElement>("[data-cue]");
    const railButtons = Array.from(rail.querySelectorAll<HTMLElement>("[data-rail]"));
    const metric = (key: string) => main.querySelector<HTMLElement>(`[data-metric="${key}"]`);
    const readout = { epoch: metric("epoch"), loss: metric("loss"), acc: metric("acc"), spark: metric("spark") };

    const writeReadout = (progress: number) => {
      const r = trainingReadout(progress);
      if (readout.epoch) readout.epoch.textContent = r.epoch;
      if (readout.loss) readout.loss.textContent = r.loss;
      if (readout.acc) readout.acc.textContent = r.acc;
      readout.spark?.setAttribute("stroke-dashoffset", r.dashOffset);
    };

    // Asked here too: the first run of this effect, in the render that hydrates the page, still has the
    // server's answer, and must not start the scene (or download three.js) on the strength of it.
    if (plain || !hasHardwareWebGL()) {
      // Nothing will ever advance the readout, so show a finished run, as reduced motion does.
      writeReadout(1);
      return;
    }
    if (!host) return;

    const scroller = reduce
      ? null
      : new SnapScroller({ measure: () => [...sections, outro].map((el) => el.getBoundingClientRect().top + window.scrollY) });
    scroller?.attach();
    scrollerRef.current = scroller;

    /* ---------------- scene ---------------- */

    const isDark = () => document.documentElement.classList.contains("dark");
    const still = { x: 0, y: 0 };
    let scene: ForwardPassScene | null = null;
    let disposed = false;
    // Reduced motion never flies: one composed frame, redrawn only when something invalidates it.
    const drawStill = () => {
      if (reduce) scene?.frame(0, 0, still, false);
    };

    // Where each chapter's copy sits, so the scene can frame that chapter's subject clear of it.
    // Read from layout offsets: the boxes on screen are being moved about by the cross-fade.
    // Reduced motion scrolls the copy over a still frame, so there is nothing fixed to frame around.
    let layout: SceneLayout | null = null;
    const measureLayout = () => {
      if (reduce) return;
      const area = blocks[0]?.offsetParent;
      if (!(area instanceof HTMLElement)) return;
      layout = {
        width: host.clientWidth,
        height: host.clientHeight,
        top: area.getBoundingClientRect().top,
        copy: blocks.map((block) => {
          const box = (block.offsetParent as HTMLElement).getBoundingClientRect();
          const left = box.left + block.offsetLeft;
          const top = box.top + block.offsetTop;
          return { left, top, right: left + block.offsetWidth, bottom: top + block.offsetHeight };
        }),
      };
      scene?.setLayout(layout);
    };

    import("./forwardPassScene").then(({ createForwardPassScene }) => {
      if (disposed) return;
      scene = createForwardPassScene(host, isDark());
      if (!scene) { setSceneFailed(true); return; }
      scene.resize(host.clientWidth, host.clientHeight);
      scene?.setLayout(layout);
      drawStill();
    }).catch(() => { if (!disposed) setSceneFailed(true); });

    // The theme lives on <html>'s class (a system-theme change flips it without a React render).
    const themeObserver = new MutationObserver(() => {
      scene?.setTheme(isDark());
      drawStill();
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    // Page height for the progress bar, measured when it can change instead of on every frame:
    // asking for it right after the frame's style writes makes the browser lay out again.
    let scrollable = 0;
    const measurePage = () => {
      scrollable = document.documentElement.scrollHeight - window.innerHeight;
    };
    const resizeObserver = new ResizeObserver(() => {
      scene?.resize(host.clientWidth, host.clientHeight);
      measurePage();
      measureLayout();
      drawStill();
    });
    resizeObserver.observe(host);
    const pageObserver = new ResizeObserver(measurePage);
    pageObserver.observe(document.body);
    measurePage();
    // Copy also reflows on its own, when the web fonts arrive.
    const copyObserver = new ResizeObserver(measureLayout);
    for (const block of blocks) copyObserver.observe(block);
    measureLayout();

    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.ty = -((e.clientY / window.innerHeight) * 2 - 1);
    };
    const resetPointer = () => { pointer.tx = pointer.ty = 0; };

    /* ---------------- per-frame overlays ---------------- */

    const written = blocks.map(() => ({ opacity: -1, shift: NaN }));
    let lastActive = -1;
    let lastRailVisible: boolean | null = null;
    let lastProgress = "";
    let trainingStart = -1;
    let lastTraining = -1;

    function updateOverlays(stage: number, now: number, pageProgress: string) {
      blocks.forEach((block, i) => {
        // Outgoing copy lifts away, incoming copy rises into place; both are gone mid-flight.
        const { opacity, shift } = chapterPresentation(stage, i);
        const prev = written[i];
        if (prev.opacity === opacity && prev.shift === shift) return;
        prev.opacity = opacity;
        prev.shift = shift;
        block.style.opacity = String(opacity);
        block.style.transform = `translate3d(0,${shift}px,0)`;
        block.style.visibility = opacity < 0.01 ? "hidden" : "visible";
        if (i === 0 && cue) cue.style.opacity = String(opacity);
      });

      // "Watch it learn, live": the run starts as the chapter arrives and replays on every visit.
      const fromTrain = Math.abs(stage - TRAIN_INDEX);
      if (fromTrain < 0.5 && trainingStart < 0) trainingStart = now;
      else if (fromTrain > 0.75) trainingStart = -1;
      const training = trainingStart < 0 ? 0 : Math.min(1, (now - trainingStart) / TRAINING_MS);
      if (training !== lastTraining) {
        lastTraining = training;
        writeReadout(training);
      }

      const active = Math.min(blocks.length - 1, Math.max(0, Math.round(stage)));
      if (active !== lastActive) {
        lastActive = active;
        railButtons.forEach((b, i) => (b.dataset.active = String(i === active)));
      }
      const railVisible = stage > 0.4 && stage < blocks.length - 0.5;
      if (railVisible !== lastRailVisible) {
        lastRailVisible = railVisible;
        rail!.dataset.visible = String(railVisible);
      }
      if (pageProgress !== lastProgress) {
        lastProgress = pageProgress;
        if (enhanced) progressBar!.style.transform = `scaleX(${parseFloat(pageProgress) / 100})`;
        else progressBar!.style.width = pageProgress;
      }
    }

    let raf = 0;
    let resumeFrame: (() => void) | undefined;
    let sceneVisible = true;
    const visibilityObserver = enhanced ? new IntersectionObserver(([entry]) => {
      sceneVisible = entry.isIntersecting;
      if (sceneVisible) resumeFrame?.();
    }) : null;
    visibilityObserver?.observe(main);
    const onVisibility = () => { if (!document.hidden) resumeFrame?.(); };
    document.addEventListener("visibilitychange", onVisibility);
    if (reduce) {
      // Nothing will ever advance the readout, so show a finished run rather than one that never started.
      writeReadout(1);
    } else {
      let smoothStage = scroller!.progress();
      let last = performance.now();
      const frame = (now: number) => {
        raf = 0;
        if (enhanced && (document.hidden || !sceneVisible)) return;
        const elapsed = Math.min(0.25, (now - last) / 1000);
        const dt = Math.min(0.05, elapsed);
        last = now;

        const pageProgress = `${(scrollable > 0 ? (window.scrollY / scrollable) * 100 : 0).toFixed(2)}%`;
        const target = scroller!.progress();

        // A light follow on top of the eased section animation: it absorbs raw jumps
        // (anchors, scrollbar drags) without making snapped flights feel laggy.
        smoothStage = followStage(smoothStage, target, elapsed);
        pointer.x += (pointer.tx - pointer.x) * (1 - Math.exp(-elapsed * 3.5));
        pointer.y += (pointer.ty - pointer.y) * (1 - Math.exp(-elapsed * 3.5));

        updateOverlays(smoothStage, now, pageProgress);
        scene?.frame(smoothStage, dt, pointer, true);
        raf = requestAnimationFrame(frame);
      };
      resumeFrame = () => {
        if (!raf && !disposed) { last = performance.now(); raf = requestAnimationFrame(frame); }
      };
      window.addEventListener("pointermove", onPointerMove, { passive: true });
      document.documentElement.addEventListener("pointerleave", resetPointer);
      window.addEventListener("blur", resetPointer);
      raf = requestAnimationFrame(frame);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      visibilityObserver?.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      scroller?.detach();
      scrollerRef.current = null;
      themeObserver.disconnect();
      resizeObserver.disconnect();
      pageObserver.disconnect();
      copyObserver.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", resetPointer);
      window.removeEventListener("blur", resetPointer);
      scene?.dispose();
      // Hand styling back to CSS, which matters if the motion preference flips while the page is open.
      for (const block of blocks) {
        block.style.removeProperty("opacity");
        block.style.removeProperty("transform");
        block.style.removeProperty("visibility");
      }
      cue?.style.removeProperty("opacity");
    };
  }, [reduceMotion, plain, enhanced]);

  return (
    <div className="landing-root relative" data-plain={plain ? "" : undefined}>
      <div className="landing-backdrop fixed inset-0" aria-hidden="true" />
      {/* The scene's canvas goes in here. A plain page has no scene, so it has no host either. */}
      {!plain && <div ref={sceneHostRef} className="fixed inset-0" aria-hidden="true" />}
      <div className="landing-atmosphere pointer-events-none fixed inset-0 z-[1]" aria-hidden="true" />

      <div className="fixed inset-x-0 top-0 z-[60] h-0.5 bg-foreground/[0.07]" aria-hidden="true">
        <span ref={progressRef} className={cn("landing-brand block h-full", enhanced ? "w-full origin-left scale-x-0" : "w-0")} />
      </div>

      {/* Pointer shortcut only; keyboard users step through with the arrow and page keys. */}
      <nav
        ref={railRef}
        aria-hidden="true"
        data-visible="false"
        className="group/rail fixed right-[26px] top-1/2 z-[45] hidden -translate-y-1/2 flex-col gap-1 opacity-0 transition-opacity duration-400 data-[visible=true]:opacity-100 data-[visible=false]:pointer-events-none min-[1080px]:flex motion-reduce:!hidden plain:!hidden"
      >
        {CHAPTERS.map((chapter, i) => (
          <button
            key={chapter.id}
            type="button"
            tabIndex={-1}
            data-rail
            data-active={i === 0}
            onClick={() => scrollerRef.current?.goTo(i)}
            className="group/item flex items-center justify-end gap-2.5 py-[5px] text-[11.5px] uppercase tracking-[0.09em] text-muted-foreground data-[active=true]:text-foreground"
          >
            <span className="translate-x-1.5 opacity-0 transition-[opacity,transform] duration-250 group-hover/rail:translate-x-0 group-hover/rail:opacity-100 group-data-[active=true]/item:translate-x-0 group-data-[active=true]/item:opacity-100">
              {chapter.label}
            </span>
            <i className="h-0.5 w-[22px] rounded-sm bg-foreground/[0.22] transition-[width,background-color] duration-250 group-data-[active=true]/item:w-[34px] group-data-[active=true]/item:bg-[linear-gradient(120deg,hsl(var(--primary)),hsl(var(--accent)))]" />
          </button>
        ))}
      </nav>

      <div ref={mainRef} className="relative z-[2]">
        {CHAPTERS.map((chapter, i) => (
          <section
            key={chapter.id}
            id={chapter.id}
            data-chapter
            aria-label={chapter.label}
            className="relative h-svh motion-reduce:h-auto plain:h-auto motion-reduce:py-[12vh] plain:py-[12vh]"
          >
            <div className="pointer-events-none fixed inset-0 pt-16 motion-reduce:static plain:static motion-reduce:pt-0 plain:pt-0">
              {/* Beside the scene on landscape screens. On phones and portrait tablets the copy sits
                  low and the scene frames each subject above it (sceneFraming.ts). */}
              <div
                className={cn(
                  "landing-chapter-layout container relative mx-auto flex h-full px-6 pb-[12vh] md:landscape:pb-0 motion-reduce:h-auto plain:h-auto motion-reduce:items-start plain:items-start motion-reduce:pb-0 plain:pb-0",
                  chapter.side === "right" && "md:landscape:justify-end motion-reduce:justify-start plain:justify-start",
                )}
              >
                <div
                  data-block
                  className={cn(
                    "landing-copy pointer-events-auto max-w-[33rem] will-change-[opacity,transform] motion-reduce:!visible plain:!visible motion-reduce:!transform-none plain:!transform-none motion-reduce:!opacity-100 plain:!opacity-100",
                    // Low on the screen, or centred beside the scene. Auto margins rather than
                    // align-items: copy taller than a short screen then starts below the header
                    // and runs off the bottom, instead of disappearing under the header.
                    "mt-auto md:landscape:mb-auto",
                    // Right-hand copy keeps out from under the chapter rail (about 170px of the right
                    // edge) where the page margin is narrower than that.
                    chapter.side === "right" && "min-[1080px]:mr-[max(0px,170px_-_50vw_+_50%)]",
                    // Hidden until the scroll driver takes over, so nothing flashes on first paint.
                    i > 0 && "invisible opacity-0",
                  )}
                >
                  {chapter.content}
                </div>
                {i === 0 && (
                  <div
                    data-cue
                    aria-hidden="true"
                    className="absolute bottom-[6vh] left-6 flex items-center gap-3 text-[11.5px] uppercase tracking-[0.14em] text-muted-foreground motion-reduce:hidden plain:hidden"
                  >
                    <span>Scroll to enter</span>
                    <i className="block h-px w-11 bg-[linear-gradient(90deg,hsl(var(--muted-foreground)),transparent)] animate-[landing-cue_2s_ease-in-out_infinite]" />
                  </div>
                )}
              </div>
            </div>
          </section>
        ))}
      </div>

      <section
        ref={outroRef}
        id="get-started"
        aria-label="Get started"
        className="relative z-[2] grid min-h-[92vh] place-items-center px-6 text-center"
      >
        <div className="max-w-[40rem]">
          <h2 className={H2}>
            Start building,
            <br />
            <em className="landing-brand-text not-italic">your way.</em>
          </h2>
          <p className={cn(LEDE, "mx-auto mb-[34px]")}>
            Nothing to install and no infrastructure to babysit.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link href="/studio" className={cn(BTN_PRIMARY, BTN_LG)}>
              Open Studio <Arrow />
            </Link>
            <a href="/try" className={cn(BTN_GHOST, BTN_LG)}>
              Try it, no sign-up
            </a>
            <Link href="/contact" className={cn(BTN_GHOST, BTN_LG)}>
              Talk to us
            </Link>
          </div>
          {/* The journey ends here; the plain-language tour of the product starts below. */}
          <a
            href="#overview"
            className={cn(
              "mt-12 inline-flex items-center gap-2 rounded-md text-[13px] font-medium uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:text-foreground",
              FOCUS,
            )}
          >
            See everything inside <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      </section>
    </div>
  );
}
