// What a click reports: the kind of control and its short label, and nothing from inside a data
// grid, file tree or code editor, where the text on screen is the person's own content.

import { scrubText } from "./sanitize";

const INTERACTIVE =
  'button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"], [role="link"], input[type="checkbox"], input[type="radio"], input[type="submit"], input[type="button"]';

/** Where the text on screen is the person's own: never read a label from here. */
const USER_CONTENT = '[role="grid"], [role="gridcell"], [role="tree"], [role="treeitem"], table, .monaco-editor, [data-analytics="off"]';

export interface ClickDescription {
  role: string;
  /** Empty when the control shows the person's own content. */
  label: string;
}

function roleOf(el: Element): string {
  const explicit = el.getAttribute("role");
  if (explicit) return explicit;
  const tag = el.tagName.toLowerCase();
  if (tag === "a") return "link";
  if (tag === "input") return (el.getAttribute("type") ?? "input").toLowerCase();
  return tag;
}

export function describeClick(target: EventTarget | null): ClickDescription | null {
  if (!target || typeof (target as Element).closest !== "function") return null;
  const el = (target as Element).closest(INTERACTIVE);
  if (!el) return null;
  // Controls that say "do not look here" (a password manager hint, a secret field wrapper).
  if (el.closest('[data-analytics="ignore"]')) return null;
  const role = roleOf(el);
  // Options in a list are usually the person's datasets, files or models. Count the click, skip the name.
  if (role === "option" || el.closest(USER_CONTENT)) return { role, label: "" };
  const raw = el.getAttribute("data-analytics-label") ?? el.getAttribute("aria-label") ?? el.getAttribute("title") ?? (el.textContent ?? "");
  const text = raw.replace(/\s+/g, " ").trim();
  // A long run of text is content, not a control's name.
  return { role, label: text.length > 40 ? "" : scrubText(text, 48) };
}

export interface RageDetectorOptions {
  now: () => number;
  windowMs?: number;
  radius?: number;
  clicks?: number;
}

/** True on the click that makes `clicks` fast clicks in about the same place on the same control. */
export function createRageDetector({ now, windowMs = 1000, radius = 30, clicks = 3 }: RageDetectorOptions) {
  let recent: { x: number; y: number; at: number; key: string }[] = [];
  return {
    record(x: number, y: number, key: string): boolean {
      const at = now();
      recent = recent.filter((c) => at - c.at <= windowMs && c.key === key && Math.hypot(c.x - x, c.y - y) <= radius);
      recent.push({ x, y, at, key });
      if (recent.length >= clicks) {
        recent = [];
        return true;
      }
      return false;
    },
  };
}
