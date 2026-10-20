/**
 * lib/account-store.ts
 *
 * Two responsibilities:
 *   1. localStorage-backed profile / activity / counters / credentials (unchanged)
 *   2. Zustand auth store — access token in memory, refresh via httpOnly cookie
 *
 * Import the auth hook anywhere:
 *   const user   = useAccountStore(s => s.user)
 *   const signIn = useAccountStore(s => s.signIn)
 */

import { create } from "zustand";
import { resolveProviderSettings, saveProviderFacade } from "./ai/settings";
import { getAiPolicySnapshot } from "./ai/policy-state";
import type { ProviderId } from "./ai/providers/registry";
import {
  signIn as authSignIn,
  signUp as authSignUp,
  signOut as authSignOut,
  refreshAccessToken,
  userFromToken,
  fetchWithTimeout,
  type AuthUser,
  type AuthTokens,
} from "./auth";
import { PlanType } from "./plans";
import type { AgentModeSettings, CostTrackingSettings } from "./copilot/types";
import { DEFAULT_MODEL } from "./copilot/models";

// ─────────────────────────────────────────────────────────────────────────────
// Section 1 — localStorage utilities (unchanged from original)
// ─────────────────────────────────────────────────────────────────────────────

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
  modelsDeployed: number;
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

function writeJSON(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota */
  }
}

// ── Profile ──────────────────────────────────────────────────────────────────

export function getProfile(): UserProfile {
  return readJSON<UserProfile>(PROFILE_KEY, {
    name: "",
    email: "",
    plan: "Free",
  });
}

export function saveProfile(p: UserProfile): void {
  writeJSON(PROFILE_KEY, p);
  window.dispatchEvent(new CustomEvent("studio:profileChanged"));
}

// ── Activity log ─────────────────────────────────────────────────────────────

export function logActivity(action: string): void {
  const raw = localStorage.getItem(ACTIVITY_KEY);
  let log: ActivityEntry[] = [];
  try {
    log = JSON.parse(raw ?? "[]");
  } catch {
    log = [];
  }
  if (!Array.isArray(log)) log = []; // ← guard against corrupt data
  const updated = [{ action, at: Date.now() }, ...log].slice(0, 50);
  writeJSON(ACTIVITY_KEY, updated);
  window.dispatchEvent(new CustomEvent("studio:activityLogged"));
}

export function getActivity(): ActivityEntry[] {
  return readJSON<ActivityEntry[]>(ACTIVITY_KEY, []);
}

// ── Usage counters ───────────────────────────────────────────────────────────

export function getCounters(): UsageCounters {
  return readJSON<UsageCounters>(COUNTERS_KEY, {
    runs: 0,
    modelsDeployed: 0,
    commits: 0,
    datasetsLoaded: 0,
  });
}

export function bumpCounter(key: keyof UsageCounters, by = 1): void {
  const c = getCounters();
  c[key] += by;
  writeJSON(COUNTERS_KEY, c);
  window.dispatchEvent(new CustomEvent("studio:activityLogged"));
}

// ── GitHub credentials ────────────────────────────────────────────────────────

