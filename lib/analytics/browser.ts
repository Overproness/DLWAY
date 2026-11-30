"use client";

// Starts usage analytics in the browser: asks the server whether to collect, then records module
// visits, time in each module, clicks, rage clicks and errors. See lib/analytics/events.ts for the
// complete list of what can ever be sent.

import { toast } from "sonner";
import { getAiPolicySnapshot, subscribeAiPolicy } from "@/lib/ai/policy-state";
import { isOfflineAi } from "@/lib/ai/offline";
import { useAccountStore } from "@/lib/account-store";
import { createAnalyticsClient, type AnalyticsClient } from "./client";
import { describeClick, createRageDetector } from "./clicks";
import { analyticsModuleFor, analyticsPageFor } from "./moduleOf";
import { createModuleTimer, type ModuleTimer } from "./moduleTimer";
import { ANALYTICS_EVENT, type AnalyticsEventDetail } from "./track";
import { analyticsAllowedHere, browserAsksNotToTrack, getAnalyticsChoice, setAnalyticsChoice, subscribeAnalyticsChoice } from "./preference";

const ENDPOINT = "/api/analytics";
function policyAllowsAnalytics(): boolean {
  // Offline AI pauses analytics entirely, whatever the policy says (the guard refuses the endpoint as well).
  if (isOfflineAi()) return false;
  const policy = getAiPolicySnapshot();
  if (policy) return policy.mode === "normal";
  return !window.location.pathname.startsWith("/studio");
}

function randomId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function storedId(storage: "localStorage" | "sessionStorage", key: string): string {
  try {
    const store = window[storage];
    const existing = store.getItem(key);
    if (existing && /^[A-Za-z0-9-]{8,64}$/.test(existing)) return existing;
    const id = randomId();
    store.setItem(key, id);
    return id;
  } catch {
    return randomId();
  }
}

/** `?analytics=off` or `?analytics=on` sets the choice for this browser, so an admin or test browser
 *  can be switched off before anyone signs in. The parameter is then removed from the address. */
function applyUrlChoice(): void {
  try {
    const url = new URL(window.location.href);
    const value = url.searchParams.get("analytics");
    if (value !== "off" && value !== "on") return;
    setAnalyticsChoice(value);
    url.searchParams.delete("analytics");
    window.history.replaceState(window.history.state, "", url.pathname + (url.search ? url.search : "") + url.hash);
  } catch {
    /* an address that cannot be read is left as it is */
  }
}

const SEARCH_ENGINES: [RegExp, string][] = [
  [/(^|\.)google\./, "google"], [/(^|\.)bing\.com$/, "bing"], [/(^|\.)duckduckgo\.com$/, "duckduckgo"], [/(^|\.)yahoo\./, "yahoo"],
  [/(^|\.)baidu\.com$/, "baidu"], [/(^|\.)yandex\./, "yandex"], [/(^|\.)ecosia\.org$/, "ecosia"], [/(^|\.)brave\.com$/, "brave"],
  [/^(t\.co|twitter\.com|x\.com)$/, "x"], [/(^|\.)facebook\.com$/, "facebook"], [/^(lnkd\.in|(.*\.)?linkedin\.com)$/, "linkedin"],
  [/(^|\.)reddit\.com$/, "reddit"], [/(^|\.)github\.com$/, "github"], [/(^|\.)youtube\.com$/, "youtube"],
];

/** The referring site's host, grouped for the big ones (every Google domain is "google"); null for a visit from DLWAY itself or with no referrer. */
export function referrerGroup(referrer: string, ownHost: string): string | null {
  try {
    const host = new URL(referrer).host.toLowerCase();
    if (!host || host === ownHost.toLowerCase()) return null;
    for (const [pattern, name] of SEARCH_ENGINES) if (pattern.test(host)) return name;
    return host.replace(/^www\./, "");
  } catch {
    return null;
  }
}

export interface VisitSource {
  ref?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
}

let visitSource: VisitSource | null = null;

/** Where this visit came from: the referring site and the campaign tags of the first address, worked out once. The address itself is never kept. */
function readVisitSource(): VisitSource {
  if (visitSource) return visitSource;
  const out: VisitSource = {};
  try {
    const ref = referrerGroup(document.referrer, window.location.host);
    if (ref) out.ref = ref;
    const params = new URL(window.location.href).searchParams;
    for (const key of ["utm_source", "utm_medium", "utm_campaign"] as const) {
      const value = params.get(key);
      if (value) out[key] = value;
    }
  } catch {
    /* an address that cannot be read has no source */
  }
  visitSource = out;
  return out;
}

let sourceRemembered = false;

/** Leaves the visit's source in a short-lived cookie so the server can say where a sign-up came from. Only when collection is on for this
 *  visitor; it holds a host and a campaign word, nothing else. */
function rememberSource(): void {
  if (sourceRemembered) return;
  sourceRemembered = true;
  const source = readVisitSource();
  if (!source.ref && !source.utm_source) return;
  try {
    document.cookie = `dlway_src=${source.ref ?? ""}|${source.utm_source ?? ""}; path=/; max-age=3600; SameSite=Lax${window.location.protocol === "https:" ? "; Secure" : ""}`;
  } catch {
    /* cookies blocked */
  }
}

let client: AnalyticsClient | null = null;
let timer: ModuleTimer | null = null;
let currentModule = "website";
let currentPage: string | undefined;
let announced = false;
let stop: (() => void) | null = null;

function accessToken(): string | null {
  return useAccountStore.getState().accessToken;
}

