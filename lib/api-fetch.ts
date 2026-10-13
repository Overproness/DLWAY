// lib/api-fetch.ts

import { useAccountStore } from "./account-store";

let _ensuring: Promise<boolean> | null = null;

async function ensureFreshToken(): Promise<boolean> {
  if (!_ensuring) {
    _ensuring = (async () => {
      try {
        // Use the store's rehydrate() so all refresh paths share the
        // same client-side lock — no racing requests with the same cookie.
        await useAccountStore.getState().rehydrate();
        return !!useAccountStore.getState().accessToken;
      } catch {
        return false;
      } finally {
        _ensuring = null;
      }
    })();
  }
  return _ensuring;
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