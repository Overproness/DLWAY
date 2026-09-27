"use client";

import { useMemo, useState } from "react";
import { Navbar } from "@/components/layout/Navbar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useAccountStore } from "@/lib/account-store";
import Link from "next/link";
import {
  Search, ChevronRight, ChevronDown, BookOpen, Layers,
  Rocket, Copy, Check, Clock,
} from "lucide-react";

interface DocPage {
  slug: string;
  title: string;
  readTime: string;
  content: string;
}

interface DocGroup {
  title: string;
  icon: typeof BookOpen;
  items: DocPage[];
}

const docGroups: DocGroup[] = [
  {
    title: "Getting Started",
    icon: BookOpen,
    items: [
      {
        slug: "introduction",
        title: "Introduction",
        readTime: "3 min read",
        content: `## What is DLWΛY?
DLWΛY is a browser-based development environment for machine learning and AI work. It combines a Monaco-powered code editor, a visual model builder, a data ingestion hub, and deployment tooling, all running client-side, in a single tab.

## Key features
- **Code Editor:** Monaco-powered editor with Python and JavaScript runtimes, multi-file workspaces, and an integrated terminal
- **Visual Model Builder:** drag-and-drop neural network design that exports real TensorFlow.js, Keras, or PyTorch code
- **Data Hub:** ingest CSV, Parquet, images, or entire folders, with parsing that runs off the main thread
- **Dashboard:** Tableau-style chart building plus live training metrics

## Browser-based execution
Python uses Pyodide (a full CPython build compiled to WebAssembly) by default, and local models train using TensorFlow.js with WebGL or WebGPU acceleration. You can explicitly attach a trusted Kaggle or Jupyter server for remote Python compute; remote runs send code—and, when enabled, changed project text files—to that server. JavaScript and TensorFlow.js remain in the browser, while Model Builder lets you choose browser TF.js or native TensorFlow/scikit-learn on the attached kernel.

## Next steps
Continue to Quick Start to create your first project.`,
      },
      {
        slug: "quick-start",
        title: "Quick Start",
        readTime: "5 min read",
        content: `## Create a project
Open the Studio and choose **New Project**. Pick a starting template: TensorFlow.js + WebGPU, Python Data Science, React + TypeScript, or start from an empty project.

## Write or design
Use the Code Editor to write Python or JavaScript directly, or switch to the Model Builder to assemble a network visually by dragging layers onto the canvas and connecting them.

\`\`\`python
import torch
import torch.nn as nn

class NeuralNetwork(nn.Module):
    def __init__(self):
        super().__init__()
        self.layers = nn.Sequential(
            nn.Linear(784, 512),
            nn.ReLU(),
            nn.Linear(512, 10),
        )

    def forward(self, x):
        return self.layers(x)
\`\`\`

## Train
Run training from the Code Editor or the Model Builder's Train button. Browser runs use a dedicated worker; when Jupyter · Python is selected, generated native Python executes on the shared remote kernel and streams its output back to the terminal.

## Ship
Open the Deployment panel to export a quantized model, a browser bundle, or a server wrapper.`,
      },
      {
        slug: "browser-requirements",
        title: "Browser Requirements",
        readTime: "2 min read",
        content: `## Recommended browsers
DLWΛY works best on browsers with WebGPU support:
- Chrome 113+ (recommended)
- Edge 113+
- Firefox Nightly (WebGPU experimental)

## Without WebGPU
Training and inference automatically fall back to WebGL, which is supported everywhere. WebGPU is faster for larger models but not required.

## Hardware
No dedicated GPU is required. Training speed scales with whatever GPU your browser can access via WebGL/WebGPU; CPU-only devices work, just slower.`,
      },
    ],
  },
  {
    title: "Core Concepts",
    icon: Layers,
    items: [
      {
        slug: "code-editor",
        title: "Code Editor",
        readTime: "4 min read",
        content: `## Monaco, in the browser
The Code Editor is built on Monaco (the same editor that powers VS Code): multi-file workspaces, split view, a command palette, and an integrated terminal.

## Runtimes
- **Python:** via Pyodide, a full CPython build compiled to WebAssembly
- **JavaScript:** sandboxed execution for TensorFlow.js and general scripting

## Working with files
Open a folder from disk, create new files from the explorer, and DLWΛY mirrors your project to a local \`.dlway/project.json\` manifest so state survives a refresh.`,
      },
      {
        slug: "model-builder",
        title: "Visual Model Builder",
        readTime: "5 min read",
        content: `## Designing visually
Drag layers from the palette (Dense, Conv2D, Embedding, Attention, and dozens more) onto the canvas and connect them to define a forward pass.

## Live feedback
As you connect layers, DLWΛY infers tensor shapes and estimates parameter count and memory footprint in real time, so architecture mistakes surface before you train.

## Exporting code
Click **Generate Code** to export a clean, readable TensorFlow.js, Keras, or PyTorch model, including training boilerplate, that you can keep editing by hand in the Code Editor.`,
      },
      {
        slug: "data-hub",
        title: "Data Hub",
        readTime: "3 min read",
        content: `## Connecting data
Open individual files, an entire folder, or connect a live database (Postgres, MySQL, MongoDB, Snowflake, BigQuery, and more). Dozens of formats are supported, including CSV, Parquet, Arrow, COCO/YOLO annotations, and DICOM.

## Preview and filter
Datasets render in a responsive, virtualized grid. Parsing happens in a dedicated Web Worker so large files don't block the interface.

## Using data elsewhere
Once a dataset is loaded, it becomes available to the Model Builder for training and to the Dashboard for chart building, with no re-uploading.`,
      },
    ],
  },
  {
    title: "Shipping",
    icon: Rocket,
    items: [
      {
        slug: "training-metrics",
        title: "Training & Metrics",
        readTime: "3 min read",
        content: `## Live metrics
Training runs in a dedicated Web Worker. Loss, accuracy, and resource usage (CPU, memory, GPU context) stream live to the Dashboard as training progresses.

## Checkpoints
Save checkpoints during a run and resume later, or compare metrics across runs directly in the Dashboard.`,
      },
      {
        slug: "deployment",
        title: "Deployment",
        readTime: "3 min read",
        content: `## Export formats
The Deployment panel exports a trained model as a quantized artifact, a static browser bundle, or a server-side wrapper, depending on where you plan to run inference.

## What happens to your data
Export is explicit and local: nothing leaves your machine until you choose to download or publish it.`,
      },
    ],
  },
];

