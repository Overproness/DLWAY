// lib/ai/switches.ts
// Turning AI off. Two switches with different reach: the language model (Copilot, anything that sends words to a provider) and the assistants that work by rules on the data in the browser
// (the question box, insights, explanations). Each can be off for the whole workspace — this browser — or for one project. A switch that is off is said where the feature would run, not hidden.
export type AiFeature = "model" | "assist";

interface Stored {
  /** Features off for the whole workspace. */
  off?: AiFeature[];
  /** Features off for a project, by project id. */
  projects?: Record<string, AiFeature[]>;
}

export interface SwitchStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const KEY = "dlway:ai-switches";

function browserStorage(): SwitchStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function read(storage: SwitchStorage | null): Stored {
  try {
    const parsed = JSON.parse(storage?.getItem(KEY) ?? "{}") as Stored;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

const NAMES: Record<AiFeature, { subject: string; verb: string; pronoun: string }> = {
  model: { subject: "The language model (Copilot)", verb: "is", pronoun: "It" },
  assist: { subject: "The question box and the other assistants that work from rules", verb: "are", pronoun: "They" },
};
const message = (feature: AiFeature, where: string): string => `${NAMES[feature].subject} ${NAMES[feature].verb} turned off for ${where}. ${NAMES[feature].pronoun} can be turned on in Settings.`;

/** Why a feature is off, in words for the person who meets it, or null when it is on. */
export function aiOffReason(feature: AiFeature, projectId?: string | null, storage: SwitchStorage | null = browserStorage()): string | null {
  const s = read(storage);
  if ((s.off ?? []).includes(feature)) return message(feature, "this workspace");
  if (projectId && (s.projects?.[projectId] ?? []).includes(feature)) return message(feature, "this project");
  return null;
}

export const isAiEnabled = (feature: AiFeature, projectId?: string | null, storage?: SwitchStorage | null): boolean => aiOffReason(feature, projectId, storage) === null;

/** Turns a feature on or off for the workspace, or for a project when one is given. Returns false when nothing could be written (no storage). */
export function setAiSwitch(feature: AiFeature, on: boolean, scope: { projectId?: string | null } = {}, storage: SwitchStorage | null = browserStorage()): boolean {
  if (!storage) return false;
  const s = read(storage);
  const without = (list: AiFeature[] | undefined) => (list ?? []).filter((f) => f !== feature);
  const withOff = (list: AiFeature[] | undefined) => (on ? without(list) : [...new Set([...(list ?? []), feature])]);
  if (scope.projectId) s.projects = { ...(s.projects ?? {}), [scope.projectId]: withOff(s.projects?.[scope.projectId]) };
  else s.off = withOff(s.off);
  try {
    storage.setItem(KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}
