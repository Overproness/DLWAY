"use client";

import { useMemo, useSyncExternalStore } from "react";
import { PROVIDER_SETTINGS_KEY, readProviderSettings, type AISettingsV2 } from "@/lib/ai/settings";

function subscribe(listener: () => void): () => void {
  window.addEventListener("studio:aiSettingsChanged", listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener("studio:aiSettingsChanged", listener);
    window.removeEventListener("storage", listener);
  };
}
const snapshot = () => (typeof localStorage === "undefined" ? null : localStorage.getItem(PROVIDER_SETTINGS_KEY));

/** The saved provider settings (connections and Research caps), current as they are changed on this screen or another. */
export function useProviderSettings(): AISettingsV2 | null {
  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  return useMemo(() => readProviderSettings(), [raw]); // eslint-disable-line react-hooks/exhaustive-deps -- `raw` is the signal that the stored settings changed
}
