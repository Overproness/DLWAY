"use client";
// "A model on this computer": where the person points the Studio at a server they run themselves (Ollama, the llama.cpp server, LM Studio). Nothing here calls any address
// until Connect is pressed, and only an address on this computer is accepted (lib/ai/offline.ts loopbackOrigin). The page calls the server itself, from the browser:
// DLWAY's servers never see the request or the answer (lib/ai/local/client.ts).

import { useRef, useState, useSyncExternalStore } from "react";
import { useLocalModelName, useLocalModelOrigin } from "../ai/useLocalModel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LOCAL_SERVERS, loopbackOrigin, setLocalModelName, setLocalModelOrigin } from "@/lib/ai/offline";
import { LocalModelError, chatStructured, listLocalModels, type StructuredSupport } from "@/lib/ai/local/client";
import { TIER_TEXT, measureLocalModel, readMeasure, saveMeasure, type CanvasMeasure } from "@/lib/ai/canvas/measure";

const TIER: Record<StructuredSupport, { label: string; note: string }> = {
  schema: { label: "Holds to a JSON schema", note: "The server makes the model answer in the exact shape asked for. Best for edits." },
  json: { label: "Answers in JSON", note: "The server makes the model answer with a JSON object; its fields are checked afterwards." },
  none: { label: "Plain text, checked afterwards", note: "The server cannot constrain the answer, so every answer is checked and one retry is allowed. Expect more refusals." },
};

type Status = { kind: "idle" } | { kind: "busy"; what: string } | { kind: "error"; message: string } | { kind: "ok"; message: string };

