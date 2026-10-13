import type { ReactNode } from "react";

// Switched off with the pricing page. The layout as it was (metadata and breadcrumb data) is kept
// below, commented out.
export default function PricingLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

// ─── The layout as it was ────────────────────────────────────────────────────────────────────────
// import type { ReactNode } from "react";
// import { JsonLd } from "@/components/marketing/JsonLd";
// import { breadcrumbs, pageMetadata } from "@/lib/seo";
//
// // The page itself is a client component, which cannot export metadata; this layout carries it.
// export const metadata = pageMetadata({
//   title: "Pricing: Everything Is Free",
//   description:
//     "Everything in DLWAY is free to use, with no paid plans and no credit card. That may change in the future, and this page will say so if it does.",
//   path: "/pricing",
// });
//
// export default function PricingLayout({ children }: { children: ReactNode }) {
//   return (
//     <>
//       <JsonLd data={breadcrumbs([{ name: "Pricing", path: "/pricing" }])} />
//       {children}
//     </>
//   );
// }
//
