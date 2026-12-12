// What the browser says about the connection (the Network Information API, in Chromium browsers): data saver on, or a link slow
// enough that optional downloads should wait. Browsers that do not say (Safari, Firefox) are treated as not slow.

interface NetworkInformation extends EventTarget {
  saveData?: boolean;
  effectiveType?: "slow-2g" | "2g" | "3g" | "4g";
  /** Estimated bandwidth in megabits per second. */
  downlink?: number;
}

function connection(): NetworkInformation | undefined {
  return typeof navigator === "undefined" ? undefined : (navigator as Navigator & { connection?: NetworkInformation }).connection;
}

/** Data saver is on, or the connection is 2G-like or under about 0.7 Mbit/s. */
export function isSlowConnection(): boolean {
  const c = connection();
  if (!c) return false;
  if (c.saveData) return true;
  if (c.effectiveType === "slow-2g" || c.effectiveType === "2g") return true;
  return typeof c.downlink === "number" && c.downlink > 0 && c.downlink < 0.7;
}

/** Calls back when the browser's estimate changes; returns the unsubscribe. */
export function onConnectionChange(callback: () => void): () => void {
  const c = connection();
  c?.addEventListener?.("change", callback);
  return () => c?.removeEventListener?.("change", callback);
}