export function LocalModelPanel() {
  // What was saved comes through useSyncExternalStore, so a page that was rendered on the server agrees with itself when it hydrates.
  const origin = useLocalModelOrigin();
  const model = useLocalModelName();
  const [typed, setTyped] = useState<string | null>(null);
  const draft = typed ?? origin ?? "";
  const [found, setFound] = useState<string[]>([]);
  const models = found.length > 0 ? found : model ? [model] : [];
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [tier, setTier] = useState<StructuredSupport | null>(null);
  // How the chosen model did on the canvas tasks: measured here, kept in this browser per server and model.
  const [measured, setMeasured] = useState<{ key: string; measure: CanvasMeasure | null } | null>(null);
  const [measuring, setMeasuring] = useState<string | null>(null);
  const measureAbort = useRef<AbortController | null>(null);
  const measureKey = origin && model ? `${origin}|${model}` : "";
  // Read through useSyncExternalStore so the page rendered on the server (with nothing kept) agrees with itself when it hydrates.
  const storedText = useSyncExternalStore(
    () => () => {},
    () => (measureKey ? JSON.stringify(readMeasure(origin!, model!)) : "null"),
    () => "null",
  );
  const measure = measured?.key === measureKey ? measured.measure : (JSON.parse(storedText) as CanvasMeasure | null);
  const studio = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "https://your-studio-address",
  );

  const connect = async () => {
    const checked = loopbackOrigin(draft);
    if (!checked) {
      setStatus({ kind: "error", message: "That address is not on this computer. Use localhost or 127.0.0.1, for example http://127.0.0.1:11434." });
      return;
    }
    setStatus({ kind: "busy", what: `Connecting to ${new URL(checked).host}…` });
    setTier(null);
    try {
      const offered = await listLocalModels({ origin: checked, timeoutMs: 15_000 });
      setLocalModelOrigin(checked);
      setTyped(null);
      setFound(offered);
      setLocalModelName(model && offered.includes(model) ? model : (offered[0] ?? null));
      setStatus(offered.length === 0 ? { kind: "error", message: "Connected, but the server offers no models. Pull or load one first (Ollama: ollama pull <model>)." } : { kind: "ok", message: `Connected. ${offered.length} model${offered.length === 1 ? "" : "s"} available.` });
    } catch (error) {
      setStatus({ kind: "error", message: error instanceof LocalModelError ? error.message : "Could not connect." });
    }
  };

  const test = async () => {
    if (!origin || !model) return;
    setStatus({ kind: "busy", what: `Asking ${model} for a one-word JSON answer…` });
    const started = performance.now();
    try {
      const answer = await chatStructured(
        { origin, timeoutMs: 120_000 },
        { model, system: "Reply with a JSON object.", user: 'Reply with {"ok": true}.', schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] }, schemaName: "probe", maxTokens: 20 },
      );
      setTier(answer.support);
      setStatus({ kind: "ok", message: `${model} answered in ${((performance.now() - started) / 1000).toFixed(1)} s.` });
    } catch (error) {
      setStatus({ kind: "error", message: error instanceof LocalModelError ? error.message : "The test failed." });
    }
  };

  const runMeasure = async () => {
    if (!origin || !model) return;
    const controller = new AbortController();
    measureAbort.current = controller;
    setMeasuring("Asking the first request…");
    try {
      const result = await measureLocalModel({ origin, model, signal: controller.signal, onProgress: (done, total) => setMeasuring(`${done} of ${total} requests asked…`) });
      saveMeasure(result);
      setMeasured({ key: `${origin}|${model}`, measure: result });
    } catch (error) {
      if (!controller.signal.aborted) setStatus({ kind: "error", message: error instanceof Error ? error.message : "The measuring failed." });
    } finally {
      measureAbort.current = null;
      setMeasuring(null);
    }
  };

  const disconnect = () => {
    setLocalModelOrigin(null);
    setLocalModelName(null);
    setTyped(null);
    setFound([]);
    setTier(null);
    setStatus({ kind: "idle" });
  };

  return (
    <div id="local-model" className="mt-5 scroll-mt-4 rounded-md border border-border p-4">
      <h4 className="text-xs font-semibold">A model on this computer</h4>
      <p className="mt-1 text-xs text-muted-foreground">
        Run a model with Ollama, the llama.cpp server or LM Studio, and the canvas bar uses it for edits the typed commands do not cover. The Studio calls it from your browser, and sends it the model on your canvas and your request, and nothing else.
        Research can also have it read chosen scanned pages, if the model takes images: then it is sent a picture of each page you choose and its local OCR reading. Nothing is called until you press Connect. Every edit it proposes is checked against the canvas and shown before anything changes.
      </p>
      <p className="mt-1.5 text-xs text-muted-foreground">
        With <strong>Offline AI</strong> on, the Copilot (chat and agent) and the Studio Agent use this model too, called from your browser. With it off they use the <strong>Copilot Provider</strong> set above; choose <em>Custom OpenAI-compatible</em> there with the server&apos;s address and <code>/v1</code> (Ollama: <code>http://127.0.0.1:11434/v1</code>, any key) to run them on it, which works when the Studio itself runs on this computer. Agent work needs a model that can call tools, with a context of 16k or more (Ollama: <code>OLLAMA_CONTEXT_LENGTH=16384</code>). Models of 7B to 9B drive the Copilot; the Studio Agent plans more slowly and less reliably with them than with a large hosted model.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-muted-foreground">Usual addresses:</span>
        {LOCAL_SERVERS.map((server) => (
          <button key={server.name} type="button" onClick={() => setTyped(server.origin)} className="rounded border border-border px-2 py-0.5 text-[11px] transition-colors hover:bg-foreground/[0.06]" title={server.origin}>
            {server.name}
          </button>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Input aria-label="Address of the model server" value={draft} onChange={(event) => setTyped(event.target.value)} onKeyDown={(event) => event.key === "Enter" && void connect()} placeholder="http://127.0.0.1:11434" spellCheck={false} className="h-8 max-w-xs text-xs" />
        <Button size="sm" onClick={() => void connect()} disabled={!draft.trim() || status.kind === "busy"}>
          {origin ? "Reconnect" : "Connect"}
        </Button>
        {origin && (
          <Button size="sm" variant="outline" onClick={disconnect}>
            Disconnect
          </Button>
        )}
      </div>

      {origin && models.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <label htmlFor="local-model-name" className="text-muted-foreground">
            Model
          </label>
          <select
            id="local-model-name"
            value={model ?? ""}
            onChange={(event) => {
              setLocalModelName(event.target.value);
              setTier(null);
            }}
            className="h-8 rounded-md border border-border bg-background px-2 text-xs"
          >
            {models.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <Button size="sm" variant="outline" onClick={() => void test()} disabled={!model || status.kind === "busy" || !!measuring}>
            Test
          </Button>
          {measuring ? (
            <Button size="sm" variant="outline" onClick={() => measureAbort.current?.abort()}>
              Stop measuring
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => void runMeasure()} disabled={!model || status.kind === "busy"} title="Ask the model the canvas requests the typed commands do not read, and mark its answers. About a minute for a 7B model on a laptop GPU.">
              Measure on the canvas tasks
            </Button>
          )}
        </div>
      )}
      {measuring && <p className="mt-2 text-xs text-muted-foreground" role="status">Measuring {model}: {measuring}</p>}
      {measure && !measuring && (
        <p className="mt-2 text-xs text-muted-foreground" aria-label="How the model did on the canvas tasks">
          <strong className="text-foreground">{TIER_TEXT[measure.tier].label}.</strong> {measure.passed} of the {measure.asked} requests the typed commands do not read came out right
          {measure.wrong > 0 ? `, ${measure.wrong} wrong` : ""}
          {measure.unusable > 0 ? `, ${measure.unusable} not usable` : ""}, {(measure.medianMs / 1000).toFixed(1)} s each (median), measured {new Date(measure.at).toLocaleDateString()}. {TIER_TEXT[measure.tier].note}
        </p>
      )}

      {status.kind !== "idle" && (
        <p role={status.kind === "error" ? "alert" : "status"} className={`mt-3 text-xs ${status.kind === "error" ? "text-destructive" : status.kind === "ok" ? "text-hub-success" : "text-muted-foreground"}`}>
          {status.kind === "busy" ? status.what : status.message}
        </p>
      )}
      {tier && (
        <p className="mt-1 text-xs text-muted-foreground">
          <strong className="text-foreground">{TIER[tier].label}.</strong> {TIER[tier].note}
        </p>
      )}

      <details className="mt-4 text-xs text-muted-foreground">
        <summary className="cursor-pointer text-foreground">Setting the server up so this page may call it</summary>
        <ul className="mt-2 list-disc space-y-1.5 pl-5">
          <li>
            <strong className="text-foreground">Ollama.</strong> Start it allowing this page: <code className="rounded bg-foreground/[0.06] px-1">OLLAMA_ORIGINS={studio} ollama serve</code>, then <code className="rounded bg-foreground/[0.06] px-1">ollama pull &lt;model&gt;</code>.
          </li>
          <li>
            <strong className="text-foreground">LM Studio.</strong> In its Developer tab, start the server and turn on “Enable CORS”.
          </li>
          <li>
            <strong className="text-foreground">llama.cpp server.</strong> Start <code className="rounded bg-foreground/[0.06] px-1">llama-server -m model.gguf</code>. If the browser blocks the call, check how your build handles cross-origin requests.
          </li>
          <li>The browser may ask once whether this site may reach devices or apps on your computer. Allow it, or Connect will fail.</li>
          <li>Tried on one laptop with two Qwen models of about 7 and 9 billion parameters: most requests came out right, and both often guessed which layer was meant instead of asking. Nothing a model proposes is applied without your say.</li>
        </ul>
      </details>
    </div>
  );
}
