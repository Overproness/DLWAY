import { notFound } from "next/navigation";

// The pricing page is switched off for now: nothing about pricing has been decided, so /pricing is a
// 404 and nothing links to it. The page as it was is kept below, commented out, to bring back later.
export default function PricingPage() {
  notFound();
}

// ─── The page as it was ──────────────────────────────────────────────────────────────────────────
// import Link from "next/link";
// import { ArrowRight, Check, Info } from "lucide-react";
// import { Navbar } from "@/components/layout/Navbar";
// import { Footer } from "@/components/layout/Footer";
// import { Badge } from "@/components/ui/badge";
// import { Button } from "@/components/ui/button";
//
// // Everything in DLWAY is free today. This page used to list Free, Pro and Max tiers; none of the
// // tier limits were enforced and nothing was on sale, so it now says what is true: it is all free,
// // and that may change. (The billing and waitlist code is left in place for if it does.)
//
// const INCLUDED = [
//   "The code editor, with a Python and a TensorFlow.js runtime in your browser",
//   "Model Builder, for designing and training neural networks visually",
//   "Data Hub and PrepFlow, for importing, profiling and preparing data",
//   "Pipelines, Research and Dashboard",
//   "Deployment and Fine-Tune",
//   "Saving your projects in this browser, or to a folder on your computer",
// ];
//
// export default function PricingPage() {
//   return (
//     <div className="min-h-screen bg-background">
//       <Navbar />
//
//       <main className="pt-16">
//         <section className="container mx-auto max-w-3xl px-6 py-20 text-center">
//           <Badge className="mb-4 border-primary/20 bg-primary/10 px-3 py-1 text-xs text-primary">Pricing</Badge>
//           <h1 className="font-display text-4xl font-bold tracking-tight md:text-5xl lg:text-6xl">Everything is free</h1>
//           <p className="mx-auto mt-5 max-w-2xl text-lg text-muted-foreground">
//             Every part of DLWAY is free to use. There are no paid plans, no trial period and no credit card to enter.
//           </p>
//           <div className="mt-8 flex flex-wrap justify-center gap-3">
//             <Button asChild size="lg" className="gap-1.5">
//               <Link href="/studio">
//                 Open Studio <ArrowRight className="h-4 w-4" />
//               </Link>
//             </Button>
//             <Button asChild size="lg" variant="outline">
//               <Link href="/docs">Read the docs</Link>
//             </Button>
//           </div>
//         </section>
//
//         <section className="container mx-auto max-w-3xl px-6 pb-12">
//           <div className="rounded-2xl border border-border bg-card p-8">
//             <h2 className="font-display text-xl font-semibold">What you get</h2>
//             <ul className="mt-5 space-y-3">
//               {INCLUDED.map((item) => (
//                 <li key={item} className="flex items-start gap-2.5 text-sm">
//                   <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-500" aria-hidden="true" />
//                   <span>{item}</span>
//                 </li>
//               ))}
//             </ul>
//           </div>
//         </section>
//
//         <section className="container mx-auto max-w-3xl px-6 pb-12">
//           <div className="rounded-2xl border border-border bg-card p-8">
//             <h2 className="font-display text-xl font-semibold">What isn&apos;t ours</h2>
//             <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
//               Some things you can connect to DLWAY belong to other services, and they set their own prices and limits:
//               the AI provider behind Copilot and Research (you use your own API key), a remote Jupyter, Kaggle or Colab
//               kernel for extra compute, and any database you connect.
//             </p>
//           </div>
//         </section>
//
//         <section className="container mx-auto max-w-3xl px-6 pb-24">
//           <div className="flex gap-3 rounded-2xl border border-primary/25 bg-primary/5 p-6">
//             <Info className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
//             <div>
//               <h2 className="text-sm font-semibold">This may change</h2>
//               <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
//                 Everything being free is how DLWAY works today, not a promise that it always will. If that changes in the
//                 future, this page will say so.
//               </p>
//             </div>
//           </div>
//         </section>
//       </main>
//
//       <Footer />
//     </div>
//   );
// }
//
