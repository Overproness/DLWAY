// Publishing: a bundle becomes a static Space or a GitHub Pages site in the person's own account, in requests the browser makes itself. Hugging Face and
// GitHub are stand-ins here (their real answers are a manual pass: sign-in needs a person at a consent page); what is checked is what is sent, what is
// recorded about it, and that every refusal is turned into words that say what to do, with no wider permission ever asked for.

import { describe, expect, it, vi } from "vitest";
import type { BundleFile } from "@/lib/deploy/bundle/files";
import { GitHubPublishError, inspectGitHubToken, pagesUrl, publishGitHubPages, repoSlug, unpublishGitHubPages } from "@/lib/deploy/publish/github";
import { HfPublishError, deleteModelRepo, deleteStaticSpace, explainHubError, hubLicense, inspectHfToken, modelRepoReadme, modelRepoUrl, publishModelRepo, publishPythonSpace, publishStaticSpace, spaceReadme, spaceSettingsUrl, spaceSiteUrl, spaceSlug, type Hub } from "@/lib/deploy/publish/huggingface";

const file = (path: string, text: string, contentType = "text/plain"): BundleFile => ({ path, bytes: new TextEncoder().encode(text), contentType });
const files = [file("dlway.json", "{}", "application/json"), file("index.html", "<html></html>", "text/html"), file("README.md", "# My model\n\nHow it runs.", "text/markdown"), file("model/group1-shard1of1.bin", "weights", "application/octet-stream")];

describe("names and addresses", () => {
  it("makes a name Hugging Face accepts from a title, and never an empty one", () => {
    expect(spaceSlug("Customer churn!")).toBe("customer-churn");
    expect(spaceSlug("  Ünïcode  Näme ")).toBe("unicode-name");
    expect(spaceSlug("???")).toBe("dlway-model");
    expect(spaceSlug("a".repeat(200)).length).toBeLessThanOrEqual(60);
  });

  it("works out where a static Space is served: its own subdomain", () => {
    expect(spaceSiteUrl("Ana_ML", "churn-net")).toBe("https://ana-ml-churn-net.hf.space");
    expect(spaceSettingsUrl("ana-ml", "churn-net")).toBe("https://huggingface.co/spaces/ana-ml/churn-net/settings");
  });

  it("knows the common licences by their Hugging Face id and leaves out one it does not know rather than guess", () => {
    expect(hubLicense("MIT")).toBe("mit");
    expect(hubLicense(" Apache-2.0 ")).toBe("apache-2.0");
    expect(hubLicense("CC-BY-4.0")).toBe("cc-by-4.0");
    expect(hubLicense("All rights reserved")).toBeUndefined();
    expect(hubLicense("")).toBeUndefined();
  });

  it("begins a Space's README with the metadata that makes it a static Space, then the bundle's own text", () => {
    const readme = spaceReadme({ title: 'Churn "smoke"', tagline: "Will they stay?", license: "MIT", readme: "# My model\n" });
    expect(readme.startsWith("---\n")).toBe(true);
    expect(readme).toContain("sdk: static");
    expect(readme).toContain("license: mit");
    expect(readme).toContain("title: \"Churn 'smoke'\"");
    expect(readme).toContain('short_description: "Will they stay?"');
    expect(readme.endsWith("---\n# My model\n")).toBe(true);
    expect(spaceReadme({ title: "m", tagline: "", license: "", readme: "" })).not.toMatch(/license:|short_description:/);
  });

  it("makes a repository name GitHub accepts, and says where Pages serves it", () => {
    expect(repoSlug("Customer churn!")).toBe("customer-churn");
    expect(repoSlug("--.xy.--")).toBe("xy");
    expect(repoSlug("§§")).toBe("dlway-model");
    expect(pagesUrl("Ana-ML", "churn-net")).toBe("https://ana-ml.github.io/churn-net/");
  });
});

