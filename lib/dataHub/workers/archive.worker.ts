/// <reference lib="webworker" />
import { dispatchArchiveExtract } from "./archiveDispatch";
import type { ParseRequest, ParseResponse } from "./protocol";

function post(msg: ParseResponse, transfer?: Transferable[]): void {
  (self as unknown as { postMessage: (m: ParseResponse, transfer?: Transferable[]) => void }).postMessage(
    msg,
    transfer,
  );
}

async function handleExtract(id: string, file: File, formatId: string): Promise<void> {
  try {
    post({ type: "progress", id, stage: "reading", done: 0, unit: "bytes" });
    const buffer = new Uint8Array(await file.arrayBuffer());
    post({ type: "progress", id, stage: "extracting", done: 0, unit: "entries" });
    const data = await dispatchArchiveExtract(formatId, buffer, file.name);
    const transfer = data.entries.map((e) => e.data.buffer) as Transferable[];
    post({ type: "result", id, data }, transfer);
  } catch (err) {
    post({ type: "error", id, message: err instanceof Error ? err.message : String(err) });
  }
}

self.onmessage = (e: MessageEvent<ParseRequest>) => {
  const req = e.data;
  if (req.type === "extract-archive") {
    void handleExtract(req.id, req.file, req.formatId);
    return;
  }
};

post({ type: "ready" });
