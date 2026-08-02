"use client";

import { useState } from "react";
import Link from "next/link";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Clock, ArrowLeft, User, PenLine, ArrowRight } from "lucide-react";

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
//   {
//     slug: "DLWΛY-v2",
//     title: "DLWΛY v2.0: Visual Model Builder is Here",
//     excerpt:
//       "We're thrilled to announce the launch of our drag-and-drop Visual Model Builder — the N8N for deep learning. Design entire architectures without writing a single line of code.",
//     category: "Product",
//     author: "DLWΛY Team",
//     date: "Feb 15, 2026",
//     readTime: "5 min read",
//     featured: false,
//     content: `Today we're shipping the biggest update in DLWΛY's history: the **Visual Model Builder**.

// ## What is it?

// The Visual Model Builder is a drag-and-drop canvas where you assemble neural network architectures visually. Think N8N or Figma, but for deep learning. Every node is a layer — Linear, Conv2d, LSTM, Transformer block — and connections become the forward pass.

// ## How it works

// 1. Open the **Model Builder** tab in DLWΛY
// 2. Drag layers from the palette on the left
// 3. Connect them by clicking the output port and dragging to an input
// 4. Hit **Generate Code** to export a clean PyTorch model

// ## What's new in v2.0

// - **50+ layer types** including attention, normalization, and pooling layers
// - **Architecture templates** — ResNet, VGG, U-Net, Transformer, GPT-style
// - **Live shape inference** — see tensor dimensions update as you connect layers
// - **One-click PyTorch export** with full training boilerplate

// We can't wait to see what you build. Share your architectures with us on Twitter @DLWΛY.`,
//   },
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

  const featured = posts.find((p) => p.featured);
  const filtered = posts.filter((p) => {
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
              <Badge
                className={`text-[10px] border ${categoryColors[selectedPost.category]}`}
              >
                {selectedPost.category}
              </Badge>
              <span className="text-xs text-muted-foreground flex items-center gap-1">
                <Clock className="h-3 w-3" />
                {selectedPost.readTime}
              </span>
              <span className="text-xs text-muted-foreground">
                {selectedPost.date}
              </span>
            </div>
            <h1 className="text-3xl font-bold mb-4 leading-tight">
              {selectedPost.title}
            </h1>
            <div className="flex items-center gap-2 mb-10 pb-8 border-b border-border">
              <div className="h-7 w-7 rounded-full bg-primary/20 flex items-center justify-center">
                <User className="h-3.5 w-3.5 text-primary" />
              </div>
              <span className="text-sm text-muted-foreground">
                {selectedPost.author}
              </span>
            </div>
            <div className="space-y-4">
              {selectedPost.content.split("\n").map((line, i) => {
                if (line.startsWith("## "))
                  return (
                    <h2 key={i} className="text-xl font-bold mt-8 mb-2">
                      {line.slice(3)}
                    </h2>
                  );
                if (line.startsWith("### "))
                  return (
                    <h3 key={i} className="text-base font-semibold mt-5 mb-1">
                      {line.slice(4)}
                    </h3>
                  );
                if (line.startsWith("**") && line.endsWith("**"))
                  return (
                    <p key={i} className="text-sm font-semibold">
                      {line.slice(2, -2)}
                    </p>
                  );
                if (line.startsWith("```"))
                  return (
                    <div
                      key={i}
                      className="bg-muted rounded-md px-4 py-3 font-mono text-xs mt-2 mb-2 border border-border"
                    />
                  );
                if (line.startsWith("- "))
                  return (
                    <li
                      key={i}
                      className="text-sm text-muted-foreground ml-4 leading-relaxed"
                    >
                      {line.slice(2)}
                    </li>
                  );
                if (line.trim() === "") return <div key={i} className="h-2" />;
                return (
                  <p
                    key={i}
                    className="text-sm text-muted-foreground leading-relaxed"
                  >
                    {line}
                  </p>
                );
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
            <h1 className="font-display text-4xl font-bold tracking-tight mb-3">
              Blog
            </h1>
            <p className="text-muted-foreground">
              Updates, research, and tutorials from the DLWΛY team.
            </p>
          </div>

          {/* Featured */}
          {featured && activeCategory === "All" && (
            <button
              onClick={() => setSelectedPost(featured)}
              className="w-full text-left border border-border rounded-2xl p-7 mb-10 hover:border-primary/50 hover:bg-primary/5 transition-all group"
            >
              <Badge
                className={`text-[10px] border mb-4 ${categoryColors[featured.category]}`}
              >
                {featured.category}
              </Badge>
              <h2 className="text-2xl font-bold mb-3 group-hover:text-primary transition-colors leading-tight">
                {featured.title}
              </h2>
              <p className="text-muted-foreground text-sm leading-relaxed mb-5">
                {featured.excerpt}
              </p>
              <div className="flex items-center gap-4 text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  <User className="h-3 w-3" />
                  {featured.author}
                </span>
                <span>{featured.date}</span>
                <span className="flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  {featured.readTime}
                </span>
              </div>
            </button>
          )}

          {/* Category filters — only shown once there's enough content to filter */}
          {posts.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap mb-8">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setActiveCategory(cat)}
                  className={`px-4 py-1.5 rounded-full text-xs font-medium border transition-colors ${activeCategory === cat ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground"}`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}

          {/* Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {filtered.length === 0 ? (
              <div className="col-span-2 flex flex-col items-center text-center py-20 px-6 border border-dashed border-border rounded-2xl">
                <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center mb-4">
                  <PenLine className="h-5 w-5 text-primary" />
                </div>
                <h3 className="font-semibold mb-2">We&apos;re still writing</h3>
                <p className="text-sm text-muted-foreground max-w-sm mb-6">
                  The first posts are on the way. In the meantime, the Docs and Tutorials
                  cover everything you need to get building.
                </p>
                <div className="flex items-center gap-3">
                  <Link href="/tutorials">
                    <Button variant="outline" size="sm" className="gap-1.5">
                      Browse tutorials <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                  <Link href="/docs">
                    <Button variant="ghost" size="sm">Read the docs</Button>
                  </Link>
                </div>
              </div>
            ) : (
              filtered.map((post) => (
                <button
                  key={post.slug}
                  onClick={() => setSelectedPost(post)}
                  className="text-left border border-border rounded-xl p-5 hover:border-primary/50 hover:bg-primary/5 transition-all group"
                >
                  <Badge
                    className={`text-[10px] border mb-3 ${categoryColors[post.category]}`}
                  >
                    {post.category}
                  </Badge>

                  <h3 className="font-semibold text-sm mb-2 leading-snug group-hover:text-primary transition-colors">
                    {post.title}
                  </h3>

                  <p className="text-xs text-muted-foreground leading-relaxed mb-4 line-clamp-3">
                    {post.excerpt}
                  </p>

                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span>{post.date}</span>
                    <span className="flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {post.readTime}
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
