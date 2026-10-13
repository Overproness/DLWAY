// Serves /deploy-runtime/ from the repository's public/ folder, the way the dev server does, for tests that run a code path which
// fetches the DLWAY runtime by a relative address (the pipeline's Build package step, which builds a page in the Studio's browser).
// Every other address goes to the real fetch untouched.

import { readFile } from "node:fs/promises";
import { join } from "node:path";

const realFetch = globalThis.fetch;

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("/deploy-runtime/")) {
    try {
      return new Response(new Uint8Array(await readFile(join(process.cwd(), "public", url))));
    } catch {
      return new Response("not found", { status: 404 });
    }
  }
  return realFetch(input, init);
}) as typeof fetch;
