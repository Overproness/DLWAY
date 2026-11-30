import { z } from "zod";
import type { ToolContext } from "../types";
import { errorResult, okResult, type ToolModule } from "./tool-module";

const DEFAULT_TIMEOUT_S = 30;
const MAX_TIMEOUT_S = 120;
const STARTUP_TIMEOUT_S = 90;
const MAX_OUTPUT_BYTES = 20 * 1024;

const runPythonSchema = z.object({
  code: z.string().min(1),
  timeout_seconds: z.number().int().min(1).max(MAX_TIMEOUT_S).optional(),
});

export const runPythonTool: ToolModule = {
  definition: {
    name: "run_python",
    description:
      "Execute Python code in the active DLWAY Python runtime (an attached Jupyter kernel, or the in-browser Pyodide fallback). Returns stdout/stderr and any matplotlib images produced.",
    input_schema: {
      type: "object",
      properties: {
        code: { type: "string" },
        timeout_seconds: { type: "number", description: `Default ${DEFAULT_TIMEOUT_S}, max ${MAX_TIMEOUT_S}.` },
      },
      required: ["code"],
    },
  },
  async execute(rawInput, ctx: ToolContext) {
    const parsed = runPythonSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);
    if (!ctx.pyodide) return errorResult("The Python runtime is not ready yet. Try again in a moment.");
    // The runtime may still be starting when a turn begins; the first run waits for it rather than being refused.
    if (ctx.pyodide.whenReady) {
      const ready = await Promise.race([ctx.pyodide.whenReady(), new Promise<false>((resolve) => setTimeout(() => resolve(false), STARTUP_TIMEOUT_S * 1000))]);
      if (!ready) return errorResult("The Python runtime did not start. Try again, or check the runtime indicator at the top of the Studio.");
    }

    const decision = await ctx.requestPermission({
      tool: "run_python",
      summary: `Run Python (${parsed.data.code.split("\n").length} lines)`,
      detail: { code: parsed.data.code },
    });
    if (!decision.allow) {
      return errorResult(`The user declined this action.${decision.reason ? ` Reason: ${decision.reason}` : ""}`);
    }

    const pyodide = ctx.pyodide;
    const timeoutMs = (parsed.data.timeout_seconds ?? DEFAULT_TIMEOUT_S) * 1000;

    return new Promise((resolve) => {
      let stdout = "";
      let stderr = "";
      const images: string[] = [];
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const onAbort = () => finish(errorResult("Execution cancelled."));
      ctx.abortSignal.addEventListener("abort", onAbort, { once: true });

      function cleanup() {
        if (timer) clearTimeout(timer);
        ctx.abortSignal.removeEventListener("abort", onAbort);
      }

      function finish(result: Awaited<ReturnType<ToolModule["execute"]>>) {
        if (settled) return;
        settled = true;
        cleanup();
        pyodide!.stop();
        resolve(result);
      }

      timer = setTimeout(() => {
        finish(errorResult(`Execution timed out after ${timeoutMs / 1000}s`));
      }, timeoutMs);

      pyodide.runCode(parsed.data.code, {
        onOutput: (text) => {
          stdout += text;
          if (stdout.length > MAX_OUTPUT_BYTES) stdout = `${stdout.slice(0, MAX_OUTPUT_BYTES)}\n[stdout truncated]`;
        },
        onError: (text) => {
          stderr += text;
          if (stderr.length > MAX_OUTPUT_BYTES) stderr = `${stderr.slice(0, MAX_OUTPUT_BYTES)}\n[stderr truncated]`;
        },
        onImage: (base64) => {
          images.push(base64);
        },
        onDone: () => {
          if (settled) return;
          settled = true;
          cleanup();
          const text = [stdout, stderr && `[stderr]\n${stderr}`].filter(Boolean).join("\n") || "(no output)";
          if (images.length === 0) {
            resolve(okResult(text));
            return;
          }
          resolve({
            content: [
              { type: "text", text },
              ...images.map((data) => ({
                type: "image",
                source: { type: "base64", media_type: "image/png", data },
              })),
            ],
          });
        },
      });
    });
  },
};
