import { useState } from "react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Badge } from "@/components/ui/badge";
import { Clock, ArrowLeft, User } from "lucide-react";

interface Post {
  slug: string;
  title: string;
  excerpt: string;
  category: "Product" | "Research" | "Tutorial" | "Community";
  author: string;
  date: string;
  readTime: string;
  featured?: boolean;
  content: string;
}

const posts: Post[] = [
  {
    slug: "ai-studio-v2",
    title: "AI Studio v2.0: Visual Model Builder is Here",
    excerpt: "We're thrilled to announce the launch of our drag-and-drop Visual Model Builder — the N8N for deep learning. Design entire architectures without writing a single line of code.",
    category: "Product",
    author: "AI Studio Team",
    date: "Feb 15, 2026",
    readTime: "5 min read",
    featured: true,
    content: `Today we're shipping the biggest update in AI Studio's history: the **Visual Model Builder**.

## What is it?

The Visual Model Builder is a drag-and-drop canvas where you assemble neural network architectures visually. Think N8N or Figma, but for deep learning. Every node is a layer — Linear, Conv2d, LSTM, Transformer block — and connections become the forward pass.

## How it works

1. Open the **Model Builder** tab in AI Studio
2. Drag layers from the palette on the left
3. Connect them by clicking the output port and dragging to an input
4. Hit **Generate Code** to export a clean PyTorch model

## What's new in v2.0

- **50+ layer types** including attention, normalization, and pooling layers
- **Architecture templates** — ResNet, VGG, U-Net, Transformer, GPT-style
- **Live shape inference** — see tensor dimensions update as you connect layers
- **One-click PyTorch export** with full training boilerplate

We can't wait to see what you build. Share your architectures with us on Twitter @aistudio.`,
  },
  {
    slug: "llms-webgpu",
    title: "Training LLMs in the Browser with WebGPU",
    excerpt: "WebGPU is finally here. We explore what it means for browser-based ML and how AI Studio is preparing to leverage hardware-accelerated training directly in the browser.",
    category: "Research",
    author: "Dr. Sarah Chen",
    date: "Feb 8, 2026",
    readTime: "8 min read",
    content: `WebGPU is the next-generation graphics and compute API for the web, and it's going to change browser-based ML forever.

## Why WebGPU matters

Until now, browser ML was limited to WebGL or WASM — neither of which was designed for the massively parallel workloads that neural networks need. WebGPU changes this by exposing GPU compute shaders directly to JavaScript.

## Benchmarks

Early tests show WebGPU is **8–15x faster** than WebGL for matrix multiplications — the core operation in all neural networks.

## What this means for AI Studio

We're actively integrating WebGPU support. Once available, you'll be able to:
- Train small to medium models (up to ~100M params) entirely in the browser
- Run inference with no backend at all
- Share runnable demos with a URL

We expect to ship WebGPU-accelerated training in Q2 2026.`,
  },
  {
    slug: "bert-text-classification",
    title: "How to Fine-tune BERT for Text Classification",
    excerpt: "A practical, step-by-step walkthrough of fine-tuning BERT for binary and multi-class text classification tasks using Hugging Face Transformers.",
    category: "Tutorial",
    author: "Marcus Rodriguez",
    date: "Jan 28, 2026",
    readTime: "12 min read",
    content: `BERT (Bidirectional Encoder Representations from Transformers) has become the go-to model for NLP classification tasks. Here's how to fine-tune it.

## Setup

\`\`\`python
from transformers import BertTokenizer, BertForSequenceClassification
import torch

tokenizer = BertTokenizer.from_pretrained('bert-base-uncased')
model = BertForSequenceClassification.from_pretrained('bert-base-uncased', num_labels=2)
\`\`\`

## Training

The key insight is to use a low learning rate (2e-5) and train for just 2–4 epochs to avoid catastrophic forgetting of BERT's pre-trained knowledge.

## Results

Fine-tuned BERT typically achieves 90–95% accuracy on binary sentiment classification out of the box.`,
  },
  {
    slug: "realtime-object-detection",
    title: "Building a Real-time Object Detection App",
    excerpt: "Use YOLO and Transformers.js to build a live object detection demo that runs entirely in the browser — no server required.",
    category: "Tutorial",
    author: "Priya Patel",
    date: "Jan 15, 2026",
    readTime: "10 min read",
    content: `Real-time object detection in the browser is now possible thanks to Transformers.js. Here's how to build it.

## Architecture

We'll use DETR (Detection Transformer) via Transformers.js, which runs ONNX models directly in the browser using WASM.

\`\`\`javascript
import { pipeline } from '@xenova/transformers';

const detector = await pipeline('object-detection', 'Xenova/detr-resnet-50');
const results = await detector('image.jpg');
console.log(results);
\`\`\`

## Performance

On a modern laptop, this runs at 3–5 FPS on a webcam feed — enough for interactive demos.`,
  },
  {
    slug: "future-of-browser-ml",
    title: "The Future of Browser-Based Machine Learning",
    excerpt: "An in-depth look at where browser ML is headed: WebGPU, WebNN, WASM SIMD, and what it all means for the democratization of AI.",
    category: "Research",
    author: "Dr. Sarah Chen",
    date: "Jan 5, 2026",
    readTime: "6 min read",
    content: `The browser is becoming a legitimate platform for machine learning. Here's our analysis.

## The stack today

- **Pyodide** — full CPython in the browser via WASM
- **Transformers.js** — Hugging Face models running via ONNX Runtime Web
- **ONNX Runtime Web** — optimized tensor operations with WASM SIMD and WebGL

## The stack tomorrow

- **WebGPU** — GPU compute in the browser (shipping 2024–2025)
- **WebNN** — hardware-accelerated neural network primitives
- **SharedArrayBuffer** — true multi-threaded WASM for parallel workloads

## Our bet

We believe by 2027, training a 1B parameter model from scratch in a browser tab will be possible. AI Studio is built for that future.`,
  },
  {
    slug: "community-showcase-jan",
    title: "Community Showcase: January 2026",
    excerpt: "This month's best projects from the AI Studio community — from medical imaging classifiers to generative music models.",
    category: "Community",
    author: "AI Studio Team",
    date: "Jan 31, 2026",
    readTime: "4 min read",
    content: `Every month we highlight the most impressive projects our community has built in AI Studio.

## 🏆 Top Projects

**1. Chest X-Ray Classifier** by @medml_dev
Fine-tuned DenseNet121 achieving 94% AUC on the NIH ChestX-ray14 dataset. All training done in-browser.

**2. Jazz Melody Generator** by @soundwave_ai
A transformer trained on 10,000 MIDI jazz solos. Generates novel melodies in the style of Miles Davis.

**3. Real-time Sign Language Translator** by @accessibility_first
Uses MediaPipe for hand landmark detection and a lightweight classifier for ASL recognition.

## Share your project

Build something cool? Tag us on Twitter @aistudio with #AIStudioBuilt.`,
  },
  {
    slug: "pyodide-deep-dive",
    title: "How We Run Python in the Browser: A Pyodide Deep Dive",
    excerpt: "Behind the scenes of AI Studio's Python execution engine — how Pyodide works, what's possible, and what the limitations are.",
    category: "Product",
    author: "Engineering Team",
    date: "Dec 18, 2025",
    readTime: "7 min read",
    content: `AI Studio runs real Python — not a subset, not a transpilation. Here's how.

## Pyodide

Pyodide compiles CPython to WebAssembly. This means you get the full Python 3.11 standard library, numpy, pandas, matplotlib, and many more packages — running at near-native speed.

## The Worker Architecture

Python execution happens in a Web Worker, keeping the UI thread completely free. The worker:
1. Loads Pyodide (~8MB compressed)
2. Intercepts \`sys.stdout\` and \`sys.stderr\`
3. Sends output back to the main thread via \`postMessage\`

## Limitations

- No network access from Python (WASM sandbox)
- No native packages (must be pure Python or have a WASM build)
- Memory is limited to the browser tab's allocation (~2GB typical)`,
  },
  {
    slug: "reinforcement-learning-intro",
    title: "Reinforcement Learning with Gymnasium in AI Studio",
    excerpt: "Get started with reinforcement learning using the Gymnasium library, training a DQN agent to solve CartPole directly in your browser.",
    category: "Tutorial",
    author: "Alex Thompson",
    date: "Dec 5, 2025",
    readTime: "15 min read",
    content: `Reinforcement learning might seem daunting, but CartPole is the perfect starting point.

## The Environment

\`\`\`python
import gymnasium as gym

env = gym.make('CartPole-v1')
obs, info = env.reset()

for _ in range(1000):
    action = env.action_space.sample()  # random policy
    obs, reward, terminated, truncated, info = env.step(action)
    if terminated or truncated:
        obs, info = env.reset()
\`\`\`

## DQN Agent

We'll implement a simple DQN with experience replay and target networks — achieving >195 average reward (the "solved" threshold) in ~200 episodes.`,
  },
];