describe("what a Hugging Face token may do", () => {
  const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("reads a sign-in as able to publish, with when it stops", async () => {
    const expires = new Date(Date.now() + 3600_000).toISOString();
    const inspected = await inspectHfToken("hf_oauth", "signin", answer({ name: "ana-ml", fullname: "Ana", avatarUrl: "https://x/a.png", auth: { type: "oauth", expiresAt: expires } }));
    expect(inspected).toMatchObject({ kind: "signin", canPublish: true, account: { name: "ana-ml", fullName: "Ana" }, expiresAt: Date.parse(expires) });
  });

  it("says a read token cannot, and what it lacks", async () => {
    const inspected = await inspectHfToken("hf_x", "token", answer({ name: "ana-ml", auth: { type: "access_token", accessToken: { role: "read" } } }));
    expect(inspected).toMatchObject({ kind: "read", canPublish: false });
    expect(inspected.missing).toMatch(/write access/);
  });

  it("lets a write token publish, and reads a fine-grained token's permissions for this account", async () => {
    expect((await inspectHfToken("hf_x", "token", answer({ name: "ana-ml", auth: { accessToken: { role: "write" } } }))).canPublish).toBe(true);
    const fine = (permissions: string[], entity = "ana-ml") => answer({ name: "ana-ml", auth: { accessToken: { role: "fineGrained", fineGrained: { scoped: [{ entity: { type: "user", name: entity }, permissions }] } } } });
    expect((await inspectHfToken("hf_x", "token", fine(["repo.write"]))).canPublish).toBe(true);
    const lacking = await inspectHfToken("hf_x", "token", fine(["repo.content.read"]));
    expect(lacking.canPublish).toBe(false);
    expect(lacking.missing).toMatch(/repo\.write/);
    expect((await inspectHfToken("hf_x", "token", fine(["repo.write"], "someone-else"))).canPublish).toBe(false);
  });

  it("does not claim to know when Hugging Face's answer does not say", async () => {
    expect((await inspectHfToken("hf_x", "token", answer({ name: "ana-ml", auth: {} }))).canPublish).toBeNull();
  });

  it("says a token Hugging Face does not accept is not accepted, in the words for how it was made", async () => {
    await expect(inspectHfToken("hf_bad", "token", answer({}, 401))).rejects.toMatchObject({ code: "token-rejected", fix: expect.stringContaining("paste a new one") });
    await expect(inspectHfToken("hf_old", "signin", answer({}, 401))).rejects.toMatchObject({ code: "token-rejected", message: expect.stringContaining("sign-in"), fix: expect.stringContaining("Sign in again") });
  });
});

