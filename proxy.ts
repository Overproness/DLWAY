import { NextRequest, NextResponse } from "next/server";
import { readNetworkPolicyCookie } from "@/lib/ai/network-cookie";
import { AI_NETWORK_COOKIE, industryConnectSources } from "@/lib/ai/network-policy";
import { policyLayerSchema } from "@/lib/ai/policy";

const PROTECTED = ["/studio"];


// Third-party hosts the app legitimately loads script/worker content from at
// runtime: @monaco-editor/react's default loader and the Pyodide/TFJS Web
// Workers (public/pyodide-worker.js, tfjs-worker.js) pull their runtime from
// jsdelivr via <script>/importScripts, and the sandboxed D3 chart iframe
// (components/studio/dashboard/ChartArea.tsx, srcDoc — inherits this
// document's CSP since srcdoc has no response of its own to carry a header)
// loads d3 from the same CDN.
const JSDELIVR = "https://cdn.jsdelivr.net";
const SANDBOX_WORKER_PATHS = ["/pyodide-worker.js", "/js-sandbox-worker.js", "/tfjs-worker.js", "/webllm-worker.js", "/glm-ocr-worker.js"];

// Baseline CSP for the app itself. Deliberately omits 'unsafe-eval': the
// only code paths that need full eval()/new Function() are the JS/Python
// sandbox Web Workers, which run untrusted user/LLM-authored code by design
// (gated behind an explicit permission prompt — see lib/copilot/tools/fs.ts)
// and are isolated in their own worker realm with no DOM/cookie access.
// Those get their own, separately-scoped CSP below instead of loosening this
// one for every page. 'wasm-unsafe-eval' (a narrower grant than 'unsafe-eval',
// WebAssembly-only) covers Pyodide/TFJS's WASM backends.
//
// script-src carries a per-request nonce (not a static allowlist) because
// Next's own RSC-streaming hydration scripts are emitted as inline <script>
// tags — without a nonce they trip 'script-src' and the page never hydrates.
//
// 'strict-dynamic' lets a script that already carries the nonce load more
// scripts (Next's chunks, Monaco's loader and its modules, the extra scripts a
// chart frame asks for) without each needing an allowlisted host. It is why
// script-src names no hosts: a host allowlist can be bypassed through any
// script the host serves, and browsers that understand 'strict-dynamic' ignore
// the list anyway. Workers are governed by worker-src, which stays as is.
//
// 'unsafe-eval' is added only in development: React dev mode uses eval() to
// reconstruct call stacks for its debugging features and warns without it.
// React never calls eval() in production, so prod keeps the tighter policy.
const IS_DEV = process.env.NODE_ENV !== "production";

function firebaseAuthOrigin(): string {
  const domain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN;
  if (!domain || !/^[a-zA-Z0-9.-]+(?::[0-9]+)?$/.test(domain)) return "";
  return `https://${domain}`;
}

// When this site serves its own copies of the editor and chart libraries (lib/net/ownCopies.ts), their stylesheets and fonts come from
// here, so no other host may style the page. The fonts of the site itself are files in app/fonts (no font CDN at all).
const OWN_COPIES = !!process.env.NEXT_PUBLIC_OWN_COPY_BASES;
const STYLE_HOSTS = OWN_COPIES ? "" : ` ${JSDELIVR}`;

// Google's file picker draws itself in frames of Google's own. Only a build that has Google Drive set up allows them.
const GOOGLE_PICKER_FRAMES = process.env.NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID ? " https://docs.google.com https://drive.google.com https://accounts.google.com" : "";