const allPages = docGroups.flatMap((g) => g.items);

function slugifyHeading(text: string) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

function renderContent(content: string, onCopy: (code: string) => void, copiedCode: string | null) {
  const lines = content.split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("## ")) {
      const text = line.slice(3);
      blocks.push(
        <h2 key={i} id={slugifyHeading(text)} className="text-2xl font-bold mt-10 mb-4 scroll-mt-24">
          {text}
        </h2>
      );
      i++;
    } else if (line.startsWith("```")) {
      const lang = line.slice(3);
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      const code = codeLines.join("\n");
      blocks.push(
        <div key={i} className="rounded-lg border border-border overflow-hidden my-6">
          <div className="flex items-center justify-between px-4 py-2 bg-muted/50 border-b border-border">
            <span className="text-xs text-muted-foreground font-mono">{lang || "code"}</span>
            <Button variant="ghost" size="sm" className="h-7 gap-1.5 text-xs" onClick={() => onCopy(code)}>
              {copiedCode === code ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedCode === code ? "Copied" : "Copy"}
            </Button>
          </div>
          <pre className="p-4 overflow-x-auto font-mono text-sm leading-relaxed">
            {codeLines.map((l, j) => (
              <div key={j} className={l.trim().startsWith("#") ? "text-muted-foreground" : "text-foreground"}>
                {l || " "}
              </div>
            ))}
          </pre>
        </div>
      );
    } else if (line.startsWith("- ")) {
      const items: string[] = [];
      while (i < lines.length && lines[i].startsWith("- ")) {
        items.push(lines[i].slice(2));
        i++;
      }
      blocks.push(
        <ul key={i} className="space-y-2 text-muted-foreground mb-6">
          {items.map((item, j) => {
            const match = item.match(/^\*\*(.+?)\*\*\s*(.*)$/);
            return (
              <li key={j} className="flex items-start gap-2">
                <div className="h-1.5 w-1.5 rounded-full bg-primary mt-2 shrink-0" />
                <span>
                  {match ? (
                    <>
                      <strong className="text-foreground">{match[1]}</strong> {match[2]}
                    </>
                  ) : (
                    item
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      );
    } else if (line.trim() === "") {
      i++;
    } else {
      blocks.push(
        <p key={i} className="text-muted-foreground leading-relaxed mb-4">
          {line}
        </p>
      );
      i++;
    }
  }
  return blocks;
}

const Docs = () => {
  const [activeSlug, setActiveSlug] = useState("introduction");
  const [expandedGroups, setExpandedGroups] = useState<string[]>(docGroups.map((g) => g.title));
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const user = useAccountStore((s) => s.user);

  const activePage = allPages.find((p) => p.slug === activeSlug) ?? allPages[0];

  const filteredGroups = useMemo(() => {
    if (!search.trim()) return docGroups;
    const q = search.toLowerCase();
    return docGroups
      .map((g) => ({ ...g, items: g.items.filter((p) => p.title.toLowerCase().includes(q)) }))
      .filter((g) => g.items.length > 0);
  }, [search]);

  const toc = useMemo(
    () =>
      activePage.content
        .split("\n")
        .filter((l) => l.startsWith("## "))
        .map((l) => l.slice(3)),
    [activePage]
  );

  const toggleGroup = (title: string) => {
    setExpandedGroups((prev) => (prev.includes(title) ? prev.filter((g) => g !== title) : [...prev, title]));
  };

  const handleCopy = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const currentIndex = allPages.findIndex((p) => p.slug === activeSlug);
  const nextPage = allPages[currentIndex + 1];

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <div className="pt-16 flex h-[calc(100vh-4rem)]">
        {/* Left Sidebar */}
        <aside className="w-72 border-r border-border bg-card hidden lg:flex flex-col">
          <div className="p-4 border-b border-border">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search docs..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 h-9 text-sm"
              />
            </div>
          </div>
          <ScrollArea className="flex-1 p-4">
            {filteredGroups.length === 0 ? (
              <p className="text-sm text-muted-foreground px-1">No results for &quot;{search}&quot;.</p>
            ) : (
              filteredGroups.map((group) => (
                <div key={group.title} className="mb-4">
                  <button
                    onClick={() => toggleGroup(group.title)}
                    className="flex items-center gap-2 w-full text-sm font-semibold mb-2 hover:text-foreground text-muted-foreground"
                  >
                    {expandedGroups.includes(group.title) || search ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    <group.icon className="h-4 w-4" />
                    {group.title}
                  </button>
                  {(expandedGroups.includes(group.title) || search) && (
                    <div className="ml-6 space-y-1">
                      {group.items.map((item) => (
                        <button
                          key={item.slug}
                          onClick={() => setActiveSlug(item.slug)}
                          className={`block w-full text-left text-sm py-1.5 px-3 rounded-md transition-colors ${
                            activeSlug === item.slug
                              ? "bg-primary/10 text-primary font-medium"
                              : "text-muted-foreground hover:text-foreground hover:bg-muted"
                          }`}
                        >
                          {item.title}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </ScrollArea>
          <div className="p-4 border-t border-border">
            {user ? (
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold text-xs">
                  {user.name?.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "U"}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">{user.name}</div>
                  <div className="text-xs text-muted-foreground truncate">{user.email}</div>
                </div>
              </div>
            ) : (
              <Link href="/login" className="text-sm text-primary hover:underline">
                Sign in for a personalized workspace
              </Link>
            )}
          </div>
        </aside>

        {/* Main Content */}
        <main className="flex-1 overflow-auto">
          <div className="max-w-3xl mx-auto px-8 py-8">
            <div className="flex items-center gap-2 text-sm text-muted-foreground mb-6">
              <span>Docs</span>
              <ChevronRight className="h-3.5 w-3.5" />
              <span className="text-foreground">{activePage.title}</span>
            </div>

            <div className="flex items-center gap-4 text-xs text-muted-foreground mb-8">
              <div className="flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" /> {activePage.readTime}
              </div>
            </div>

            <h1 className="font-display text-4xl font-bold tracking-tight mb-6">{activePage.title}</h1>

            <div className="max-w-none">{renderContent(activePage.content, handleCopy, copiedCode)}</div>

            <div className="flex items-center justify-between mt-16 pt-8 border-t border-border">
              <div />
              {nextPage && (
                <button
                  onClick={() => setActiveSlug(nextPage.slug)}
                  className="flex items-center gap-2 text-sm text-primary hover:underline"
                >
                  {nextPage.title} <ChevronRight className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </main>

        {/* Right TOC */}
        {toc.length > 0 && (
          <aside className="w-56 border-l border-border hidden xl:block p-6 pt-8">
            <h4 className="text-xs font-semibold uppercase text-muted-foreground mb-4 tracking-wider">On This Page</h4>
            <nav className="space-y-2">
              {toc.map((item) => (
                <a
                  key={item}
                  href={`#${slugifyHeading(item)}`}
                  className="block text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  {item}
                </a>
              ))}
            </nav>
          </aside>
        )}
      </div>
    </div>
  );
};

export default Docs;
