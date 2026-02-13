import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Card } from "@/components/ui/card";
import { Users, Target, Lightbulb, Globe } from "lucide-react";

const team = [
  { name: "Dr. Sarah Chen", role: "CEO & Co-Founder", bg: "Former Google Brain researcher" },
  { name: "Marcus Rodriguez", role: "CTO & Co-Founder", bg: "Ex-Meta AI infrastructure lead" },
  { name: "Emily Nakamura", role: "Head of Product", bg: "Previously VP Product at Databricks" },
  { name: "David Okonkwo", role: "Lead Engineer", bg: "WebGPU contributor, ex-NVIDIA" },
];

const values = [
  { icon: Target, title: "Mission-Driven", desc: "Democratize AI development by removing infrastructure barriers." },
  { icon: Lightbulb, title: "Innovation First", desc: "Pushing browser-based ML capabilities to their absolute limits." },
  { icon: Users, title: "Community-Centric", desc: "Built with and for the open-source ML community." },
  { icon: Globe, title: "Accessible Globally", desc: "No GPU? No problem. Train models from any device, anywhere." },
];

const About = () => (
  <div className="min-h-screen bg-background">
    <Navbar />

    <section className="pt-32 pb-20 px-6">
      <div className="container mx-auto max-w-4xl">
        <h1 className="text-4xl md:text-5xl font-bold mb-6">
          About <span className="gradient-text">AI Studio</span>
        </h1>
        <p className="text-lg text-muted-foreground leading-relaxed mb-12 max-w-2xl">
          We believe the next breakthrough in AI shouldn't require a $10,000 GPU rig or a PhD in DevOps.
          AI Studio brings professional-grade machine learning tools directly to your browser.
        </p>

        <h2 className="text-2xl font-bold mb-6">Our Values</h2>
        <div className="grid md:grid-cols-2 gap-4 mb-16">
          {values.map((v) => (
            <Card key={v.title} className="p-5 flex gap-4">
              <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                <v.icon className="h-5 w-5 text-primary" />
              </div>
              <div>
                <h3 className="font-semibold mb-1">{v.title}</h3>
                <p className="text-sm text-muted-foreground">{v.desc}</p>
              </div>
            </Card>
          ))}
        </div>

        <h2 className="text-2xl font-bold mb-6">The Team</h2>
        <div className="grid md:grid-cols-2 gap-4">
          {team.map((t) => (
            <Card key={t.name} className="p-5">
              <div className="flex items-center gap-4">
                <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center">
                  <span className="text-primary font-bold">{t.name[0]}{t.name.split(" ")[1][0]}</span>
                </div>
                <div>
                  <h3 className="font-semibold">{t.name}</h3>
                  <p className="text-sm text-primary">{t.role}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{t.bg}</p>
                </div>
              </div>
            </Card>
          ))}
        </div>
      </div>
    </section>

    <Footer />
  </div>
);

export default About;