const categories = ["All", "Product", "Research", "Tutorial", "Community"];

const categoryColors: Record<string, string> = {
  Product: "bg-primary/15 text-primary border-primary/20",
  Research: "bg-purple-500/15 text-purple-600 border-purple-500/20",
  Tutorial: "bg-green-500/15 text-green-600 border-green-500/20",
  Community: "bg-orange-500/15 text-orange-600 border-orange-500/20",
};

export default function Blog() {
  const [activeCategory, setActiveCategory] = useState("All");
  const [selectedPost, setSelectedPost] = useState<Post | null>(null);

  const featured = posts.find(p => p.featured);
  const filtered = posts.filter(p => {
    const matchCat = activeCategory === "All" || p.category === activeCategory;
    return matchCat && !p.featured;
  });

  if (selectedPost) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Navbar />
        <main className="flex-1 pt-24 pb-20">
          <div className="max-w-2xl mx-auto px-6">
            <button
              onClick={() => setSelectedPost(null)}
              className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground mb-8 transition-colors"
            >
              <ArrowLeft className="h-4 w-4" /> Back to Blog
            </button>
            <div className="flex items-center gap-3 mb-4">
              <Badge className={`text-[10px] border ${categoryColors[selectedPost.category]}`}>
                {selectedPost.category}
              </Badge>
              <span className="text-xs text-muted-foreground flex items-center gap-1"><Clock className="h-3 w-3" />{selectedPost.readTime}</span>
              <span className="text-xs text-muted-foreground">{selectedPost.date}</span>
            </div>
            <h1 className="text-3xl font-bold mb-4 leading-tight">{selectedPost.title}</h1>
            <div className="flex items-center gap-2 mb-10 pb-8 border-b border-border">
              <div className="h-7 w-7 rounded-full bg-primary/20 flex items-center justify-center">
                <User className="h-3.5 w-3.5 text-primary" />
              </div>
              <span className="text-sm text-muted-foreground">{selectedPost.author}</span>
            </div>
            <div className="space-y-4">
              {selectedPost.content.split("\n").map((line, i) => {
                if (line.startsWith("## ")) return <h2 key={i} className="text-xl font-bold mt-8 mb-2">{line.slice(3)}</h2>;
                if (line.startsWith("### ")) return <h3 key={i} className="text-base font-semibold mt-5 mb-1">{line.slice(4)}</h3>;
                if (line.startsWith("**") && line.endsWith("**")) return <p key={i} className="text-sm font-semibold">{line.slice(2, -2)}</p>;
                if (line.startsWith("```")) return <div key={i} className="bg-muted rounded-md px-4 py-3 font-mono text-xs mt-2 mb-2 border border-border" />;
                if (line.startsWith("- ")) return <li key={i} className="text-sm text-muted-foreground ml-4 leading-relaxed">{line.slice(2)}</li>;
                if (line.trim() === "") return <div key={i} className="h-2" />;
                return <p key={i} className="text-sm text-muted-foreground leading-relaxed">{line}</p>;
              })}
            </div>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar />
      <main className="flex-1 pt-24 pb-20">
        <div className="max-w-5xl mx-auto px-6">
          <div className="mb-10">
            <h1 className="text-4xl font-bold mb-3">Blog</h1>
            <p className="text-muted-foreground">Updates, research, and tutorials from the AI Studio team.</p>
          </div>

          {/* Featured */}
          {featured && activeCategory === "All" && (
            <button
              onClick={() => setSelectedPost(featured)}
              className="w-full text-left border border-border rounded-2xl p-7 mb-10 hover:border-primary/50 hover:bg-primary/5 transition-all group"
            >
              <Badge className={`text-[10px] border mb-4 ${categoryColors[featured.category]}`}>{featured.category}</Badge>
              <h2 className="text-2xl font-bold mb-3 group-hover:text-primary transition-colors leading-tight">{featured.title}</h2>
              <p className="text-muted-foreground text-sm leading-relaxed mb-5">{featured.excerpt}</p>
              <div className="flex items-center gap-4 text-xs text-muted-foreground">
                <span className="flex items-center gap-1"><User className="h-3 w-3" />{featured.author}</span>
                <span>{featured.date}</span>
                <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{featured.readTime}</span>
              </div>
            </button>
          )}

          {/* Category filters */}
          <div className="flex items-center gap-2 flex-wrap mb-8">
            {categories.map(cat => (
              <button
                key={cat}
                onClick={() => setActiveCategory(cat)}
                className={`px-4 py-1.5 rounded-full text-xs font-medium border transition-colors ${activeCategory === cat ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground"}`}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {filtered.map(post => (
              <button
                key={post.slug}
                onClick={() => setSelectedPost(post)}
                className="text-left border border-border rounded-xl p-5 hover:border-primary/50 hover:bg-primary/5 transition-all group"
              >
                <Badge className={`text-[10px] border mb-3 ${categoryColors[post.category]}`}>{post.category}</Badge>
                <h3 className="font-semibold text-sm mb-2 leading-snug group-hover:text-primary transition-colors">{post.title}</h3>
                <p className="text-xs text-muted-foreground leading-relaxed mb-4 line-clamp-3">{post.excerpt}</p>
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span>{post.date}</span>
                  <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{post.readTime}</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
