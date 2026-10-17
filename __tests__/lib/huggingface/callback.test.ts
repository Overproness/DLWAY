// @vitest-environment jsdom
// The page Hugging Face sends the browser back to. What matters is what it does with the one-time code in its address: it is out of the address before
// anything is waited for, it is never shown or sent anywhere, and an error says what went wrong without it. (The Studio's analytics records module names,
// click labels and error messages from an allowlist, never an address; this checks the page adds nothing of its own.)

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const complete = vi.hoisted(() => vi.fn());
vi.mock("@/lib/huggingface/oauth", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/huggingface/oauth")>()), completeHfSignIn: complete }));

import { HuggingFaceCallback, afterSignIn, sanitizeAuthError } from "../../../app/oauth/callback/huggingface/HuggingFaceCallback";
import { analyticsModuleFor } from "../../../lib/analytics/moduleOf";
import { normalizeEvent } from "../../../lib/analytics/events";

const CODE = "SECRET-CODE-4f9a";
const calledWithAddress = `http://localhost:3000/oauth/callback/huggingface?code=${CODE}&state=%7B%22nonce%22%3A%22n%22%7D`;

let root: Root;
let container: HTMLDivElement;
const posted: unknown[] = [];

beforeEach(() => {
  complete.mockReset();
  posted.length = 0;
  // The callback tells the Studio tab over a BroadcastChannel.
  (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel = class {
    postMessage(message: unknown) {
      posted.push(message);
    }
    close() {}
  };
  window.history.replaceState(null, "", `/oauth/callback/huggingface?code=${CODE}&state=%7B%22nonce%22%3A%22n%22%7D`);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const mount = () => act(async () => root.render(createElement(HuggingFaceCallback)));

describe("the code in the address", () => {
  it("is out of the address at once, and the library still gets it to use", async () => {
    let addressWhenCalled = "";
    complete.mockImplementation(async (url: string) => {
      addressWhenCalled = window.location.href;
      expect(url).toBe(calledWithAddress);
      return new Promise(() => {}); // never answers: the page is still working
    });
    await mount();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(addressWhenCalled).toBe("http://localhost:3000/oauth/callback/huggingface");
    expect(window.location.search).toBe("");
    expect(document.body.textContent).not.toContain(CODE);
  });

  it("is used once, however many times the page renders", async () => {
    complete.mockImplementation(() => new Promise(() => {}));
    await mount();
    await act(async () => root.render(createElement(HuggingFaceCallback)));
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("is never in an error: not in the page, not in what is told to the Studio tab", async () => {
    complete.mockRejectedValue(new Error(`Failed to parse redirected URL: ${calledWithAddress}`));
    await mount();
    expect(document.body.textContent).toContain("The sign-in did not finish");
    expect(document.body.textContent).not.toContain(CODE);
    expect(JSON.stringify(posted)).not.toContain(CODE);
    expect(posted).toEqual([{ type: "signin", ok: false, error: expect.any(String) }]);
  });

  it("is taken out of any message, whatever carries it", () => {
    expect(sanitizeAuthError(`bad ?code=${CODE}&state=abc`)).toBe("bad ?code=…&state=…");
    expect(sanitizeAuthError(`see ${calledWithAddress} for it`)).toBe("see the sign-in address for it");
    expect(sanitizeAuthError("access_denied: The user denied the request")).toBe("access_denied: The user denied the request");
    expect(sanitizeAuthError("x".repeat(1000))).toHaveLength(300);
  });

  it("is not something the Studio's analytics can see: it reads the module from the path only, and what it does record of an error is the sanitized words", () => {
    expect(analyticsModuleFor(`/oauth/callback/huggingface?code=${CODE}`)).toBe("website");
    const shown = sanitizeAuthError(`Failed to parse redirected URL: ${calledWithAddress}`);
    const recorded = normalizeEvent({ name: "user_error", props: { module: "website", message: shown } });
    expect(JSON.stringify(recorded)).not.toContain(CODE);
    // Even an error that carried the code unsanitized would not leave the page as itself: the event has only a module and a short scrubbed message.
    expect(Object.keys(normalizeEvent({ name: "user_error", props: { module: "website", message: "x", url: calledWithAddress } })!.properties).sort()).toEqual(["message", "module"]);
  });
});

describe("what happens when the token is kept", () => {
  it("a popup tells the page that opened it and closes; a page that was taken over goes back", () => {
    expect(afterSignIn({ mode: "popup" }, true)).toEqual({ kind: "tell-and-close" });
    expect(afterSignIn({ mode: "popup", returnTo: "/studio/deployment" }, false)).toEqual({ kind: "go", to: "/studio/deployment" });
    expect(afterSignIn({ mode: "redirect", returnTo: "/studio/deployment" }, true)).toEqual({ kind: "go", to: "/studio/deployment" });
  });

  it("never goes anywhere outside this site, and goes to the Studio when it was not told where", () => {
    expect(afterSignIn({ mode: "redirect", returnTo: "//evil.example/steal" }, false)).toEqual({ kind: "go", to: "/studio" });
    expect(afterSignIn({ mode: "redirect", returnTo: "https://evil.example" }, false)).toEqual({ kind: "go", to: "/studio" });
    expect(afterSignIn({ mode: "redirect" }, false)).toEqual({ kind: "go", to: "/studio" });
  });

  it("tells the Studio tab who signed in, and says so on the page", async () => {
    complete.mockResolvedValue({ account: { name: "ana-ml" }, state: { mode: "popup" } });
    Object.defineProperty(window, "opener", { value: {}, configurable: true });
    const close = vi.spyOn(window, "close").mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      await mount();
      expect(posted).toEqual([{ type: "signin", ok: true, account: { name: "ana-ml" } }]);
      expect(document.body.textContent).toContain("Signed in as ana-ml");
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      expect(close).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      Object.defineProperty(window, "opener", { value: null, configurable: true });
    }
  });
});