describe("publishing a static Space", () => {
  function fakeHub(existing: string[] = []) {
    const created: unknown[] = [];
    const committed: { operations: { operation: string; path: string; content?: Blob }[] }[] = [];
    const hub = {
      createRepo: vi.fn(async (args: unknown) => {
        created.push(args);
        return { repoUrl: "x", id: "ana-ml/churn" };
      }),
      commit: vi.fn(async (args: { operations: { operation: string; path: string; content?: Blob }[] }) => {
        committed.push(args);
        return { commit: { oid: "abc", url: "https://huggingface.co/spaces/ana-ml/churn/commit/abc" }, hookOutput: "" };
      }),
      listFiles: vi.fn(async function* () {
        for (const path of existing) yield { type: "file" as const, path, oid: "o", size: 1 };
      }),
      deleteRepo: vi.fn(async () => undefined),
    };
    return { hub: hub as unknown as Hub, created, committed, raw: hub };
  }
  const input = { files, accessToken: "hf_token", account: "ana-ml", name: "churn", title: "Churn", tagline: "Will they stay?", license: "MIT", via: "signin" as const, update: false };

  it("makes a public static Space in the person's account and uploads every file, with a README that makes it a static Space", async () => {
    const { hub, created, committed } = fakeHub();
    const progress: string[] = [];
    const out = await publishStaticSpace({ ...input, onProgress: (m) => progress.push(m) }, hub);
    expect(created).toEqual([{ repo: { type: "space", name: "ana-ml/churn" }, accessToken: "hf_token", sdk: "static", visibility: "public" }]);
    const operations = committed[0].operations;
    expect(operations.map((o) => o.path).sort()).toEqual(["README.md", "dlway.json", "index.html", "model/group1-shard1of1.bin"]);
    expect(operations.every((o) => o.operation === "addOrUpdate")).toBe(true);
    const readme = await operations.find((o) => o.path === "README.md")!.content!.text();
    expect(readme.startsWith("---\n")).toBe(true);
    expect(readme).toContain("sdk: static");
    expect(readme).toContain("# My model");
    expect(out).toEqual({ pageUrl: "https://huggingface.co/spaces/ana-ml/churn", siteUrl: "https://ana-ml-churn.hf.space", commitUrl: "https://huggingface.co/spaces/ana-ml/churn/commit/abc" });
    expect(progress).toEqual(["Creating the Space…", "Uploading 4 files…"]);
  });

  it("uses the basic upload, which needs no WebAssembly in the page", async () => {
    const { hub, raw } = fakeHub();
    await publishStaticSpace(input, hub);
    expect(raw.commit.mock.calls[0][0]).toMatchObject({ useXet: false, repo: { type: "space", name: "ana-ml/churn" } });
  });

  it("updates a Space that exists without making it again, and removes the files an earlier release had and this one does not", async () => {
    const { hub, raw, committed } = fakeHub(["index.html", "model/old-shard.bin", "model/group1-shard1of1.bin", ".gitattributes"]);
    await publishStaticSpace({ ...input, update: true }, hub);
    expect(raw.createRepo).not.toHaveBeenCalled();
    const deletes = committed[0].operations.filter((o) => o.operation === "delete").map((o) => o.path);
    expect(deletes).toEqual(["model/old-shard.bin"]);
  });

  it("turns a refusal into words: a name that is taken, a connection that may not, a sign-in that has expired", async () => {
    const refuse = (statusCode: number) => ({ ...fakeHub().hub, createRepo: vi.fn(async () => Promise.reject(Object.assign(new Error("nope"), { statusCode }))) }) as unknown as Hub;
    await expect(publishStaticSpace(input, refuse(409))).rejects.toMatchObject({ name: "HfPublishError", code: "exists", fix: expect.stringContaining("another name") });
    const notAllowed = await publishStaticSpace(input, refuse(403)).catch((e: HfPublishError) => e);
    expect(notAllowed).toMatchObject({ code: "not-allowed" });
    expect((notAllowed as HfPublishError).fix).toContain("A sign-in can only change what it created");
    // A pasted token is told what it needs instead, since a sign-in is not what it was.
    const forToken = await publishStaticSpace({ ...input, via: "token" }, refuse(403)).catch((e: HfPublishError) => e);
    expect((forToken as HfPublishError).fix).toContain("write access to repositories in your account");
    await expect(publishStaticSpace(input, refuse(401))).rejects.toMatchObject({ code: "token-rejected", fix: "It may have expired. Sign in again." });
    expect(explainHubError(new Error("boom"), "do it", "token")).toMatchObject({ code: "failed", message: "Hugging Face said: boom" });
  });

  it("never asks for a wider permission: a sign-in's refusal to delete links to the Space's own settings page", async () => {
    const hub = { deleteRepo: vi.fn(async () => Promise.reject(Object.assign(new Error("forbidden"), { statusCode: 403 }))) } as unknown as Hub;
    const error = await deleteStaticSpace({ account: "ana-ml", name: "churn", accessToken: "t", via: "signin" }, hub).catch((e: HfPublishError) => e);
    expect(error).toMatchObject({ code: "cannot-delete", link: "https://huggingface.co/spaces/ana-ml/churn/settings" });
    expect((error as HfPublishError).fix).toContain("does not ask for a wider permission");
  });

  it("deletes a Space, and takes one that is already gone as done", async () => {
    const ok = { deleteRepo: vi.fn(async () => undefined) } as unknown as Hub;
    await deleteStaticSpace({ account: "ana-ml", name: "churn", accessToken: "t", via: "token" }, ok);
    expect((ok.deleteRepo as ReturnType<typeof vi.fn>).mock.calls[0][0]).toEqual({ repo: { type: "space", name: "ana-ml/churn" }, accessToken: "t" });
    const gone = { deleteRepo: vi.fn(async () => Promise.reject(Object.assign(new Error("x"), { statusCode: 404 }))) } as unknown as Hub;
    await expect(deleteStaticSpace({ account: "ana-ml", name: "churn", accessToken: "t", via: "token" }, gone)).resolves.toBeUndefined();
  });
});