function buildAppCsp(nonce: string) {
  return [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${IS_DEV ? " 'unsafe-eval'" : ""}`,
    // Monaco's default loader (@monaco-editor/react) pulls editor.main.css
    // and its codicon webfont from the same jsdelivr CDN as its JS runtime —
    // needs the same allowance here, not just in script-src/worker-src.
    `style-src 'self' 'unsafe-inline'${STYLE_HOSTS}`,
    "img-src 'self' data: blob: https:",
    `font-src 'self' data:${STYLE_HOSTS}`,
    // Broad on purpose: DataHub/database connectors are a "load data from any
    // API/DB the user points us at" feature, so connect-src can't be scoped to
    // a fixed allowlist without breaking that. The narrower directives above
    // (script-src, object-src, frame-ancestors, base-uri, form-action) carry
    // most of this policy's actual XSS/clickjacking defense.
    // Explicitly selected local Jupyter runtimes use HTTP and kernel WebSockets.
    // Keep insecure connections scoped to loopback; arbitrary HTTP hosts stay blocked.
    "connect-src 'self' https: wss: blob: data: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*",
    `worker-src 'self' blob: ${JSDELIVR}`,
    `frame-src 'self' ${firebaseAuthOrigin()}${GOOGLE_PICKER_FRAMES}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

// The JS/Python sandbox workers execute arbitrary user/LLM-authored code as
// their core function — they need 'unsafe-eval' for new Function()/eval().
// Scoped to just these worker script responses (a worker's own HTTP response
// headers govern its execution realm) rather than the whole app.
const SANDBOX_WORKER_CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob: ${JSDELIVR}`,
  `connect-src 'self' https: wss: blob:`,
  `worker-src 'self' blob: ${JSDELIVR}`,
  "object-src 'none'",
  "base-uri 'self'",
].join("; ");

// The Deployment preview frame (public/deploy-runtime/preview.html) runs a bundle: its own runtime, a model, and a page that someone
// designed. It is shown inside the Studio and must be unable to reach it, so its response carries a policy of its own:
//   - `sandbox` without allow-same-origin gives it an opaque origin however it is opened, even as a top-level page. The Studio's
//     cookies, storage and tokens are out of its reach, and the attribute on the iframe is a second lock, not the only one.
//   - It may be framed by the Studio and by nothing else (`frame-ancestors 'self'`), where every other page is never framed.
//   - Scripts are our own files and the blob URLs the page makes from the bundle's runtime. The one outside script host is the
//     CDN transformers.js is imported from, for a model that reads text or pictures through a Hugging Face encoder, and the
//     only connections it can open are to blobs and to Hugging Face and that CDN, for the same reason.
// The Studio gives it files by message; it fetches nothing else.
const PREVIEW_FRAME_PATHS = ["/deploy-runtime/preview.html"];
const PREVIEW_FRAME_CSP = [
  "sandbox allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox",
  "default-src 'none'",
  `script-src 'self' blob: 'wasm-unsafe-eval' ${JSDELIVR}`,
  "style-src 'unsafe-inline'",
  "img-src data: blob: https:",
  "media-src blob: data:",
  "font-src data:",
  `connect-src blob: data: ${JSDELIVR} https://huggingface.co https://*.huggingface.co https://*.hf.co`,
  "worker-src blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join("; ");

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const allowedOrigins = (process.env.STUDIO_GATEWAY_ALLOWED_ORIGINS ?? "").split(",").map(value => value.trim()).filter(Boolean);
  const origin = req.headers.get("origin");
  if (pathname.startsWith("/api/") && allowedOrigins.length && origin) {
    if (origin !== req.nextUrl.origin && !allowedOrigins.includes(origin)) return NextResponse.json({ error: "Origin is not approved for this internal gateway." }, { status: 403 });
    const headers = { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS", "Access-Control-Allow-Headers": "Authorization,Content-Type,X-Studio-Project,X-Studio-Agent-Run", "Access-Control-Allow-Private-Network": "true", "Vary": "Origin" };
    if (req.method === "OPTIONS") return new NextResponse(null, { status: 204, headers });
    return NextResponse.next({ headers });
  }
  const installation = policyLayerSchema.parse(process.env.STUDIO_AI_POLICY ? JSON.parse(process.env.STUDIO_AI_POLICY) : {});
  const networkPolicy = installation.mode !== "normal" ? installation : readNetworkPolicyCookie(req.cookies.get(AI_NETWORK_COOKIE)?.value);
  const industry = networkPolicy && networkPolicy.mode !== "normal";
  const hasRefreshToken = req.cookies.has("dlway_refresh");

  // A guest trying the Studio without an account (/try, lib/guest.ts) is let in too; the page checks which it is, and the server's
  // routes still refuse a guest.
  const isGuest = req.cookies.get("dlway_guest")?.value === "1";
  if (PROTECTED.some((r) => pathname.startsWith(r))) {
    if (!hasRefreshToken && !isGuest) {
      return NextResponse.redirect(new URL("/login", req.url));
    }
  }

  if (SANDBOX_WORKER_PATHS.includes(pathname)) {
    const response = NextResponse.next();
    response.headers.set("Content-Security-Policy", industry ? `default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob: ${networkPolicy.networkOrigins.join(" ")}; connect-src ${industryConnectSources(networkPolicy, req.nextUrl.origin, true).join(" ")}; worker-src 'self' blob:; object-src 'none'` : SANDBOX_WORKER_CSP);
    return response;
  }

  if (PREVIEW_FRAME_PATHS.includes(pathname)) {
    const response = NextResponse.next();
    response.headers.set("Content-Security-Policy", industry ? `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; connect-src ${industryConnectSources(networkPolicy, req.nextUrl.origin, true).join(" ")}; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; sandbox allow-scripts; frame-ancestors 'self'` : PREVIEW_FRAME_CSP);
    return response;
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = industry ? buildAppCsp(nonce).replace(/connect-src[^;]+/, `connect-src ${industryConnectSources(networkPolicy, req.nextUrl.origin).join(" ")}`).replace(/img-src[^;]+/, "img-src 'self' data: blob:").replace(/style-src[^;]+/, "style-src 'self' 'unsafe-inline'").replace(/font-src[^;]+/, "font-src 'self' data:").replace(/worker-src[^;]+/, "worker-src 'self' blob:") : buildAppCsp(nonce);

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  // The crawler files are plain text with no page behind them, so they skip the proxy: no nonce to mint,
  // no redirect to run, and nothing between a crawler and the answer.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|llms.txt|llms-full.txt|manifest.webmanifest).*)"],
};
