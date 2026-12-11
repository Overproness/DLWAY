"use client";

// The Studio's first-run tour and getting-started guide. The tour shows itself once, the first time the Studio is opened
// in a browser; the guide (top bar) replays it and keeps a checklist of the project.

import { useCallback, useEffect, useMemo, useState } from "react";
import Guide from "@/lib/tour/Guide";
import Tour from "@/lib/tour/Tour";
import type { GuideItem, TourStep, Welcome } from "@/lib/tour/types";
import { getProjectAssets, type ProjectAssetType } from "@/lib/project-store";
import type { StudioView } from "@/lib/studio/views";

export const TOUR_SEEN_KEY = "dlway.onboarding.v1";
export const GUIDE_EVENT = "studio:guide";
export const TOUR_EVENT = "studio:tour";

const seen = () => {
  try {
    return localStorage.getItem(TOUR_SEEN_KEY) !== null;
  } catch {
    return true;
  }
};
const markSeen = () => {
  try {
    localStorage.setItem(TOUR_SEEN_KEY, "1");
  } catch {
    // Private browsing: it will be offered again, which is all that can be done.
  }
};

interface Props {
  onNavigate: (view: StudioView) => void;
  /** Modules other than Projects and Settings need a project. */
  projectOpen: boolean;
  userName?: string;
}