describe("publishing a Python app to a Space", () => {
  const pythonFiles = [file("app.py", "print('hi')", "text/x-python"), file("requirements.txt", "gradio==6.30.0", "text/plain"), file("README.md", "# My app\n\nRun it.", "text/markdown"), file("model/group1-shard1of1.bin", "weights", "application/octet-stream")];
  const input = { files: pythonFiles, accessToken: "hf_token", account: "ana-ml", name: "churn-gradio", title: "Churn", tagline: "Will they stay?", license: "MIT", via: "signin" as const, update: false };
  const hub = (createRepo: ReturnType<typeof vi.fn> = vi.fn(async () => undefined)) => ({ createRepo, commit: vi.fn(async () => ({ commit: { oid: "a", url: "u" }, hookOutput: "" })), listFiles: vi.fn(async function* () {}), deleteRepo: vi.fn() }) as unknown as Hub & { createRepo: ReturnType<typeof vi.fn>; commit: ReturnType<typeof vi.fn> };

  it("begins a Gradio Space's README with the Gradio metadata, and a Docker Space's with the port", () => {
    const gradio = spaceReadme({ title: "Churn", tagline: "", license: "MIT", readme: "# R", kind: { sdk: "gradio", version: "6.30.0", appFile: "app.py", pythonVersion: "3.12" } });
    expect(gradio).toContain("sdk: gradio");
    expect(gradio).toContain("sdk_version: 6.30.0");
    expect(gradio).toContain("app_file: app.py");
    expect(gradio).not.toContain("sdk: static");
    expect(gradio).toContain("  - tensorflow\n");
    const docker = spaceReadme({ title: "Churn", tagline: "", license: "MIT", readme: "# R", kind: { sdk: "docker", port: 8000 } });
    expect(docker).toContain("sdk: docker");
    expect(docker).toContain("app_port: 8000");
    // A static Space is what it was.
    expect(spaceReadme({ title: "Churn", tagline: "", license: "MIT", readme: "# R" })).toContain("sdk: static");
  });

  it("makes the Space with the SDK of the app, and puts the app's files in it under a README that says how it runs", async () => {
    const gradio = hub();
    await publishPythonSpace({ ...input, kind: { sdk: "gradio", version: "6.30.0", appFile: "app.py", pythonVersion: "3.12" } }, gradio);
    expect(gradio.createRepo).toHaveBeenCalledWith(expect.objectContaining({ repo: { type: "space", name: "ana-ml/churn-gradio" }, sdk: "gradio" }));
    const sent = (gradio.commit.mock.calls[0][0] as { operations: { path: string; content: Blob }[] }).operations;
    expect(sent.map((o) => o.path).sort()).toEqual(["README.md", "app.py", "model/group1-shard1of1.bin", "requirements.txt"]);
    expect(await sent.find((o) => o.path === "README.md")!.content.text()).toContain("app_file: app.py");
    const docker = hub();
    await publishPythonSpace({ ...input, kind: { sdk: "docker", port: 7860 } }, docker);
    expect(docker.createRepo).toHaveBeenCalledWith(expect.objectContaining({ sdk: "docker" }));
  });

  it("says a paid plan is the likely reason when Hugging Face refuses to create a Gradio or Docker Space, and names the free one", async () => {
    for (const statusCode of [402, 403]) {
      const refusing = hub(vi.fn(async () => Promise.reject(Object.assign(new Error("nope"), { statusCode }))));
      const error = await publishPythonSpace({ ...input, kind: { sdk: "gradio", version: "6.30.0", appFile: "app.py", pythonVersion: "3.12" } }, refusing).catch((e: HfPublishError) => e);
      expect(error).toMatchObject({ code: "not-allowed", message: expect.stringContaining("create a Gradio Space") });
      expect((error as HfPublishError).fix).toContain("paid Hugging Face plan");
      expect((error as HfPublishError).fix).toContain("A static Space is free");
    }
    // Updating one that exists is not "create": a refusal there is the ordinary one.
    const updating = hub();
    updating.commit.mockRejectedValueOnce(Object.assign(new Error("nope"), { statusCode: 403 }));
    const error = await publishPythonSpace({ ...input, update: true, kind: { sdk: "docker", port: 8000 } }, updating).catch((e: HfPublishError) => e);
    expect((error as HfPublishError).fix).not.toContain("paid");
    // And a static Space's refusal never mentions a plan.
    const staticRefused = hub(vi.fn(async () => Promise.reject(Object.assign(new Error("nope"), { statusCode: 403 }))));
    const staticError = await publishStaticSpace({ ...input, files }, staticRefused).catch((e: HfPublishError) => e);
    expect((staticError as HfPublishError).fix).not.toContain("paid");
  });
});

