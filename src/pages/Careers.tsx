import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Badge } from "@/components/ui/badge";
import { MapPin, Clock, Wifi, DollarSign, TrendingUp, Heart } from "lucide-react";

const benefits = [
  { icon: Wifi, title: "Remote-first", description: "Work from anywhere in the world. We hire globally and async-first." },
  { icon: DollarSign, title: "Competitive Salary", description: "Top-of-market compensation benchmarked against Levels.fyi data." },
  { icon: TrendingUp, title: "Equity", description: "Meaningful equity stake in a fast-growing company. Early employees are owners." },
  { icon: Heart, title: "Health & Benefits", description: "Full medical, dental, and vision. Plus a $200/mo wellness stipend." },
];

interface Position {
  title: string;
  department: string;
  location: string;
  type: string;
  description: string;
}

const positions: Position[] = [
  {
    title: "Senior Frontend Engineer",
    department: "Engineering",
    location: "Remote",
    type: "Full-time",
    description: "Help build the next generation of our browser-based IDE. You'll own the Monaco integration, terminal emulation, and file system layers.",
  },
  {
    title: "ML Infrastructure Engineer",
    department: "Engineering",
    location: "Remote",
    type: "Full-time",
    description: "Own our Pyodide execution layer and help build WebGPU-accelerated training. Experience with WASM and browser runtimes is a huge plus.",
  },
  {
    title: "WebGPU Specialist",
    department: "Engineering",
    location: "Remote",
    type: "Full-time",
    description: "Pioneer our WebGPU compute backend. You'll implement the shader kernels that make in-browser neural network training viable.",
  },
  {
    title: "Product Designer",
    department: "Product",
    location: "Remote",
    type: "Full-time",
    description: "Design beautiful, intuitive interfaces for complex developer tools. Own the visual design system and work directly with engineers.",
  },
  {
    title: "Product Manager",
    department: "Product",
    location: "Remote",
    type: "Full-time",
    description: "Define the roadmap for DLWAY. Talk to users daily, distill insights into specs, and ship fast. ML background preferred.",
  },
  {
    title: "ML Researcher — Browser Runtimes",
    department: "Research",
    location: "Remote",
    type: "Full-time",
    description: "Push the boundary of what's possible in a browser. Research quantization, distillation, and compilation strategies that fit our WASM constraints.",
  },
];

const departmentColors: Record<string, string> = {
  Engineering: "bg-primary/15 text-primary border-primary/20",
  Product: "bg-purple-500/15 text-purple-600 border-purple-500/20",
  Research: "bg-orange-500/15 text-orange-600 border-orange-500/20",
};

const departments = Array.from(new Set(positions.map(p => p.department)));

export default function Careers() {
  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar />
      <main className="flex-1 pt-24 pb-20">
        {/* Hero */}
        <section className="text-center px-6 mb-20">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-border bg-muted/50 text-xs text-muted-foreground mb-6">
            <span className="h-1.5 w-1.5 rounded-full bg-green-400" />
            We're hiring
          </div>
          <h1 className="font-display text-5xl font-bold tracking-tight mb-4 max-w-2xl mx-auto leading-tight">
            Build the future of AI development
          </h1>
          <p className="text-lg text-muted-foreground max-w-xl mx-auto">
            Join a small, ambitious team making ML development accessible to every developer on the planet.
          </p>
        </section>

        {/* Benefits */}
        <section className="max-w-4xl mx-auto px-6 mb-20">
          <h2 className="text-xl font-bold mb-6 text-center">Why join us</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {benefits.map(b => (
              <div key={b.title} className="border border-border rounded-xl p-5 flex gap-4">
                <div className="h-9 w-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                  <b.icon className="h-4 w-4 text-primary" />
                </div>
                <div>
                  <p className="font-semibold text-sm mb-1">{b.title}</p>
                  <p className="text-xs text-muted-foreground leading-relaxed">{b.description}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Positions */}
        <section className="max-w-4xl mx-auto px-6">
          <h2 className="text-xl font-bold mb-8">Open Positions</h2>
          {departments.map(dept => (
            <div key={dept} className="mb-8">
              <div className="flex items-center gap-3 mb-4">
                <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">{dept}</h3>
                <div className="flex-1 h-px bg-border" />
              </div>
              <div className="space-y-3">
                {positions.filter(p => p.department === dept).map(pos => (
                  <div key={pos.title} className="border border-border rounded-xl p-5 hover:border-primary/50 transition-colors">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-2">
                          <h4 className="font-semibold text-sm">{pos.title}</h4>
                          <Badge className={`text-[10px] border ${departmentColors[pos.department]}`}>
                            {pos.department}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground leading-relaxed mb-3">{pos.description}</p>
                        <div className="flex items-center gap-4 text-xs text-muted-foreground">
                          <span className="flex items-center gap-1"><MapPin className="h-3 w-3" />{pos.location}</span>
                          <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{pos.type}</span>
                        </div>
                      </div>
                      <a
                        href={`mailto:careers@dlway.dev?subject=Application: ${pos.title}`}
                        className="shrink-0 px-4 py-2 bg-primary text-primary-foreground text-xs font-medium rounded-md hover:bg-primary/90 transition-colors"
                      >
                        Apply
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div className="text-center mt-12 p-6 border border-dashed border-border rounded-xl">
            <p className="text-sm font-medium mb-1">Don't see a fit?</p>
            <p className="text-xs text-muted-foreground mb-3">We're always looking for exceptional people. Send us your story.</p>
            <a
              href="mailto:careers@dlway.dev"
              className="text-sm text-primary hover:underline"
            >
              careers@dlway.dev
            </a>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