export interface GitHubCredentials {
  username: string;
  token: string;
  authorName: string;
  authorEmail: string;
  remoteUrl: string;
  corsProxy: string;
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

export function saveGitHubCredentials(c: GitHubCredentials): void {
  writeJSON(GITHUB_KEY, c);
  window.dispatchEvent(new CustomEvent("studio:githubChanged"));
}

// ── AI provider settings ──────────────────────────────────────────────────────

/** Anthropic's own API, another service that answers Anthropic's Messages API at its own address ("anthropic-compatible", e.g. Kimi Code), or a chat-completions API. */
export type AIProvider = ProviderId;

export interface AISettings {
  profileId?: string;
  rememberKey?: boolean;
  provider: AIProvider;
  apiKey: string;
  baseUrl: string;
  model: string;
  maxTokens: number;
  temperature: number;
  requestsPerMinute: number;
  dailyMessageLimit: number;
  customSystemPrompt: string;
  includeFileContext: boolean;
  includeConversationHistory: boolean;
  /** Agent-mode (Claude Code-style tool-use loop) settings — Anthropic and Anthropic-compatible providers. */
  agentMode: AgentModeSettings;
  /** User-level agent instructions, injected across all projects (Phase 6.3). */
  userMemory: string;
  /** Spend guardrails for agent-mode usage (Phase 7.3). */
  costTracking: CostTrackingSettings;
}

const DEFAULT_AGENT_MODE_SETTINGS: AgentModeSettings = {
  enabled: true,
  permissionMode: "ask",
  maxIterationsPerTurn: 25,
  effort: "high",
  defaultModel: DEFAULT_MODEL,
};

const DEFAULT_COST_TRACKING_SETTINGS: CostTrackingSettings = {
  dailyBudget: null,
  monthlyBudget: null,
  warningThreshold: 80,
};

export function defaultAISettings(): AISettings {
  return {
    provider: "anthropic",
    apiKey: "",
    baseUrl: "https://api.openai.com/v1",
    model: "",
    maxTokens: 8192,
    temperature: 0.2,
    requestsPerMinute: 12,
    dailyMessageLimit: 200,
    customSystemPrompt: "",
    includeFileContext: true,
    includeConversationHistory: true,
    agentMode: DEFAULT_AGENT_MODE_SETTINGS,
    userMemory: "",
    costTracking: DEFAULT_COST_TRACKING_SETTINGS,
  };
}
export function getAISettings(): AISettings {
  const defaults = defaultAISettings();
  const settings = resolveProviderSettings(defaults, readJSON<AISettings>(AI_KEY, defaults));
  // readJSON only shallow-merges, so a settings blob saved before these
  // nested objects existed would carry an incomplete/absent value.
  settings.agentMode = { ...DEFAULT_AGENT_MODE_SETTINGS, ...settings.agentMode };
  settings.costTracking = { ...DEFAULT_COST_TRACKING_SETTINGS, ...settings.costTracking };
  const policy = getAiPolicySnapshot();
  if (policy && policy.mode !== "normal") { settings.apiKey = "gateway-managed"; settings.rememberKey = false; }
  return settings;
}

export function saveAISettings(s: AISettings): void {
  saveProviderFacade(s);
}

// ── Shared time formatting ────────────────────────────────────────────────────

export function timeAgo(ts: number): string {
  const sec = Math.floor((Date.now() - ts) / 1000);
  if (sec < 60) return "just now";
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Section 2 — Zustand auth store
// ─────────────────────────────────────────────────────────────────────────────

interface AuthState {
  // ── state ──────────────────────────────────────────────────────────────────
  user: AuthUser | null;
  accessToken: string | null;
  expiresAt: number | null; // unix ms when access token expires
  loading: boolean;
  rehydrated: boolean;
  error: string | null;
  profile: {
    plan: PlanType;
    provider: string;
    hasPassword: boolean;
    twoFactorEnabled: boolean;
    twoFactorMethod: "authenticator" | "email" | null;
    usage: { apiCalls: number; storageGb: number; modelsDeployed: number };
    activity: { action: string; at: number }[];
    connectedServices: {
      github?: { username: string };
      google?: { email: string };
    };
  } | null;

  fetchProfile: () => Promise<void>;
  // ── actions ────────────────────────────────────────────────────────────────
  signIn: (
    email: string,
    password: string,
  ) => Promise<
    AuthTokens & {
      requiresTwoFactor?: boolean;
      twoFactorToken?: string;
      method?: string;
    }
  >;
  signUp: (name: string, email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;

  /**
   * Call once on app boot (inside AuthProvider).
   * Silently exchanges the httpOnly refresh cookie for a fresh access token.
   * Clears auth state if the cookie is absent or expired.
   */
  rehydrate: () => Promise<void>;

  /**
   * Returns a valid access token, refreshing first if it's about to expire.
   * Use this in fetch helpers instead of reading `accessToken` directly.
   */
  getValidToken: () => Promise<string | null>;

  clearError: () => void;
}

// ── Internal helpers ──────────────────────────────────────────────────────────

let _refreshTimer: ReturnType<typeof setTimeout> | null = null;
let _rehydrating: Promise<void> | null = null;

const AUTH_LOCK = "dlway-auth-refresh";

/**
 * Runs `fn` while holding a lock shared by every tab of this origin. Refresh
 * tokens rotate: the first request to arrive with the cookie wins and every
 * other one sent with that same cookie is told it was already used. Tabs share
 * one cookie jar but not this module's `_rehydrating` dedupe, so two tabs
 * loading together (a restored browser session, "open all in tabs") race — and
 * since the server expires the cookie on a rejected token, the loser would
 * sign the winner out too. Taking turns means the second tab's request carries
 * the cookie the first tab just received. Without the Web Locks API (or if the
 * lock can't be taken at all) it just runs `fn`, as before.
 */
async function withAuthLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks) return fn();

  let started = false;
  try {
    return await locks.request(AUTH_LOCK, () => {
      started = true;
      return fn();
    });
  } catch (err) {
    if (started) throw err;
    return fn();
  }
}

function scheduleRefresh(
  expiresAt: number,
  refresh: () => Promise<void>,
): void {
  if (_refreshTimer) clearTimeout(_refreshTimer);
  const delay = expiresAt - Date.now() - 60_000; // 1 min early
  if (delay > 0) {
    _refreshTimer = setTimeout(() => {
      void refresh();
    }, delay);
  }
}

function applyTokens(
  set: (partial: Partial<AuthState>) => void,
  tokens: AuthTokens,
): void {
  const user = userFromToken(tokens.accessToken);
  set({
    user,
    accessToken: tokens.accessToken,
    expiresAt: tokens.expiresAt,
    loading: false,
    error: null,
  });

  // Sync name + email into the localStorage profile so AccountPanel
  // can read them without needing the Zustand store.
  if (user) {
    const current = getProfile();
    saveProfile({
      name: user.name || current.name,
      email: user.email || current.email,
      plan: current.plan,
    });
  }
}

// ── Store ─────────────────────────────────────────────────────────────────────

export const useAccountStore = create<AuthState>((set, get) => ({
  user: null,
  accessToken: null,
  expiresAt: null,
  loading: false,
  rehydrated: false,
  error: null,
  profile: null,

  fetchProfile: async () => {
    try {
      const token = await get().getValidToken();

      const res = await fetchWithTimeout("/api/user/me", {
        credentials: "include",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (!res.ok) return;

      const data = await res.json();
      set({ profile: data });
    } catch {}
  },

  signIn: async (email, password) => {
    set({ loading: true, error: null });
    try {
      const result = await authSignIn(email, password);

      // If 2FA is required, don't apply tokens yet — return challenge to caller
      if (result.requiresTwoFactor) {
        set({ loading: false });
        return result;
      }

      applyTokens(set, result);
      scheduleRefresh(result.expiresAt, get().rehydrate);
      logActivity("Signed in");
      // Fire-and-forget, not awaited: the access token + refresh cookie set
      // above are already all the caller (the login page's redirect to
      // /studio) needs. Profile data (plan, usage, 2FA status, connected
      // services) is nice-to-have and fetched independently once the studio
      // mounts. Awaiting it here used to block the login button's spinner
      // on this second round-trip — if it was ever slow, the user saw an
      // infinite spin despite already being authenticated (the cookie was
      // set by the /login call above regardless of what happens next).
      void get().fetchProfile();
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Sign in failed.";
      set({ loading: false, error: message });
      throw err;
    }
  },

  signUp: async (name, email, password) => {
    set({ loading: true, error: null });
    try {
      const tokens = await authSignUp(name, email, password);
      applyTokens(set, tokens);
      scheduleRefresh(tokens.expiresAt, get().rehydrate);
      logActivity("Created account");
      // See the matching comment in signIn() — don't block on this.
      void get().fetchProfile();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Sign up failed.";
      set({ loading: false, error: message });
      throw err;
    }
  },

  signOut: async () => {
    if (_refreshTimer) clearTimeout(_refreshTimer);
    set({ loading: true, error: null });
    await authSignOut();
    logActivity("Signed out");
    set({ user: null, accessToken: null, expiresAt: null, loading: false, rehydrated: true });
  },

  rehydrate: async () => {
    // Deduplicate concurrent rehydrate calls — if one is already in flight,
    // every caller shares the same promise so the refresh token rotates once.
    if (_rehydrating) return _rehydrating;

    _rehydrating = withAuthLock(async () => {
      try {
        const res = await fetchWithTimeout("/api/auth/status", { credentials: "include" });
        if (!res.ok) throw new Error("status check failed");
        const { authenticated } = await res.json();

        if (!authenticated) {
          set({ user: null, accessToken: null, expiresAt: null, loading: false, rehydrated: true });
          return;
        }

        const tokens = await refreshAccessToken();
        applyTokens(set, tokens);
        scheduleRefresh(tokens.expiresAt, get().rehydrate);
        set({ rehydrated: true });
        // Fire-and-forget — see the matching comment in signIn(). The app
        // should be usable (rehydrated: true) as soon as the token refresh
        // succeeds; profile data fills in independently right after.
        void get().fetchProfile();
      } catch {
        set({ user: null, accessToken: null, expiresAt: null, loading: false, rehydrated: true });
      }
    }).finally(() => {
      _rehydrating = null;
    });

    return _rehydrating;
  },

  getValidToken: async () => {
    const { accessToken, expiresAt, rehydrate } = get();
    if (!accessToken || !expiresAt) return null;
    // Still valid with 30-second buffer
    if (expiresAt - Date.now() > 30_000) return accessToken;
    // Expired — refresh and return new token
    await rehydrate();
    return get().accessToken;
  },

  clearError: () => set({ error: null }),
}));
