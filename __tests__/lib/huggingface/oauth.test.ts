// Sign in with Hugging Face without a server of ours: which client id is used where, what travels with the sign-in, what the callback does with the library's
// answer, and what the click does when the popup is blocked. The Hugging Face side is a stand-in; what it really answers is a manual pass (see the plan).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hub = vi.hoisted(() => ({
  oauthLoginUrl: vi.fn(async (options: { clientId: string; redirectUrl: string; scopes: string; state: string }) => `https://huggingface.co/oauth/authorize?client_id=${encodeURIComponent(options.clientId)}&redirect_uri=${encodeURIComponent(options.redirectUrl)}&scope=${encodeURIComponent(options.scopes)}&state=${encodeURIComponent(options.state)}`),
  oauthHandleRedirect: vi.fn(),
}));
vi.mock("@huggingface/hub", () => hub);

const setSignIn = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/huggingface/token", () => ({ setHfSignIn: setSignIn }));

import { HF_CALLBACK_PATH, HF_CIMD_PATH, HF_SIGNIN_SCOPES, accountOf, completeHfSignIn, hfAuthorizeUrl, hfClientId, hfRedirectUrl, parseSignInState, safeReturnTo, signInWithHuggingFace } from "@/lib/huggingface/oauth";

const place = (origin: string) => {
  const url = new URL(origin);
  return { origin: url.origin, hostname: url.hostname, protocol: url.protocol };
};

describe("which client id signs in", () => {
  it("is the registered app's wherever one is configured, which is what localhost needs", () => {
    expect(hfClientId(place("http://localhost:3005"), "9ba04374-id")).toBe("9ba04374-id");
    expect(hfClientId(place("https://dlway.org"), "  9ba04374-id  ")).toBe("9ba04374-id");
  });

  it("is the address of the site's own metadata document on a public https address, so a copy of DLWAY at another address needs nothing registered", () => {
    expect(hfClientId(place("https://models.example.org"), undefined)).toBe(`https://models.example.org${HF_CIMD_PATH}`);
    expect(hfClientId(place("https://models.example.org"), "")).toBe(`https://models.example.org${HF_CIMD_PATH}`);
  });

  it("is none where Hugging Face could not read a document and no app is registered: then the pasted token is the way", () => {
    expect(hfClientId(place("http://localhost:3005"), undefined)).toBeNull();
    expect(hfClientId(place("http://127.0.0.1:3000"), undefined)).toBeNull();
    expect(hfClientId(place("http://my-lan-box:3000"), undefined)).toBeNull();
    expect(hfClientId(place("https://localhost:3443"), undefined)).toBeNull();
  });
});

describe("what travels with a sign-in", () => {
  it("returns to a path in this site and nowhere else", () => {
    expect(safeReturnTo("/studio/deployment?x=1")).toBe("/studio/deployment?x=1");
    for (const bad of ["//evil.example/x", "https://evil.example", "javascript:alert(1)", "studio", "/a b", undefined, 5]) expect(safeReturnTo(bad)).toBeUndefined();
  });

  it("reads back as it was sent, and a state that is not ours reads as a popup with nowhere to go back to", () => {
    expect(parseSignInState(JSON.stringify({ mode: "redirect", returnTo: "/studio/deployment" }))).toEqual({ mode: "redirect", returnTo: "/studio/deployment" });
    expect(parseSignInState(JSON.stringify({ mode: "popup", returnTo: "//evil.example" }))).toEqual({ mode: "popup", returnTo: undefined });
    expect(parseSignInState("not json")).toEqual({ mode: "popup" });
    expect(parseSignInState(undefined)).toEqual({ mode: "popup", returnTo: undefined });
  });

  it("asks for what publishing needs and nothing wider", () => {
    expect(HF_SIGNIN_SCOPES).toBe("openid profile contribute-repos");
    expect(HF_SIGNIN_SCOPES).not.toMatch(/write|manage|read-repos|email/);
  });
});

