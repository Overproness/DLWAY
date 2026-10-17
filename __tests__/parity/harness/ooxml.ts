// Checks of an Office Open XML package (a .docx, .pptx or .xlsx): every part is well-formed XML (read by a strict XML parser), every relationship points at a part that is there, and every part has a content type.
import { SaxesParser } from "saxes";
import { strFromU8, unzipSync } from "fflate";

/** The first mistake in a piece of XML, or null when it is well formed. */
export function xmlProblem(xml: string): string | null {
  let problem: string | null = null;
  const parser = new SaxesParser({ xmlns: true });
  parser.on("error", (e) => { problem ??= e.message; });
  try {
    parser.write(xml).close();
  } catch (e) {
    problem ??= e instanceof Error ? e.message : String(e);
  }
  return problem;
}

export interface PackageCheck {
  parts: string[];
  problems: string[];
}

export function checkPackage(bytes: Uint8Array): PackageCheck {
  const files = unzipSync(bytes);
  const parts = Object.keys(files).sort();
  const problems: string[] = [];
  for (const path of parts) {
    if (/\.(xml|rels)$/.test(path)) {
      const p = xmlProblem(strFromU8(files[path]));
      if (p) problems.push(`${path}: ${p}`);
    }
  }
  // relationships
  for (const path of parts.filter((p) => p.endsWith(".rels"))) {
    const base = path.replace(/_rels\/[^/]*\.rels$/, "");
    const xml = strFromU8(files[path]);
    for (const m of xml.matchAll(/<Relationship\b[^>]*>/g)) {
      const target = /Target="([^"]*)"/.exec(m[0])?.[1];
      if (!target || /TargetMode="External"/.test(m[0])) continue;
      const resolved = target.startsWith("/") ? target.slice(1) : new URL(target, `http://x/${base}`).pathname.slice(1);
      if (!files[resolved]) problems.push(`${path}: ${target} is not in the package`);
    }
  }
  // content types
  const types = files["[Content_Types].xml"] ? strFromU8(files["[Content_Types].xml"]) : "";
  const defaults = new Set([...types.matchAll(/<Default\b[^>]*Extension="([^"]+)"/g)].map((m) => m[1].toLowerCase()));
  const overrides = new Set([...types.matchAll(/<Override\b[^>]*PartName="([^"]+)"/g)].map((m) => m[1].slice(1)));
  for (const path of parts) {
    if (path === "[Content_Types].xml") continue;
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    if (!overrides.has(path) && !defaults.has(ext)) problems.push(`${path}: no content type`);
  }
  for (const o of overrides) if (!files[o]) problems.push(`[Content_Types].xml names ${o}, which is not in the package`);
  return { parts, problems };
}