describe("publishing a model repository", () => {
  const modelFiles = [file("dlway.json", "{}", "application/json"), file("model/model.json", "{}", "application/json"), file("model/group1-shard1of1.bin", "weights"), file("MODEL_CARD.md", "# Churn card\n\nIntended use.", "text/markdown"), file("README.md", "How to load the files.", "text/markdown")];
  const input = { files: modelFiles, accessToken: "hf_token", account: "ana-ml", name: "churn", license: "Apache-2.0", via: "signin" as const, update: false };
  function fakeHub(existing: string[] = []) {
    const created: unknown[] = [];
    const committed: { operations: { operation: string; path: string; content?: Blob }[] }[] = [];
    const raw = {
      createRepo: vi.fn(async (args: unknown) => void created.push(args)),
      commit: vi.fn(async (args: { operations: { operation: string; path: string; content?: Blob }[] }) => {
        committed.push(args);
        return { commit: { oid: "abc", url: "https://huggingface.co/ana-ml/churn/commit/abc" }, hookOutput: "" };
      }),
      listFiles: vi.fn(async function* () {
        for (const path of existing) yield { type: "file" as const, path, oid: "o", size: 1 };
      }),
      deleteRepo: vi.fn(async () => undefined),
    };
    return { hub: raw as unknown as Hub, created, committed, raw };
  }

  it("addresses a model repository at the root of the account, not under spaces/", () => {
    expect(modelRepoUrl("ana-ml", "churn")).toBe("https://huggingface.co/ana-ml/churn");
  });

  it("makes the model card the repository's README, with the licence and tags Hugging Face reads, and keeps the note on loading the files as USAGE.md", async () => {
    const { hub, created, committed } = fakeHub();
    const out = await publishModelRepo(input, hub);
    expect(created).toEqual([{ repo: { type: "model", name: "ana-ml/churn" }, accessToken: "hf_token", visibility: "public" }]);
    const operations = committed[0].operations;
    expect(operations.map((o) => o.path).sort()).toEqual(["README.md", "USAGE.md", "dlway.json", "model/group1-shard1of1.bin", "model/model.json"]);
    const readme = await operations.find((o) => o.path === "README.md")!.content!.text();
    expect(readme.startsWith("---\n")).toBe(true);
    expect(readme).toContain("license: apache-2.0");
    expect(readme).toContain("# Churn card");
    expect(readme).not.toContain("sdk: static");
    expect(await operations.find((o) => o.path === "USAGE.md")!.content!.text()).toBe("How to load the files.");
    expect(out).toEqual({ pageUrl: "https://huggingface.co/ana-ml/churn", commitUrl: "https://huggingface.co/ana-ml/churn/commit/abc" });
  });

  it("leaves the licence out of the metadata when it is not one Hugging Face knows, rather than guess", () => {
    expect(modelRepoReadme({ license: "All rights reserved", card: "# Card" })).not.toContain("license:");
    expect(modelRepoReadme({ license: "MIT", card: "# Card" })).toContain("license: mit");
  });

  it("updates a repository that exists without making it again, and removes the files this release no longer has", async () => {
    const { hub, raw, committed } = fakeHub(["model/model.json", "model/old-shard.bin", ".gitattributes"]);
    await publishModelRepo({ ...input, update: true }, hub);
    expect(raw.createRepo).not.toHaveBeenCalled();
    expect(committed[0].operations.filter((o) => o.operation === "delete").map((o) => o.path)).toEqual(["model/old-shard.bin"]);
  });

  it("says model repository, not Space, when Hugging Face refuses", async () => {
    const hub = { createRepo: vi.fn(async () => Promise.reject(Object.assign(new Error("nope"), { statusCode: 409 }))) } as unknown as Hub;
    await expect(publishModelRepo(input, hub)).rejects.toMatchObject({ code: "exists", message: "A model repository with that name already exists in your account." });
  });

  it("deletes a model repository, and a refusal links to that repository's own settings page", async () => {
    const hub = { deleteRepo: vi.fn(async () => Promise.reject(Object.assign(new Error("forbidden"), { statusCode: 403 }))) } as unknown as Hub;
    const error = await deleteModelRepo({ account: "ana-ml", name: "churn", accessToken: "t", via: "signin" }, hub).catch((e: HfPublishError) => e);
    expect(error).toMatchObject({ code: "cannot-delete", link: "https://huggingface.co/ana-ml/churn/settings", message: expect.stringContaining("model repository") });
    expect((hub.deleteRepo as ReturnType<typeof vi.fn>).mock.calls[0][0]).toEqual({ repo: { type: "model", name: "ana-ml/churn" }, accessToken: "t" });
  });
});

