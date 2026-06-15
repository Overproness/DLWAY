// lib/api-fetch.ts

import { useAccountStore } from "./account-store";

let refreshPromise: Promise<boolean> | null = null;

async function ensureFreshToken(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = fetch("/api/auth/refresh", { method: "POST" })
      .then((r) => {
        if (!r.ok) {
          // If the refresh endpoint itself returns 401,
          // the session is dead – sign the user out.
          if (r.status === 401) {
            // Defer the state update so we don't cause a render
            // inside an already running render cycle.
            setTimeout(() => useAccountStore.getState().signOut(), 0);
          }
          return false;
        }
        return true;
      })
      .catch(() => false)
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

async function request(url: string, init?: RequestInit): Promise<Response> {
  let res = await fetch(url, init);

  if (res.status === 401 && !url.startsWith("/api/auth/")) {
    const refreshed = await ensureFreshToken();
    if (refreshed) {
      // Retry the original request with a fresh token
      res = await fetch(url, init);
    }
  }

  return res;
}

function withJsonBody(
  init: RequestInit | undefined,
  body: unknown
): RequestInit {
  return {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
    body: JSON.stringify(body),
  };
}

export const apiFetch = {
  get: (url: string, init?: RequestInit) =>
    request(url, { ...init, method: "GET" }),

  post: (url: string, body?: unknown, init?: RequestInit) =>
    request(url, { ...withJsonBody(init, body ?? {}), method: "POST" }),

  put: (url: string, body?: unknown, init?: RequestInit) =>
    request(url, { ...withJsonBody(init, body ?? {}), method: "PUT" }),

  patch: (url: string, body?: unknown, init?: RequestInit) =>
    request(url, { ...withJsonBody(init, body ?? {}), method: "PATCH" }),

  delete: (url: string, init?: RequestInit) =>
    request(url, { ...init, method: "DELETE" }),
};