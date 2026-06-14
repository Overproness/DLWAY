"use client";

import { useState } from "react";
import { Navbar } from "@/components/layout/Navbar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Search, ChevronRight, ChevronDown, BookOpen, Code, Layers,
  Rocket, FileText, Terminal, Copy, Check, Clock, ArrowLeft, ArrowRight
} from "lucide-react";

const sidebarNav = [
  {
    title: "Getting Started",
    icon: BookOpen,
    items: [
      { title: "Introduction", slug: "introduction" },
      { title: "Quick Start", slug: "quick-start" },
      { title: "Installation", slug: "installation" },
    ],
  },
  {
    title: "Core Concepts",
    icon: Layers,
    items: [
      { title: "Architecture", slug: "architecture" },
      { title: "Training LLMs", slug: "training-llms" },
      { title: "Deployment", slug: "deployment" },
    ],
  },
  {
    title: "API Reference",
    icon: Code,
    items: [
      { title: "REST API", slug: "rest-api" },
      { title: "Python SDK", slug: "python-sdk" },
    ],
  },
];

const tocItems = [
  "What is DLWΛY?",
  "Key Features",
  "Browser-Based Training",
  "Getting Started",
  "Prerequisites",
  "Next Steps",
];

const codeBlock = `# Install the DLWΛY SDK
pip install DLWΛY-sdk

# Initialize a new project
from ai_studio import Project

project = Project.create("my-first-model")
project.add_dataset("mnist", source="builtin")

# Define and train a model
model = project.create_model("classifier")
model.add_layer("dense", units=128, activation="relu")
model.add_layer("dense", units=10, activation="softmax")

model.train(epochs=10, batch_size=32)
print(f"Accuracy: {model.evaluate()['accuracy']:.2%}")`;

