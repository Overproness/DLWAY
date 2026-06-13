// Account, activity-log and credential persistence (localStorage-backed).
// All data is local to the browser — there is no backend.

export interface UserProfile {
  name: string;
  email: string;
  plan: string;
}

export interface ActivityEntry {
  action: string;
  at: number; // Date.now()
}

export interface UsageCounters {
  runs: number;
  modelsTrained: number;
  commits: number;
  datasetsLoaded: number;
}

const PROFILE_KEY = "studio:profile";
const ACTIVITY_KEY = "studio:activity";
const COUNTERS_KEY = "studio:usage";
const GITHUB_KEY = "studio:github";
const AI_KEY = "studio:ai";

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota */ }
}

// ── Profile ──────────────────────────────────────────────────────────────────
export function getProfile(): UserProfile {
  return readJSON<UserProfile>(PROFILE_KEY, { name: "", email: "", plan: "Free" });
}

export function saveProfile(p: UserProfile) {
  writeJSON(PROFILE_KEY, p);
  window.dispatchEvent(new CustomEvent("studio:profileChanged"));
}

// ── Activity log ─────────────────────────────────────────────────────────────
export function logActivity(action: string) {
  const log = readJSON<ActivityEntry[]>(ACTIVITY_KEY, []);
  const updated = [{ action, at: Date.now() }, ...log].slice(0, 50);
  writeJSON(ACTIVITY_KEY, updated);
  window.dispatchEvent(new CustomEvent("studio:activityLogged"));
}

export function getActivity(): ActivityEntry[] {
  return readJSON<ActivityEntry[]>(ACTIVITY_KEY, []);
}

// ── Usage counters ───────────────────────────────────────────────────────────
export function getCounters(): UsageCounters {
  return readJSON<UsageCounters>(COUNTERS_KEY, { runs: 0, modelsTrained: 0, commits: 0, datasetsLoaded: 0 });
}

export function bumpCounter(key: keyof UsageCounters, by = 1) {
  const c = getCounters();
  c[key] += by;
  writeJSON(COUNTERS_KEY, c);
  window.dispatchEvent(new CustomEvent("studio:activityLogged"));
}

// ── GitHub credentials (used by Source Control push/pull) ────────────────────
export interface GitHubCredentials {
  username: string;
  token: string;       // fine-grained PAT or classic token with repo scope
  authorName: string;  // git commit author
  authorEmail: string;
  remoteUrl: string;   // e.g. https://github.com/user/repo.git
  corsProxy: string;   // proxy for browser git http (default isomorphic-git's)
}

export function getGitHubCredentials(): GitHubCredentials {
  return readJSON<GitHubCredentials>(GITHUB_KEY, {
    username: "",
    token: "",
    authorName: "",
    authorEmail: "",
    remoteUrl: "",
    corsProxy: "https://cors.isomorphic-git.org",
  });
}

export function saveGitHubCredentials(c: GitHubCredentials) {
  writeJSON(GITHUB_KEY, c);
  window.dispatchEvent(new CustomEvent("studio:githubChanged"));
}

// ── AI provider settings (used by Copilot Chat) ──────────────────────────────
export type AIProvider = "anthropic" | "openai-compatible";

export interface AISettings {
  provider: AIProvider;
  apiKey: string;
  /** For openai-compatible: full base URL, e.g. https://api.openai.com/v1 or http://localhost:11434/v1 */
  baseUrl: string;
  model: string;
}

export function getAISettings(): AISettings {
  return readJSON<AISettings>(AI_KEY, {
    provider: "anthropic",
    apiKey: "",
    baseUrl: "https://api.openai.com/v1",
    model: "",
  });
}

export function saveAISettings(s: AISettings) {
  writeJSON(AI_KEY, s);
  window.dispatchEvent(new CustomEvent("studio:aiSettingsChanged"));
}

// ── Shared time formatting ───────────────────────────────────────────────────
export function timeAgo(ts: number): string {
  const sec = Math.floor((Date.now() - ts) / 1000);
  if (sec < 60) return "just now";
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}
