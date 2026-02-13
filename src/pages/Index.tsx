import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { motion } from "framer-motion";
import {
  Cpu, Zap, Users, Server, Clock, Activity, Layers, ArrowRight,
  Terminal, ChevronRight, Sparkles, Globe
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
    icon: Terminal,
    title: "Zero-Config Environments",
    desc: "Pre-built Python & JS runtimes with GPU access. No setup, no Docker, no pain.",
  },
  {
    icon: Zap,
    title: "Instant GPU Acceleration",
    desc: "WebGPU-powered training and inference. Run models at near-native speeds in your browser.",
  },
  {
    icon: Users,
    title: "Real-time Collaboration",
    desc: "Code together in real-time. Share models, datasets, and dashboards with your team.",
  },
];

const stats = [
  { value: "99.9%", label: "Uptime", icon: Server },
  { value: "50ms", label: "Latency", icon: Clock },
  { value: "10k+", label: "Models Deployed", icon: Layers },
  { value: "24/7", label: "Support", icon: Activity },
];

const techLogos = ["PyTorch", "TensorFlow", "JAX", "Scikit-learn", "Keras", "NVIDIA"];

const Index = () => {
  return (
    <div className="min-h-screen bg-background">
      <Navbar />

      {/* Hero */}
      <section className="pt-32 pb-20 px-6">
        <div className="container mx-auto">
          <div className="grid lg:grid-cols-2 gap-12 items-center">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6 }}
            >
              <div className="flex items-center gap-3 mb-6">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-primary/10 text-primary border border-primary/20">
                  <Sparkles className="h-3 w-3" /> v2.0 Now Available
                </span>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-primary/5 text-primary border border-primary/10">
                  <Cpu className="h-3 w-3" /> GPU Ready
                </span>
              </div>

              <h1 className="text-5xl md:text-6xl lg:text-7xl font-bold tracking-tight mb-6 leading-[1.1]">
                Develop AI{" "}
                <span className="gradient-text">at Depth.</span>
              </h1>

              <p className="text-lg text-muted-foreground mb-8 max-w-lg leading-relaxed">
                A professional-grade AI/ML development environment in your browser.
                Train models, visualize data, and deploy — all without leaving your tab.
              </p>

              <div className="flex flex-wrap items-center gap-4 mb-8">
                <Link to="/studio">
                  <Button size="lg" className="bg-primary text-primary-foreground hover:bg-primary/90 gap-2 h-12 px-6">
                    Start Coding Free <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
                <Link to="/docs">
                  <Button size="lg" variant="outline" className="gap-2 h-12 px-6">
                    <Globe className="h-4 w-4" /> View Demo
                  </Button>
                </Link>
              </div>

              <div className="flex items-center gap-3">
                <div className="flex -space-x-2">
                  {[...Array(5)].map((_, i) => (
                    <div
                      key={i}
                      className="h-8 w-8 rounded-full border-2 border-background bg-muted flex items-center justify-center text-xs font-medium text-muted-foreground"
                    >
                      {String.fromCharCode(65 + i)}
                    </div>
                  ))}
                </div>
                <span className="text-sm text-muted-foreground">
                  Used by <strong className="text-foreground">10,000+</strong> developers
                </span>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.6, delay: 0.2 }}
              className="relative"
            >
              <div className="rounded-xl border border-border bg-card overflow-hidden shadow-2xl">
                <div className="flex items-center gap-2 px-4 py-3 border-b border-border bg-muted/50">
                  <div className="flex gap-1.5">
                    <div className="h-3 w-3 rounded-full bg-destructive/60" />
                    <div className="h-3 w-3 rounded-full bg-yellow-500/60" />
                    <div className="h-3 w-3 rounded-full bg-primary/60" />
                  </div>
                  <span className="text-xs text-muted-foreground font-mono ml-2">train_model.py</span>
                </div>
                <div className="p-4 font-mono text-sm leading-relaxed overflow-hidden max-h-[400px]">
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
                        {line || "\u00A0"}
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
        </div>
      </section>

      {/* Tech Logos */}
      <section className="py-12 border-y border-border bg-muted/30">
        <div className="container mx-auto px-6">
          <div className="flex flex-wrap items-center justify-center gap-8 md:gap-16">
            {techLogos.map((name) => (
              <span key={name} className="text-sm font-medium text-muted-foreground/60 tracking-wide uppercase">
                {name}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="py-24 px-6">
        <div className="container mx-auto">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="text-center mb-16"
          >
            <h2 className="text-3xl md:text-4xl font-bold mb-4">
              Everything you need to build AI
            </h2>
            <p className="text-muted-foreground max-w-2xl mx-auto">
              From data preprocessing to model deployment, AI Studio provides a complete toolkit
              for modern machine learning workflows.
            </p>
          </motion.div>

          <div className="grid md:grid-cols-3 gap-6">
            {features.map((f, i) => (
              <motion.div
                key={f.title}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
              >
                <Card className="p-6 h-full hover:border-primary/30 transition-colors group">
                  <div className="h-12 w-12 rounded-lg bg-primary/10 flex items-center justify-center mb-4 group-hover:bg-primary/20 transition-colors">
                    <f.icon className="h-6 w-6 text-primary" />
                  </div>
                  <h3 className="text-lg font-semibold mb-2">{f.title}</h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">{f.desc}</p>
                </Card>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Stats */}
      <section className="py-20 px-6 bg-muted/30 border-y border-border">
        <div className="container mx-auto">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-8">
            {stats.map((s) => (
              <div key={s.label} className="text-center">
                <s.icon className="h-5 w-5 text-primary mx-auto mb-3" />
                <div className="text-3xl md:text-4xl font-bold gradient-text mb-1">{s.value}</div>
                <div className="text-sm text-muted-foreground">{s.label}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="py-24 px-6">
        <div className="container mx-auto text-center">
          <h2 className="text-3xl md:text-4xl font-bold mb-4">
            Ready to dive deep?
          </h2>
          <p className="text-muted-foreground mb-8 max-w-md mx-auto">
            Join thousands of developers building the future of AI, right in their browser.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 max-w-md mx-auto">
            <Input
              type="email"
              placeholder="Enter your email"
              className="h-12 bg-card"
            />
            <Button size="lg" className="bg-primary text-primary-foreground hover:bg-primary/90 h-12 px-6 whitespace-nowrap gap-2">
              Get Early Access <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
};

export default Index;