const Docs = () => {
  const [activeSlug, setActiveSlug] = useState("introduction");
  const [expandedGroups, setExpandedGroups] = useState<string[]>(["Getting Started", "Core Concepts", "API Reference"]);
  const [copied, setCopied] = useState(false);

  const toggleGroup = (title: string) => {
    setExpandedGroups((prev) =>
      prev.includes(title) ? prev.filter((g) => g !== title) : [...prev, title]
    );
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(codeBlock);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <div className="pt-16 flex h-[calc(100vh-4rem)]">
        {/* Left Sidebar */}
        <aside className="w-72 border-r border-border bg-card hidden lg:flex flex-col">
          <div className="p-4 border-b border-border">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input placeholder="Search docs..." className="pl-9 h-9 text-sm" />
            </div>
          </div>
          <ScrollArea className="flex-1 p-4">
            {sidebarNav.map((group) => (
              <div key={group.title} className="mb-4">
                <button
                  onClick={() => toggleGroup(group.title)}
                  className="flex items-center gap-2 w-full text-sm font-semibold mb-2 hover:text-foreground text-muted-foreground"
                >
                  {expandedGroups.includes(group.title) ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  <group.icon className="h-4 w-4" />
                  {group.title}
                </button>
                {expandedGroups.includes(group.title) && (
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
            ))}
          </ScrollArea>
          <div className="p-4 border-t border-border">
            <div className="flex items-center gap-3">
              <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold text-xs">
                JD
              </div>
              <div>
                <div className="text-sm font-medium">Jane Doe</div>
                <div className="text-xs text-muted-foreground">Pro Plan</div>
              </div>
            </div>
          </div>
        </aside>

        {/* Main Content */}
        <main className="flex-1 overflow-auto">
          <div className="max-w-3xl mx-auto px-8 py-8">
            {/* Breadcrumb */}
            <div className="flex items-center gap-2 text-sm text-muted-foreground mb-6">
              <span>Docs</span>
              <ChevronRight className="h-3.5 w-3.5" />
              <span>Getting Started</span>
              <ChevronRight className="h-3.5 w-3.5" />
              <span className="text-foreground">Introduction</span>
            </div>

            <div className="flex items-center gap-4 text-xs text-muted-foreground mb-8">
              <div className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> 5 min read</div>
              <span>Last updated: Feb 10, 2025</span>
            </div>

            <h1 className="font-display text-4xl font-bold tracking-tight mb-6">Introduction to DLWΛY</h1>

            <div className="prose prose-neutral dark:prose-invert max-w-none">
              <h2 id="what" className="text-2xl font-bold mt-10 mb-4">What is DLWΛY?</h2>
              <p className="text-muted-foreground leading-relaxed mb-4">
                DLWΛY is a browser-based integrated development environment specifically designed
                for machine learning and artificial intelligence workflows. It combines a powerful
                code editor, visual model builder, data preprocessing tools, and deployment
                capabilities — all running directly in your web browser.
              </p>

              <h2 id="features" className="text-2xl font-bold mt-10 mb-4">Key Features</h2>
              <ul className="space-y-2 text-muted-foreground mb-6">
                <li className="flex items-start gap-2">
                  <div className="h-1.5 w-1.5 rounded-full bg-primary mt-2 shrink-0" />
                  <span><strong className="text-foreground">Code Editor</strong> — Monaco-powered editor with Python and JavaScript support</span>
                </li>
                <li className="flex items-start gap-2">
                  <div className="h-1.5 w-1.5 rounded-full bg-primary mt-2 shrink-0" />
                  <span><strong className="text-foreground">Visual Model Builder</strong> — Drag-and-drop neural network architecture design</span>
                </li>
                <li className="flex items-start gap-2">
                  <div className="h-1.5 w-1.5 rounded-full bg-primary mt-2 shrink-0" />
                  <span><strong className="text-foreground">Data Hub</strong> — Upload, preview, and preprocess datasets in-browser</span>
                </li>
                <li className="flex items-start gap-2">
                  <div className="h-1.5 w-1.5 rounded-full bg-primary mt-2 shrink-0" />
                  <span><strong className="text-foreground">Dashboard</strong> — Real-time training metrics and advanced visualizations</span>
                </li>
              </ul>

              <h2 id="browser" className="text-2xl font-bold mt-10 mb-4">Browser-Based Training</h2>
              <p className="text-muted-foreground leading-relaxed mb-6">
                Leveraging WebGPU and WebAssembly, DLWΛY enables near-native performance
                for model training and inference. No GPU drivers, no CUDA installations — just
                open your browser and start building.
              </p>

              <h2 id="getting-started" className="text-2xl font-bold mt-10 mb-4">Getting Started</h2>
              <p className="text-muted-foreground leading-relaxed mb-4">
                The fastest way to get started is with the DLWΛY SDK:
              </p>

              {/* Code Block */}
              <div className="rounded-lg border border-border overflow-hidden mb-6">
                <div className="flex items-center justify-between px-4 py-2 bg-muted/50 border-b border-border">
                  <span className="text-xs text-muted-foreground font-mono">Python</span>
                  <Button variant="ghost" size="sm" className="h-7 gap-1.5 text-xs" onClick={handleCopy}>
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? "Copied" : "Copy"}
                  </Button>
                </div>
                <pre className="p-4 overflow-x-auto font-mono text-sm leading-relaxed">
                  {codeBlock.split("\n").map((line, i) => (
                    <div key={i} className={line.startsWith("#") ? "text-muted-foreground" : "text-foreground"}>
                      {line || "\u00A0"}
                    </div>
                  ))}
                </pre>
              </div>

              <h2 id="prerequisites" className="text-2xl font-bold mt-10 mb-4">Prerequisites</h2>
              <p className="text-muted-foreground leading-relaxed mb-4">
                DLWΛY works best on modern browsers with WebGPU support:
              </p>
              <ul className="space-y-1 text-muted-foreground mb-6 ml-4">
                <li>• Chrome 113+ (recommended)</li>
                <li>• Edge 113+</li>
                <li>• Firefox Nightly (experimental)</li>
              </ul>

              <h2 id="next" className="text-2xl font-bold mt-10 mb-4">Next Steps</h2>
              <p className="text-muted-foreground leading-relaxed">
                Ready to build? Head over to the{" "}
                <span className="text-primary cursor-pointer hover:underline">Quick Start guide</span>{" "}
                to create your first model in under 5 minutes.
              </p>
            </div>

            {/* Prev/Next */}
            <div className="flex items-center justify-between mt-16 pt-8 border-t border-border">
              <div />
              <button className="flex items-center gap-2 text-sm text-primary hover:underline">
                Quick Start <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </main>

        {/* Right TOC */}
        <aside className="w-56 border-l border-border hidden xl:block p-6 pt-8">
          <h4 className="text-xs font-semibold uppercase text-muted-foreground mb-4 tracking-wider">On This Page</h4>
          <nav className="space-y-2">
            {tocItems.map((item) => (
              <a
                key={item}
                href={`#${item.toLowerCase().replace(/\s+/g, "-")}`}
                className="block text-sm text-muted-foreground hover:text-foreground transition-colors"
              >
                {item}
              </a>
            ))}
          </nav>
        </aside>
      </div>
    </div>
  );
};

export default Docs;
