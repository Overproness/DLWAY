// A stand-in for the app's Pyodide worker that speaks the same messages but runs a real local Python process, so Python code written for the worker
// (the Optuna sampler) can be tested against the real library. Python globals persist between messages, as in the worker. The worker file itself is
// checked in the browser, not here.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { PythonWorkerLike } from "../../lib/ml/tune/pythonSession";

const HOST = `
import sys, json, traceback
g = {}
def out(m):
    sys.__stdout__.write(json.dumps(m) + "\\n")
    sys.__stdout__.flush()
for line in sys.stdin:
    m = json.loads(line)
    i = m.get("id")
    try:
        if m["type"] == "install":
            out({"type": "install-done", "id": i, "installed": m["packages"]})
            continue
        if "dataIn" in m:
            g[m.get("dataInName", "df")] = m["dataIn"]
        exec(m["code"], g)
        if m.get("captureVar"):
            out({"type": "data-result", "id": i, "data": g[m["captureVar"]]})
    except Exception:
        out({"type": "error", "id": i, "text": traceback.format_exc()})
    out({"type": "done", "id": i})
`;

/** Whether a local Python with the given packages is available (looked for through PYTHONPATH). */
export function pythonWorkerFactory(python = process.env.DLWAY_PYTHON ?? "python"): () => PythonWorkerLike {
  return () => {
    const child: ChildProcessWithoutNullStreams = spawn(python, ["-u", "-c", HOST], { stdio: ["pipe", "pipe", "pipe"] });
    let buffer = "";
    const worker: PythonWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(message) {
        child.stdin.write(`${JSON.stringify(message)}\n`);
      },
      terminate() {
        child.kill();
      },
    };
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      let at: number;
      while ((at = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        if (line.trim()) worker.onmessage?.({ data: JSON.parse(line) });
      }
    });
    child.stderr.on("data", (chunk: Buffer) => worker.onmessage?.({ data: { type: "error", text: chunk.toString() } }));
    child.on("error", (err) => worker.onerror?.({ message: err.message }));
    queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
    return worker;
  };
}
