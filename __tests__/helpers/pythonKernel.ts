// A stand-in for a connected Jupyter kernel: one long-lived local Python process that runs the code it is sent in a persistent namespace and streams what
// the code prints, like the remote runtime store does. A second call while one runs is refused with the store's "busy" message, so a session that does not
// serialize its calls fails here as it would on a real kernel.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { RemoteKernelDeps } from "../../lib/ml/tune/remoteKernelSession";

const HOST = `
import sys, json, traceback
g = {}
real = sys.__stdout__
def send(m):
    real.write(json.dumps(m) + "\\n")
    real.flush()
class Out:
    def __init__(self, i):
        self.i = i
    def write(self, s):
        if s:
            send({"type": "output", "id": self.i, "text": s})
        return len(s)
    def flush(self):
        pass
for line in sys.stdin:
    m = json.loads(line)
    i = m["id"]
    sys.stdout = Out(i)
    try:
        exec(m["code"], g)
    except BaseException:
        send({"type": "error", "id": i, "text": traceback.format_exc()})
    sys.stdout = real
    send({"type": "done", "id": i})
`;

export interface LocalKernel extends RemoteKernelDeps {
  /** The codes that were run, in order. */
  readonly runs: string[];
  close(): void;
}

export function localKernel(python = process.env.DLWAY_PYTHON ?? "python"): LocalKernel {
  const child: ChildProcessWithoutNullStreams = spawn(python, ["-u", "-c", HOST], { stdio: ["pipe", "pipe", "pipe"] });
  const handlers = new Map<string, { onOutput(text: string): void; onError(text: string): void; onDone(): void }>();
  let busy: string | null = null;
  let next = 1;
  let buffer = "";
  child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString();
    let at: number;
    while ((at = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      if (!line.trim()) continue;
      const message = JSON.parse(line) as { type: string; id: string; text?: string };
      const h = handlers.get(String(message.id));
      if (!h) continue;
      if (message.type === "output") h.onOutput(message.text ?? "");
      else if (message.type === "error") h.onError(message.text ?? "");
      else if (message.type === "done") {
        handlers.delete(String(message.id));
        busy = null;
        h.onDone();
      }
    }
  });
  const runs: string[] = [];
  return {
    runs,
    execute(code, h) {
      const id = String(next++);
      if (busy) {
        queueMicrotask(() => {
          h.onError("The remote Python kernel is busy with another run. Wait for it to finish or stop it first.");
          h.onDone();
        });
        return id;
      }
      busy = id;
      handlers.set(id, h);
      runs.push(code);
      child.stdin.write(`${JSON.stringify({ id, code })}\n`);
      return id;
    },
    async interrupt() {},
    close() {
      child.kill();
    },
  };
}
