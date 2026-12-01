// Opt-in: Research's whole analysis of real PDFs against a model server on this machine (Ollama, LM Studio, llama.cpp), through the app's own parsing, server route, reconciliation and
// compiler. Sign-in, rate limit, AI policy and usage accounting are stood in; everything the model sees and everything done with its answers is the app's.
//
//   DLWAY_LIVE_LLM_URL=http://127.0.0.1:11434/v1   (turns it on)     DLWAY_LIVE_LLM_MODEL=qwen2.5:7b
//   DLWAY_LIVE_PAPERS="path/a.pdf;path/b.pdf"      DLWAY_LIVE_REPORT=folder for the report and every request and answer (optional)
//   DLWAY_LIVE_STAGES=inventory,results             only these stages (optional)
//
// An analysis stops at its first failed request, as the app's does. The report says for each paper how far it got, what was extracted, and whether a project could be generated.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it, vi } from "vitest";

const URL_ = process.env.DLWAY_LIVE_LLM_URL ?? "";
const MODEL = process.env.DLWAY_LIVE_LLM_MODEL ?? "qwen2.5:7b";
const PAPERS = (process.env.DLWAY_LIVE_PAPERS ?? "").split(";").map((p) => p.trim()).filter(Boolean);
const REPORT = process.env.DLWAY_LIVE_REPORT ?? "";
// Only these stages, to iterate on one (inventory is needed for the others to have experiments).
const STAGES = (process.env.DLWAY_LIVE_STAGES ?? "").split(",").map((s) => s.trim()).filter(Boolean);

const traffic = vi.hoisted(() => ({ calls: [] as { request: string; response: string; ms: number; status: number }[] }));
vi.mock("@/lib/net/safe-fetch", async (original) => {
  const actual = await original<typeof import("@/lib/net/safe-fetch")>();
  return {
    ...actual,
    safeFetch: async (...args: Parameters<typeof actual.safeFetch>) => {
      const started = Date.now();
      const entry = { request: String((args[1] as { body?: unknown } | undefined)?.body ?? ""), response: "", ms: 0, status: 0 };
      traffic.calls.push(entry);
      try {
        const response = await actual.safeFetch(...args);
        entry.status = response.status;
        entry.response = await response.clone().text();
        return response;
      } finally {
        entry.ms = Date.now() - started;
      }
    },
  };
});
vi.mock("@/lib/api-auth", () => ({ requireUser: async () => ({ ok: true, user: { id: "live" } }) }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: () => true }));
vi.mock("@/lib/ai/server-policy", async (original) => {
  const actual = await original<typeof import("@/lib/ai/server-policy")>();
  const { effectivePolicy, policyLayerSchema, restrictionsSchema, agentControlsSchema } = await import("@/lib/ai/policy");
  return { ...actual, getServerAiPolicy: async () => effectivePolicy(policyLayerSchema.parse({}), null, restrictionsSchema.parse({}), agentControlsSchema.parse({})) };
});
vi.mock("@/lib/ai/server-usage", () => ({ reserveAiUsage: async () => "live", settleAiUsage: async () => {} }));

