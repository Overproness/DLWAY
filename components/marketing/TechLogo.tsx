import * as simpleIcons from "simple-icons";

const SLUGS = {
  pytorch: "siPytorch",
  tensorflow: "siTensorflow",
  python: "siPython",
  webgpu: "siWebgpu",
  webassembly: "siWebassembly",
  typescript: "siTypescript",
} as const;

export type TechSlug = keyof typeof SLUGS;

export function TechLogo({ slug, className }: { slug: TechSlug; className?: string }) {
  const icon = (simpleIcons as Record<string, { title: string; path: string }>)[SLUGS[slug]];
  if (!icon) return null;
  return (
    <svg
      role="img"
      viewBox="0 0 24 24"
      className={className}
      fill="currentColor"
      aria-label={icon.title}
    >
      <path d={icon.path} />
    </svg>
  );
}
