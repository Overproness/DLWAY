// The visitor's own choice about usage analytics, kept in this browser. Nothing is collected when
// they have switched it off, and a browser that sends Do Not Track or Global Privacy Control is
// treated as having switched it off unless they switch it on themselves.

const KEY = "dlway:analytics";
const listeners = new Set<() => void>();

export type AnalyticsChoice = "on" | "off" | null;

function read(): AnalyticsChoice {
  try {
    const value = localStorage.getItem(KEY);
    return value === "on" || value === "off" ? value : null;
  } catch {
    return null;
  }
}

export function getAnalyticsChoice(): AnalyticsChoice {
  return typeof window === "undefined" ? null : read();
}

export function setAnalyticsChoice(choice: AnalyticsChoice): void {
  try {
    if (choice) localStorage.setItem(KEY, choice);
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: the choice still applies to this visit through the listeners */
  }
  listeners.forEach((listener) => listener());
}

export function subscribeAnalyticsChoice(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => e.key === KEY && listener();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function browserAsksNotToTrack(nav: Pick<Navigator, "doNotTrack"> & { globalPrivacyControl?: boolean } = navigator): boolean {
  return nav.doNotTrack === "1" || nav.globalPrivacyControl === true;
}

/** Whether this browser may send usage information, before the server is asked. */
export function analyticsAllowedHere(choice: AnalyticsChoice, doNotTrack: boolean): boolean {
  if (choice === "off") return false;
  if (choice === "on") return true;
  return !doNotTrack;
}
