// A large adapter through a real Jupyter server: the pieces come back whole and in order. A Jupyter server drops output past about 1 MB a second
// (iopub_data_rate_limit), and a piece that loses its marker cannot be read, so the size of a piece and the pause between pieces matter here and
// nowhere a stand-in can show it. Needs a server: KERNEL_URL="http://localhost:8899/?token=…" (see scripts/kernel-lora-smoke.mjs). Skipped without it.

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

const URL_ENV = process.env.KERNEL_URL;

describe.skipIf(!URL_ENV)("a large adapter through a real Jupyter server", { timeout: 600_000 }, () => {
  it("brings back 40 MB whole, through the app's own store and the same calls a run makes", async () => {
    const { useRemoteRuntimeStore } = await import("../../lib/runtime/remoteRuntimeStore");
    const { RemoteKernelSession } = await import("../../lib/ml/tune/remoteKernelSession");
    const { KernelApi, newRunId } = await import("../../lib/fineTune/kernel/api");
    const { KernelJob } = await import("../../lib/fineTune/kernel/job");

    await useRemoteRuntimeStore.getState().connect(URL_ENV!, { transport: "direct", syncProject: false });
    const session = new RemoteKernelSession();
    await session.start();
    const api = new KernelApi(session);
    const runId = newRunId();
    const job = new KernelJob({ api, runId });

    // A folder with an adapter in it, as a finished run leaves one: 40 MB of bytes that are not all alike, and the hash of them.
    const made = await session.run(
      `import os, hashlib, random
os.makedirs(${JSON.stringify(job.folder + "/output")}, exist_ok=True)
random.seed(7)
blob = random.randbytes(40 * 1024 * 1024)
open(${JSON.stringify(job.folder + "/output/adapter_model.safetensors")}, "wb").write(blob)
open(${JSON.stringify(job.folder + "/output/adapter_config.json")}, "w").write("{}")
_out = hashlib.sha256(blob).hexdigest()`,
      { captureVar: "_out" },
    );

    const started = Date.now();
    const seen: number[] = [];
    const files = await job.fetchAdapter({ pauseMs: Number(process.env.PAUSE ?? 500), onProgress: (done) => seen.push(done) });
    const seconds = (Date.now() - started) / 1000;
    const model = files.find((file) => file.name === "adapter_model.safetensors")!;
    expect(model.bytes.length).toBe(40 * 1024 * 1024);
    expect(createHash("sha256").update(model.bytes).digest("hex")).toBe(made);
    console.log(`40 MB came back in ${seconds.toFixed(0)} s, in ${seen.length} pieces (${(40 / seconds).toFixed(2)} MB/s).`);
    await job.cleanup();
    useRemoteRuntimeStore.getState().disconnect();
  });
});
