"use client";

import { useState, useSyncExternalStore } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { chatImageText, LocalModelError } from "@/lib/ai/local/client";
import { networkBase, networkReaderKey, readNetworkReader, setNetworkReaderKey, storedNetworkReader, subscribeNetworkReader, writeNetworkReader } from "@/lib/research/networkReaderSettings";

/** A tiny picture with a number in it, made here, to check that the server reads pictures before a page is sent. */
async function probePicture(): Promise<{ url: string; number: string }> {
  const number = String(1000 + Math.floor(Math.random() * 9000));
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 80;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, 320, 80);
  context.fillStyle = "#000";
  context.font = "bold 36px sans-serif";
  context.fillText(`DLWAY ${number}`, 20, 52);
  return { url: canvas.toDataURL("image/png"), number };
}

/** A page-reading server on the person's network: set up here, then offered in Research's "Read with a model". */
export function ResearchServerCard() {
  const stored = useSyncExternalStore(subscribeNetworkReader, storedNetworkReader, () => null);
  const saved = stored ? readNetworkReader() : null;
  const [url, setUrl] = useState(() => saved?.url ?? "");
  const [model, setModel] = useState(() => saved?.model ?? "");
  const [key, setKey] = useState(() => (typeof window === "undefined" ? "" : networkReaderKey()));
  const [status, setStatus] = useState<{ tone: "ok" | "error" | "busy"; text: string } | null>(null);

  const save = () => {
    const base = networkBase(url);
    if (!base) return setStatus({ tone: "error", text: "Use the server's https:// address, without a user name or password in it." });
    if (!model.trim()) return setStatus({ tone: "error", text: "Name the model the server should use." });
    setNetworkReaderKey(key.trim());
    writeNetworkReader({ url: base, model: model.trim() });
    setUrl(base);
    setStatus({ tone: "ok", text: "Saved. Research now offers it under Read with a model." });
  };
  const test = async () => {
    const server = readNetworkReader();
    if (!server) return setStatus({ tone: "error", text: "Save the server first." });
    setStatus({ tone: "busy", text: `Sending a small test picture to ${new URL(server.url).host}…` });
    try {
      const probe = await probePicture();
      const reply = await chatImageText({ origin: server.url, network: { apiKey: networkReaderKey() || undefined }, timeoutMs: 120_000 }, { model: server.model, system: "You read pictures.", user: "What does the picture say? Answer with its words only.", imageUrl: probe.url, maxTokens: 200 });
      setStatus(reply.includes(probe.number) ? { tone: "ok", text: "The server read the test picture." } : { tone: "error", text: `The server answered, but did not read the picture (it said “${reply.slice(0, 80)}”). Does the model take images?` });
    } catch (error) {
      setStatus({ tone: "error", text: error instanceof LocalModelError ? `${error.message} The server must also allow this page's address (CORS).` : "The test failed." });
    }
  };

  return (
    <Card id="research-server" className="p-6">
      <h3 className="mb-1 text-sm font-semibold">A page-reading server on your network</h3>
      <p className="mb-4 text-xs text-muted-foreground">
        If your institution runs a vision model behind an OpenAI-compatible address, Research can have it read chosen scanned pages. Your browser sends each page straight to it over HTTPS; nothing goes through DLWAY. The server must allow this Studio&apos;s address (CORS). The key, if it needs one, is kept until you close the browser.
      </p>
      <div className="grid gap-2">
        <Input aria-label="Address of the server" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://vision.example.edu/v1" className="h-8 text-xs" />
        <Input aria-label="Model on the server" value={model} onChange={(e) => setModel(e.target.value)} placeholder="Model name" className="h-8 text-xs" />
        <Input aria-label="Key for the server" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Key (only if the server needs one)" className="h-8 text-xs" />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={save}>Save</Button>
        <Button size="sm" variant="outline" onClick={() => void test()} disabled={!saved || status?.tone === "busy"}>Test with a picture</Button>
        {saved && (
          <Button size="sm" variant="ghost" onClick={() => { writeNetworkReader(null); setUrl(""); setModel(""); setKey(""); setStatus(null); }}>Remove</Button>
        )}
      </div>
      {status && (
        <p role={status.tone === "error" ? "alert" : "status"} className={`mt-3 text-xs ${status.tone === "error" ? "text-destructive" : status.tone === "ok" ? "text-hub-success" : "text-muted-foreground"}`}>
          {status.text}
        </p>
      )}
    </Card>
  );
}