describe("the sign-in address and the callback", () => {
  beforeEach(() => {
    vi.stubGlobal("location", { origin: "http://localhost:3005", hostname: "localhost", protocol: "http:", pathname: "/studio/deployment", search: "" });
    vi.stubEnv("NEXT_PUBLIC_HF_OAUTH_CLIENT_ID", "9ba04374-id");
    hub.oauthLoginUrl.mockClear();
    hub.oauthHandleRedirect.mockReset();
    setSignIn.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("goes back to the callback page of this address, with the scopes and the state the click gave it", async () => {
    const url = new URL(await hfAuthorizeUrl({ mode: "popup", returnTo: "/studio/deployment" }));
    expect(url.searchParams.get("client_id")).toBe("9ba04374-id");
    expect(url.searchParams.get("redirect_uri")).toBe(`http://localhost:3005${HF_CALLBACK_PATH}`);
    expect(hfRedirectUrl()).toBe(`http://localhost:3005${HF_CALLBACK_PATH}`);
    expect(url.searchParams.get("scope")).toBe(HF_SIGNIN_SCOPES);
    expect(JSON.parse(url.searchParams.get("state")!)).toEqual({ mode: "popup", returnTo: "/studio/deployment" });
  });

  it("keeps what the library returns: the token, when it stops, what it may do, whose it is", async () => {
    const expires = new Date(Date.now() + 8 * 3600_000);
    hub.oauthHandleRedirect.mockResolvedValue({ accessToken: "hf_oauth_1", accessTokenExpiresAt: expires, scope: "openid profile contribute-repos", state: JSON.stringify({ mode: "redirect", returnTo: "/studio/deployment" }), userInfo: { preferred_username: "ana-ml", name: "Ana", picture: "https://x.example/a.png" } });
    const done = await completeHfSignIn("http://localhost:3005/oauth/callback/huggingface?code=abc&state=xyz");
    expect(hub.oauthHandleRedirect).toHaveBeenCalledWith({ redirectedUrl: "http://localhost:3005/oauth/callback/huggingface?code=abc&state=xyz" });
    expect(setSignIn).toHaveBeenCalledWith({ token: "hf_oauth_1", expiresAt: expires.getTime(), scopes: ["openid", "profile", "contribute-repos"], account: { name: "ana-ml", fullName: "Ana", avatarUrl: "https://x.example/a.png" } });
    expect(done).toEqual({ account: { name: "ana-ml", fullName: "Ana", avatarUrl: "https://x.example/a.png" }, state: { mode: "redirect", returnTo: "/studio/deployment" } });
  });

  it("keeps nothing when Hugging Face refuses, and says why in the library's words", async () => {
    hub.oauthHandleRedirect.mockRejectedValue(new Error("access_denied: The user denied the request"));
    await expect(completeHfSignIn("http://localhost:3005/oauth/callback/huggingface?error=access_denied")).rejects.toThrow("access_denied");
    expect(setSignIn).not.toHaveBeenCalled();
  });

  it("names the account whatever Hugging Face leaves out of its answer", () => {
    expect(accountOf({ preferred_username: "ana-ml" })).toEqual({ name: "ana-ml", fullName: undefined, avatarUrl: undefined });
    expect(accountOf({})).toEqual({ name: "", fullName: undefined, avatarUrl: undefined });
  });

  it("takes over the page when the popup is blocked, and comes back to where the person was", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { open: () => null, location: { assign }, setInterval, clearInterval });
    const outcome = await signInWithHuggingFace();
    expect(outcome).toEqual({ kind: "redirecting" });
    const sent = new URL(assign.mock.calls[0][0] as string);
    expect(JSON.parse(sent.searchParams.get("state")!)).toEqual({ mode: "redirect", returnTo: "/studio/deployment" });
  });

  it("opens the popup before anything is waited for, and says what failed when sign-in is not set up", async () => {
    const popup = { closed: false, close: vi.fn(), document: { title: "" }, location: { href: "" } };
    const open = vi.fn(() => popup);
    vi.stubGlobal("window", { open, location: { assign: vi.fn() }, setInterval, clearInterval });
    vi.stubEnv("NEXT_PUBLIC_HF_OAUTH_CLIENT_ID", "");
    const outcome = await signInWithHuggingFace();
    expect(open).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ kind: "failed", error: expect.stringContaining("not set up") });
    expect(popup.close).toHaveBeenCalled();
  });
});