describe("publishing to GitHub Pages", () => {
  /** A GitHub that answers what each request needs, and keeps what was sent. */
  function fakeGitHub(options: { existing?: boolean; pagesOn?: boolean; tokenScopes?: string } = {}) {
    const log: { method: string; path: string; body?: Record<string, unknown> }[] = [];
    let blobs = 0;
    const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = String(url).replace("https://api.github.com", "");
      const method = init?.method ?? "GET";
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      log.push({ method, path, body });
      const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers });
      if (method === "GET" && path === "/user") return json({ login: "Ana-ML" }, 200, options.tokenScopes ? { "x-oauth-scopes": options.tokenScopes } : {});
      if (method === "POST" && path === "/user/repos") return json({ default_branch: "main" }, 201);
      if (method === "GET" && path === "/repos/ana-ml/churn") return json({ default_branch: "main" });
      if (method === "POST" && path.endsWith("/git/blobs")) return json({ sha: `blob${++blobs}` }, 201);
      if (method === "GET" && path.endsWith("/git/ref/heads/main")) return json({ object: { sha: "head1" } });
      if (method === "POST" && path.endsWith("/git/trees")) return json({ sha: "tree1" }, 201);
      if (method === "POST" && path.endsWith("/git/commits")) return json({ sha: "commit2", html_url: "https://github.com/ana-ml/churn/commit/commit2" }, 201);
      if (method === "PATCH" && path.endsWith("/git/refs/heads/main")) return json({});
      if (method === "POST" && path.endsWith("/pages")) return options.pagesOn ? json({ message: "Pages is already enabled" }, 409) : json({ html_url: "https://ana-ml.github.io/churn/" }, 201);
      if (method === "GET" && path.endsWith("/pages")) return options.pagesOn ? json({ html_url: "https://ana-ml.github.io/churn/" }) : json({ message: "Not Found" }, 404);
      if (method === "DELETE" && path.endsWith("/pages")) return options.pagesOn ? new Response(null, { status: 204 }) : json({ message: "Not Found" }, 404);
      return json({ message: "unexpected" }, 500);
    }) as unknown as typeof fetch;
    return { fetchFn, log };
  }
  const base = { token: "ghp_x", owner: "ana-ml", repo: "churn", files, message: "Add the model", description: "Will they stay?", update: false };

  it("makes the repository, commits exactly these files as one commit, and switches Pages on", async () => {
    const { fetchFn, log } = fakeGitHub();
    const out = await publishGitHubPages({ ...base, fetchFn });
    expect(out).toEqual({ repoUrl: "https://github.com/ana-ml/churn", siteUrl: "https://ana-ml.github.io/churn/", commitUrl: "https://github.com/ana-ml/churn/commit/commit2" });
    expect(log[0]).toMatchObject({ method: "POST", path: "/user/repos", body: { name: "churn", private: false, auto_init: true } });
    // A blob for each file, plus the .nojekyll that keeps Pages from passing them through Jekyll.
    const blobBodies = log.filter((r) => r.path.endsWith("/git/blobs")).map((r) => r.body);
    expect(blobBodies).toHaveLength(files.length + 1);
    expect(blobBodies.every((b) => b?.encoding === "base64")).toBe(true);
    const tree = log.find((r) => r.path.endsWith("/git/trees"))!.body!.tree as { path: string; mode: string; type: string; sha: string }[];
    expect(tree.map((t) => t.path).sort()).toEqual([".nojekyll", "README.md", "dlway.json", "index.html", "model/group1-shard1of1.bin"]);
    // No base tree: the new tree is these files and nothing else, so a file the last release had is gone.
    expect(log.find((r) => r.path.endsWith("/git/trees"))!.body).not.toHaveProperty("base_tree");
    expect(log.find((r) => r.path.endsWith("/git/commits"))!.body).toMatchObject({ message: "Add the model", tree: "tree1", parents: ["head1"] });
    expect(log.find((r) => r.method === "PATCH")!.body).toEqual({ sha: "commit2" });
    expect(log.find((r) => r.path.endsWith("/pages") && r.method === "POST")!.body).toEqual({ source: { branch: "main", path: "/" } });
  });

  it("pushes a repository with no Pages and no .nojekyll when it is not a site (a Python app), and points at the repository", async () => {
    const { fetchFn, log } = fakeGitHub();
    const out = await publishGitHubPages({ ...base, pages: false, fetchFn });
    expect(out).toEqual({ repoUrl: "https://github.com/ana-ml/churn", siteUrl: "https://github.com/ana-ml/churn", commitUrl: "https://github.com/ana-ml/churn/commit/commit2" });
    expect(log.some((r) => r.path.endsWith("/pages"))).toBe(false);
    const tree = log.find((r) => r.path.endsWith("/git/trees"))!.body!.tree as { path: string }[];
    expect(tree.map((t) => t.path).sort()).toEqual(["README.md", "dlway.json", "index.html", "model/group1-shard1of1.bin"]);
  });

  it("carries the weights through as bytes, whole", async () => {
    const { fetchFn, log } = fakeGitHub();
    await publishGitHubPages({ ...base, fetchFn });
    const shard = log.filter((r) => r.path.endsWith("/git/blobs")).map((r) => r.body!.content as string).find((c) => atob(c) === "weights");
    expect(shard).toBeDefined();
  });

  it("updates a repository that exists without making it again, and finds Pages already on", async () => {
    const { fetchFn, log } = fakeGitHub({ pagesOn: true });
    const out = await publishGitHubPages({ ...base, update: true, fetchFn });
    expect(log.some((r) => r.path === "/user/repos")).toBe(false);
    expect(out.siteUrl).toBe("https://ana-ml.github.io/churn/");
  });

  it("says whose token it is and which scopes a classic one has", async () => {
    expect(await inspectGitHubToken("ghp_x", fakeGitHub({ tokenScopes: "repo, workflow" }).fetchFn)).toEqual({ login: "Ana-ML", scopes: ["repo", "workflow"] });
    expect(await inspectGitHubToken("github_pat_x", fakeGitHub().fetchFn)).toEqual({ login: "Ana-ML", scopes: null });
  });

  it("turns each refusal into words, naming the three permissions a fine-grained token needs", async () => {
    const answers = (status: number, message = "x") => vi.fn(async () => new Response(JSON.stringify({ message }), { status })) as unknown as typeof fetch;
    await expect(publishGitHubPages({ ...base, fetchFn: answers(401) })).rejects.toMatchObject({ code: "token-rejected" });
    const forbidden = await publishGitHubPages({ ...base, fetchFn: answers(403, "Resource not accessible by personal access token") }).catch((e: GitHubPublishError) => e);
    expect(forbidden).toMatchObject({ code: "not-allowed" });
    expect((forbidden as GitHubPublishError).fix).toContain("Contents (write), Pages (write) and Administration (write)");
    await expect(publishGitHubPages({ ...base, fetchFn: answers(422, "name already exists on this account") })).rejects.toMatchObject({ code: "exists" });
    await expect(publishGitHubPages({ ...base, fetchFn: vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))) as unknown as typeof fetch })).rejects.toMatchObject({ code: "failed", message: expect.stringContaining("Could not reach GitHub") });
  });

  it("switches Pages off, and takes Pages that is already off as done", async () => {
    const on = fakeGitHub({ pagesOn: true });
    await unpublishGitHubPages({ token: "t", owner: "ana-ml", repo: "churn", fetchFn: on.fetchFn });
    expect(on.log.at(-1)).toMatchObject({ method: "DELETE", path: "/repos/ana-ml/churn/pages" });
    await expect(unpublishGitHubPages({ token: "t", owner: "ana-ml", repo: "churn", fetchFn: fakeGitHub({ pagesOn: false }).fetchFn })).resolves.toBeUndefined();
  });
});
