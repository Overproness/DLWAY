import { ImageResponse } from "next/og";
import { SITE_NAME_PLAIN, SOCIAL_IMAGE } from "@/lib/site";

// The card shown when a link to the site is shared. One image for every public page.
// Every public page names this image in its own metadata (pageMetadata in lib/seo.ts).
export const alt = SOCIAL_IMAGE.alt;
export const size = { width: SOCIAL_IMAGE.width, height: SOCIAL_IMAGE.height };
export const contentType = "image/png";

const STAGES = ["Ingest", "Prepare", "Architect", "Train", "Deploy"];

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "68px 76px",
          color: "#fafafa",
          backgroundColor: "#09090b",
          backgroundImage:
            "radial-gradient(circle at 86% 4%, rgba(132, 92, 255, 0.5), transparent 46%), radial-gradient(circle at 4% 104%, rgba(200, 75, 231, 0.36), transparent 44%)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          {/* The brand mark from app/icon.svg. */}
          <svg width="68" height="68" viewBox="0 0 32 32" fill="none">
            <defs>
              <linearGradient id="g" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
                <stop stopColor="#6C47FF" />
                <stop offset="1" stopColor="#C84BE7" />
              </linearGradient>
            </defs>
            <rect width="32" height="32" rx="8" fill="url(#g)" />
            <path d="M8.5 11L12.25 21L16 13.5L19.75 21L23.5 11" stroke="white" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {/* Latin letters only: the card's font is not guaranteed to carry a Greek lambda. */}
          <div style={{ fontSize: 40, fontWeight: 700, letterSpacing: 5 }}>{SITE_NAME_PLAIN}</div>
        </div>

        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 92, fontWeight: 700, lineHeight: 1.04, letterSpacing: -2.5 }}>Deep learning,</div>
          <div
            style={{
              fontSize: 92,
              fontWeight: 700,
              lineHeight: 1.04,
              letterSpacing: -2.5,
              color: "transparent",
              backgroundImage: "linear-gradient(120deg, #8f7bff, #e27bf5)",
              backgroundClip: "text",
            }}
          >
            your way.
          </div>
          <div style={{ marginTop: 28, fontSize: 31, lineHeight: 1.4, color: "#a1a1aa", maxWidth: 900 }}>
            A machine learning workspace that runs in your browser. Nothing to install, and your data stays on your device.
          </div>
        </div>

        <div style={{ display: "flex", gap: 14 }}>
          {STAGES.map((stage, index) => (
            <div
              key={stage}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "11px 22px",
                borderRadius: 999,
                border: "1px solid rgba(255, 255, 255, 0.16)",
                backgroundColor: "rgba(255, 255, 255, 0.05)",
                fontSize: 23,
                color: "#e4e4e7",
              }}
            >
              <span style={{ color: "#a78bfa", fontSize: 19 }}>{String(index + 1).padStart(2, "0")}</span>
              {stage}
            </div>
          ))}
        </div>
      </div>
    ),
    size,
  );
}