export function StudioOnboarding({ onNavigate, projectOpen, userName }: Props) {
  const [tour, setTour] = useState(false);
  const [guide, setGuide] = useState(false);

  useEffect(() => {
    // A moment for the Studio to draw, so the tour has something to point at.
    const forced = new URLSearchParams(window.location.search).get("tour");
    const timer = forced === "0" || (forced !== "1" && seen()) ? undefined : window.setTimeout(() => setTour(true), 900);
    const openGuide = () => setGuide(true);
    const openTour = () => {
      setGuide(false);
      setTour(true);
    };
    window.addEventListener(GUIDE_EVENT, openGuide);
    window.addEventListener(TOUR_EVENT, openTour);
    return () => {
      if (timer) window.clearTimeout(timer);
      window.removeEventListener(GUIDE_EVENT, openGuide);
      window.removeEventListener(TOUR_EVENT, openTour);
    };
  }, []);

  const close = useCallback(() => {
    markSeen();
    setTour(false);
  }, []);
  const closeGuide = useCallback(() => setGuide(false), []);

  const steps = useMemo<TourStep[]>(() => {
    // Without a project the module screens are closed: the tour then only points at their buttons.
    const show = (view: StudioView) => () => {
      if (projectOpen || view === "projects") onNavigate(view);
    };
    const at = (view: StudioView) => `[data-tour="nav-${view}"]`;
    return [
      {
        id: "projects",
        title: "Everything lives in a project",
        body: "A project holds your data, preparation steps, models, runs and dashboards together. It stays in this browser, or in a folder on your computer.",
        points: ["Start empty or from a template", "Connect a folder to keep it on disk"],
        target: at("projects"),
        before: show("projects"),
      },
      {
        id: "data",
        title: "Bring in your data",
        body: "The Data Hub imports CSV, Excel, Parquet, images, documents and more, and connects to databases. Nothing is uploaded to us.",
        points: ["Every change makes a version you can go back to", "Preview first, profile when you want the detail", "Try the Titanic or Iris sample"],
        target: at("data"),
        before: show("data"),
      },
      {
        id: "prepflow",
        title: "Clean and prepare it visually",
        body: "In PrepFlow you connect steps on a canvas: fill missing values, encode categories, scale numbers, balance classes. Each step shows its result.",
        points: ["Search by the term you know, such as one-hot or SMOTE", "Save the result as a new version of the dataset"],
        target: at("prepflow"),
        before: show("prepflow"),
      },
      {
        id: "model",
        title: "Design a model",
        body: "Drag layers onto the Model Builder and connect them. Shapes are checked as you go, and the code is written for you.",
        points: ["Train in the browser on your own graphics card", "Export to train with PyTorch on a desktop GPU"],
        target: at("model"),
        before: show("model"),
      },
      {
        id: "experiments",
        title: "Compare your runs",
        body: "Experiments lists every run with its settings and scores, so you can tell whether one is really better than another.",
        target: at("experiments"),
        before: show("experiments"),
      },
      {
        id: "dashboard",
        title: "Show what you found",
        body: "Build charts and dashboards by dragging fields, with filters and measures that update together.",
        target: at("dashboard"),
        before: show("dashboard"),
      },
      {
        id: "pipelines",
        title: "Make it repeatable",
        body: "Pipelines run the same steps again on a schedule or when new data arrives.",
        target: at("pipelines"),
        before: show("pipelines"),
      },
      {
        id: "deploy",
        title: "Ship the model",
        body: "Turn a trained model into a web page, a Python app or an API package, checked before it leaves.",
        target: at("deploy"),
        before: show("deploy"),
      },
      {
        id: "code",
        title: "Write code and notebooks",
        body: "The Explorer is a full editor with a terminal and Git. Jupyter notebooks run here, with completion and formatting, in Python inside your browser or on a server you attach.",
        points: ["Shift+Enter runs a cell", "Press ? in a notebook for all its keys"],
        target: at("code"),
        before: show("code"),
      },
      {
        id: "ai",
        title: "Ask for help at any point",
        body: "Ask AI plans a task, shows you the plan, and runs it with the same tools you use. AI is optional and everything works without it.",
        target: '[data-tour="ask-ai"]',
      },
      {
        id: "search",
        title: "Find anything",
        body: "Search every module, step, layer and chart from here, or press Ctrl+K.",
        target: '[data-tour="search"]',
      },
      {
        id: "guide",
        title: "Come back whenever you like",
        body: "The guide keeps a checklist for your project and replays this tour.",
        target: '[data-tour="guide"]',
        action: projectOpen ? { label: "Add data now", run: () => onNavigate("data") } : { label: "Create a project", run: () => onNavigate("projects") },
      },
    ];
  }, [onNavigate, projectOpen]);

  const welcome = useMemo<Welcome>(
    () => ({
      title: userName ? `Welcome to DLWAY, ${userName.split(" ")[0]}` : "Welcome to DLWAY",
      body: "Go from raw data to a working model in one place, on your own computer. Here is the whole journey; pick any stop, or take the two minute tour.",
      stations: [
        { label: "Data", hint: "Import and version it", step: "data" },
        { label: "Prepare", hint: "Clean it on a canvas", step: "prepflow" },
        { label: "Design", hint: "Draw the network", step: "model" },
        { label: "Train", hint: "On your own GPU", step: "experiments" },
        { label: "Analyse", hint: "Charts and dashboards", step: "dashboard" },
        { label: "Deploy", hint: "Apps and APIs", step: "deploy" },
      ],
      action: projectOpen ? undefined : { label: "Create a project", run: () => onNavigate("projects") },
    }),
    [onNavigate, projectOpen, userName],
  );

  if (tour) return <Tour host="web" steps={steps} welcome={welcome} onClose={close} />;
  if (!guide) return null;

  const assets = projectOpen ? getProjectAssets() : [];
  const has = (...types: ProjectAssetType[]) => assets.some((a) => types.includes(a.type));
  const items: GuideItem[] = [
    { id: "project", title: "Create or open a project", hint: "Where your work is kept", done: projectOpen, go: () => onNavigate("projects") },
    { id: "data", title: "Add a dataset", hint: "Upload a file or try a sample", done: has("dataSource", "dataset"), go: () => onNavigate("data") },
    { id: "prepare", title: "Prepare it", hint: "Clean, encode and scale in PrepFlow", done: has("prepFlow", "transformRecipe"), go: () => onNavigate("prepflow") },
    { id: "design", title: "Design a model", hint: "Start from a template in Model Builder", done: has("modelGraph"), go: () => onNavigate("model") },
    { id: "train", title: "Train it", hint: "Watch the loss fall, then compare runs", done: has("trainingRun", "modelArtifact"), go: () => onNavigate("model") },
    { id: "chart", title: "Build a dashboard", hint: "Drag fields onto a chart", done: has("visualReport"), go: () => onNavigate("dashboard") },
    { id: "ship", title: "Deploy something", hint: "A web page or app from your model", done: has("deploymentConfig"), go: () => onNavigate("deploy") },
  ];

  return (
    <Guide
      host="web"
      items={items}
      onClose={closeGuide}
      onReplay={() => {
        setGuide(false);
        setTour(true);
      }}
      extra={[
        { label: "Tutorials", run: () => window.open("/tutorials", "_blank", "noopener") },
        { label: "Docs", run: () => window.open("/docs", "_blank", "noopener") },
      ]}
    />
  );
}

export default StudioOnboarding;