/** Asks the server whether to collect from this visitor, who may now be signed in to an excluded account. */
export async function checkAnalytics(): Promise<void> {
  if (!client) return;
  if (!policyAllowsAnalytics() || !analyticsAllowedHere(getAnalyticsChoice(), browserAsksNotToTrack())) {
    client.setEnabled(false);
    return;
  }
  try {
    const token = accessToken();
    const res = await fetch(ENDPOINT, { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: "no-store" });
    const body = (await res.json()) as { enabled?: boolean };
    const on = policyAllowsAnalytics() && res.ok && body.enabled === true;
    client?.setEnabled(on);
    if (on) rememberSource();
  } catch {
    client?.setEnabled(false);
  }
}

/** The person moved to another part of the site (or has just arrived). */
export function enterAnalyticsModule(pathname: string | null): void {
  if (!client || !timer) return;
  const next = analyticsModuleFor(pathname);
  const page = analyticsPageFor(pathname);
  if (!announced) {
    client.track("module_view", { module: next, page, ...readVisitSource() });
  } else if (next !== currentModule) {
    client.track("module_view", { module: next, from: currentModule, page });
  } else if (page !== undefined && page !== currentPage) {
    // Moving between website pages is a page view too.
    client.track("module_view", { module: next, page });
  }
  announced = true;
  currentModule = next;
  currentPage = page;
  timer.enter(next);
}

export function trackAnalytics(name: Parameters<AnalyticsClient["track"]>[0], props: Record<string, unknown> = {}): void {
  client?.track(name, { module: currentModule, ...props });
}

export function startAnalytics(): () => void {
  if (typeof window === "undefined" || stop) return stop ?? (() => {});
  applyUrlChoice();

  const instance = createAnalyticsClient({
    anonId: storedId("localStorage", "dlway:aid"),
    sessionId: storedId("sessionStorage", "dlway:sid"),
    now: () => Date.now(),
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (handle) => window.clearTimeout(handle as number),
    send: (batch, { beacon }) => {
      if (!policyAllowsAnalytics()) return;
      const body = JSON.stringify(batch);
      if (beacon && typeof navigator.sendBeacon === "function") {
        navigator.sendBeacon(ENDPOINT, new Blob([body], { type: "application/json" }));
        return;
      }
      const token = accessToken();
      void fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body,
        keepalive: true,
      }).catch(() => {});
    },
  });
  client = instance;
  if (!policyAllowsAnalytics()) instance.setEnabled(false);
  announced = false;

  const moduleTimer = createModuleTimer({
    now: () => Date.now(),
    emit: (module, seconds) => instance.track("module_time", { module, seconds }),
  });
  timer = moduleTimer;

  const rage = createRageDetector({ now: () => Date.now() });
  const onClick = (e: MouseEvent) => {
    moduleTimer.activity();
    const described = describeClick(e.target);
    if (!described) return;
    instance.track("ui_click", { module: currentModule, ...described });
    if (rage.record(e.clientX, e.clientY, `${described.role}:${described.label}`)) instance.track("rage_click", { module: currentModule, ...described });
  };
  const onActivity = () => moduleTimer.activity();

  // The same error often repeats in a loop; report each message once a while, and never flood.
  const seen = new Map<string, number>();
  let errorCount = 0;
  const reportError = (kind: "error" | "promise", message: string) => {
    const key = `${kind}:${message.slice(0, 80)}`;
    const at = Date.now();
    if (!message || errorCount >= 20 || at - (seen.get(key) ?? 0) < 30_000) return;
    seen.set(key, at);
    errorCount++;
    instance.track("client_error", { module: currentModule, kind, message });
  };
  const onError = (e: ErrorEvent) => reportError("error", e.message);
  const onRejection = (e: PromiseRejectionEvent) => reportError("promise", e.reason instanceof Error ? e.reason.message : typeof e.reason === "string" ? e.reason : "");

  // Errors the app shows to the person as a toast are the ones they actually hit.
  const toastApi = toast as unknown as { error: (...args: unknown[]) => unknown };
  const originalToastError = toastApi.error;
  toastApi.error = (...args: unknown[]) => {
    if (typeof args[0] === "string") instance.track("user_error", { module: currentModule, message: args[0] });
    return originalToastError.apply(toast, args);
  };

  const onVisibility = () => {
    const visible = document.visibilityState === "visible";
    moduleTimer.setVisible(visible);
    if (!visible) {
      moduleTimer.flush();
      instance.flush(true);
    }
  };
  const onPageHide = () => {
    moduleTimer.flush();
    instance.flush(true);
  };

  // Other parts of the app say what was done (a project made, a model trained) without importing this file.
  const onTrack = (e: Event) => {
    const detail = (e as CustomEvent<AnalyticsEventDetail>).detail;
    if (detail?.name) instance.track(detail.name, { module: currentModule, ...detail.props });
  };
  window.addEventListener(ANALYTICS_EVENT, onTrack);

  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onActivity, true);
  document.addEventListener("scroll", onActivity, { capture: true, passive: true });
  document.addEventListener("pointermove", onActivity, { capture: true, passive: true });
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  const unsubscribeChoice = subscribeAnalyticsChoice(() => void checkAnalytics());
  const unsubscribePolicy = subscribeAiPolicy(() => { if (!policyAllowsAnalytics()) instance.setEnabled(false); else void checkAnalytics(); });

  stop = () => {
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onActivity, true);
    document.removeEventListener("scroll", onActivity, true);
    document.removeEventListener("pointermove", onActivity, true);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener(ANALYTICS_EVENT, onTrack);
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    unsubscribeChoice();
    unsubscribePolicy();
    toastApi.error = originalToastError;
    moduleTimer.flush();
    instance.flush(true);
    client = null;
    timer = null;
    stop = null;
  };
  return stop;
}