describe.skipIf(!URL_ || !PAPERS.length)("Research analysis with a local model", { timeout: 3_600_000 }, () => {
  it.each(PAPERS)("analyzes %s", async (path) => {
    const canvas = await import("@napi-rs/canvas");
    vi.stubGlobal("DOMMatrix", canvas.DOMMatrix);
    vi.stubGlobal("Path2D", canvas.Path2D);
    const { parsePdfDocument } = await import("@/lib/dataHub/parse/pdfDocument");
    const { documentChunks, stageBatches, experimentsToAsk, bestNetworks, EXTRACTION_STAGES } = await import("@/lib/research/extraction/chunks");
    const { isLocalEndpoint } = await import("@/lib/research/extraction/local");
    const { validateExtractionEvidence, validateReportedEvidence } = await import("@/lib/research/extraction/evidence");
    const { extractionSchema, reportedExtractionSchema } = await import("@/lib/research/schemas");
    const { reconcile } = await import("@/lib/research/reconciliation/merge");
    const { mergeReported, emptyPaperFacts } = await Promise.all([import("@/lib/research/paper/facts"), import("@/lib/research/paper/store")]).then(([facts, store]) => ({ mergeReported: facts.mergeReported, emptyPaperFacts: store.emptyPaperFacts }));
    const { compileProject } = await import("@/lib/research/generation/compile");
    const { POST } = await import("@/app/api/studio/research/task/route");
    const { NextRequest } = await import("next/server");
    type Record_ = import("@/lib/research/types").ExtractionRecord;

    const name = basename(path).replace(/\.pdf$/i, "");
    const bytes = readFileSync(path);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const pages = await parsePdfDocument(new Uint8Array(bytes).buffer.slice(0));
    const document = { id: `doc-${name}`, hash, source: "pdf", title: name, arxivId: null } as unknown as import("@/lib/research/types").PaperDocument;
    const session = { id: `live-${name}`, projectId: "live", title: name, mode: "reproduce", assignments: [{ documentId: document.id, role: "primary", included: true, parentId: null }] } as unknown as import("@/lib/research/types").ResearchSession;
    const connection = { provider: "openai-compatible", apiKey: "not-needed", baseUrl: URL_, model: MODEL, maxTokens: 8192 };

    const records: Record_[] = [];
    const steps: Record<string, unknown>[] = [];
    let failure: string | null = null;
    traffic.calls.length = 0;
    const started = Date.now();
    const chunks = documentChunks(document, pages);
    const local = isLocalEndpoint(connection.provider, connection.baseUrl);

    analysis: for (const stage of EXTRACTION_STAGES) {
      if (STAGES.length && !STAGES.includes(stage)) continue;
      for (const [index, batch] of stageBatches(chunks, stage, local).entries()) {
        const experiments = experimentsToAsk(records, stage, local);
        if (local && stage === "architecture" && !experiments.length && records.length) continue;
        const callsBefore = traffic.calls.length;
        const at = Date.now();
        let body: { data?: unknown; code?: string; message?: string; retryable?: boolean } = {};
        let status = 0;
        for (let attempt = 0; attempt <= 2; attempt++) {
          const response = await POST(new NextRequest("http://localhost/api/studio/research/task", { method: "POST", body: JSON.stringify({ requestId: `${name}-${stage}-${index}`, stage, schemaVersion: 1, connection, chunks: batch, experiments }) }));
          status = response.status;
          body = await response.json();
          if (status === 200 || !body.retryable) break;
        }
        const step = { stage, batch: index, blocks: batch.length, status, code: body.code ?? null, message: body.message ?? null, seconds: Math.round((Date.now() - at) / 100) / 10, requests: traffic.calls.length - callsBefore };
        steps.push(step);
        console.log(`[${name}] ${stage} #${index}: ${status === 200 ? "ok" : `${body.code}: ${body.message}`} (${step.seconds}s, ${step.requests} request(s))`);
        if (status !== 200) {
          failure = `${stage}: ${body.message}`;
          break analysis;
        }
        let extra: Pick<Record_, "data" | "reported">;
        if (stage === "results") {
          const reported = reportedExtractionSchema.parse(body.data);
          validateReportedEvidence(reported, batch);
          extra = { data: { title: "", authors: [], experiments: [], facts: [], figures: [], diagnostics: reported.diagnostics }, reported: reported.results };
        } else {
          const data = extractionSchema.parse(body.data);
          validateExtractionEvidence(data, batch);
          extra = { data };
        }
        records.push({ id: `r${records.length}`, projectId: "live", sessionId: session.id, documentId: document.id, stage, fingerprint: hash, provider: "openai-compatible", model: MODEL, createdAt: Date.now(), ...extra } as Record_);
      }
    }

    let spec: import("@/lib/research/types").ResearchSpec | null = null;
    let specError: string | null = null;
    let reported: unknown[] = [];
    const compiled: { experiment: string; target: string; ok: boolean; error?: string }[] = [];
    if (!failure) {
      try {
        spec = { ...reconcile(session, [document], local ? bestNetworks(records) : records, "pytorch"), hash: "live" };
        reported = mergeReported(emptyPaperFacts(), session, spec, records).reported;
        for (const experiment of spec.experiments) {
          const target = experiment.task === "classical_classification" ? "sklearn" : "pytorch";
          try {
            await compileProject(spec, experiment.id, target);
            compiled.push({ experiment: experiment.id, target, ok: true });
          } catch (error) {
            compiled.push({ experiment: experiment.id, target, ok: false, error: error instanceof Error ? error.message.slice(0, 600) : String(error) });
          }
        }
      } catch (error) {
        specError = error instanceof Error ? error.message.slice(0, 600) : String(error);
      }
    }

    const report = {
      paper: name, model: MODEL, minutes: Math.round((Date.now() - started) / 600) / 100, failure, specError, steps,
      diagnostics: records.flatMap((r) => r.data.diagnostics.map((d) => `${r.stage}: ${d}`)),
      experiments: spec?.experiments.map((e) => ({
        id: e.id, title: e.title, task: e.task, inputShape: e.architecture.inputShape, operations: e.architecture.operations.map((o) => ({ id: o.id, kind: o.kind, inputs: o.inputs, params: o.params })),
        dataset: e.dataset, reportedParameters: Object.fromEntries(Object.entries(e.parameters).filter(([, v]) => v.origin === "reported").map(([k, v]) => [k, { value: v.effectiveValue, status: v.status }])),
      })) ?? [],
      conflicts: spec?.conflicts.map((c) => c.id) ?? [], figures: spec?.figures.map((f) => ({ id: f.id, label: f.label, kind: f.kind })) ?? [], reported, compiled,
    };
    console.log(`[${name}] ${failure ?? specError ?? "analysis complete"} · ${report.minutes} min · ${report.experiments.length} experiment(s) · ${reported.length} reported number(s) · compiled ${compiled.filter((c) => c.ok).length}/${compiled.length}`);
    if (REPORT) {
      mkdirSync(join(REPORT, "calls"), { recursive: true });
      writeFileSync(join(REPORT, `${name}.json`), JSON.stringify(report, null, 1));
      traffic.calls.forEach((call, i) => writeFileSync(join(REPORT, "calls", `${name}-${String(i + 1).padStart(2, "0")}.json`), JSON.stringify({ ms: call.ms, status: call.status, request: safeParse(call.request), response: safeParse(call.response) }, null, 1)));
    }
    // The run is a measurement: what matters is in the report. The one thing held here is that every request was answered or refused cleanly.
    expect(steps.length).toBeGreaterThan(0);
  });
});

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
