# M12 — Offline copilot that edits the canvas

**Status:** Proposed plan. No application code is changed by this document.

**Written:** 1 November 2026, from the code on branch `claude/jolly-goldberg-qz7b6w` and its AI documentation ([docs/studio-agent.md](../studio-agent.md), [docs/studio-agent-industry.md](../studio-agent-industry.md)). Every "today" claim in §2 was read from this repository.

**Source:** module M12 of *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026):
- "Runs on Ollama/llama.cpp on Desktop or WebLLM in the browser (small models), with an optional API key."
- "Its tools are scoped to DLWAY actions ('add a Conv block', 'explain this error'), and it never calls the network in air-gapped mode."
- Priority P1, effort M; risk Medium ("weak small models"). "Table stakes as a copilot; a differentiator only when offline and canvas-native."

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [Options](#3-options-considered) · [Design](#4-design) · [Phases](#5-phases) · [Testing](#6-testing) · [Risks](#7-risks) · [Decisions](#8-decisions-needed) · [Out of scope](#9-out-of-scope) · [Effort](#10-effort) · [Demo and claims](#11-demo-and-claims) · [Relation to other modules](#12-relation-to-other-modules) · [Files](#13-file-map)

---

## 1. Summary

**DLWAY's AI layer is mature.** It has two agents:
- the **Copilot**, a coding agent: files, editor, git, Python, notebooks, MCP, subagents, checkpoints;
- the **Studio Agent** ("Ask AI"), which plans project work, asks for approval, and runs typed capabilities for every module, with budgets, undo and recovery.

Around them sit layered AI policy (installation, organisation, user, project), a client-side **network guard** that blocks requests the policy doesn't allow, a **direct company-gateway** mode in which the browser talks to an internal model service without DLWAY's server, and rule-based "local assistants" (formula explanations, fixes, insights) that call no model at all.

**What M12 needs and isn't there:**
1. **No model that runs without the network.** Personal accounts reach models through DLWAY's backend. Even Ollama is reached from the backend ("`localhost` is that backend's machine"), and private hosts need an operator flag. There is no in-browser model.
2. **No air-gapped AI mode.** The guard enforces company policy, but there is no "nothing leaves this device" switch with something visible to prove it.
3. **The agent can't edit the open canvas.** For the Model Builder it has two capabilities: list the layer catalogue, and **create a new design**. "Add a Conv block after Conv2D 1", "make Dense 2 narrower" or "explain this red connection" aren't possible.
4. **Small local models are weak at open-ended tool use.** The plan has to work with a 1.5–3 B model, not assume a frontier one.

**The plan:**
- **Two offline model routes**, both browser-direct:
  - a **model server on this computer** (Ollama, llama.cpp's server, LM Studio), called from the page through the existing direct-gateway transport pattern. The page's security policy already allows `http://127.0.0.1:*`;
  - an **in-browser model** (WebLLM on WebGPU, small instruct models, downloaded once and cached).
  
  The cloud providers stay as they are.
- **An Offline AI switch** that extends the network guard:
  - only the local model (or the in-browser model's cache) may be reached;
  - DLWAY's AI routes, external providers, MCP servers, the web tool and analytics are all blocked while it's on;
  - an indicator and a live **request log** show it, including attempts that were blocked.
- **Canvas capabilities for the Studio Agent:**
  - read the design (with M1's shapes and issues and M10's findings);
  - add, insert, connect, remove, set fields, add named blocks;
  - change training settings and apply listed fixes;
  - explain an issue.
  
  Edits are **proposed**: drawn as a ghost preview on the canvas, checked by M1's engine, applied as one undoable action when the person accepts.
- **Built for small models:**
  - a **deterministic command layer** handles common edits ("insert dropout 0.3 after Dense 1") with no model at all;
  - the canvas copilot exposes only about ten tools;
  - tool calls use **JSON-schema-constrained decoding** where the runtime supports it;
  - "explain this" starts from DLWAY's own deterministic explanations (M1, M10, validation), which the model only rephrases and elaborates.
- **Measured, not asserted:** an evaluation suite of about 90 canvas tasks is run per model. Results are published, and every capability claim comes from them.

---

## 2. Where we are

| Area | Today | Evidence |
|---|---|---|
| Agents | Copilot (coding agent: tools for fs, editor, git, Python, notebook, search, todo, web, pipelines, deployments, plan, task; MCP client; custom agents/commands; permissions; checkpoints; compaction) and Studio Agent (planner, approvals, typed capabilities, budgets 50 requests / 250k tokens per task, undo, recovery) | [lib/copilot/](../../lib/copilot/); [lib/ai/agent/](../../lib/ai/agent/); docs/studio-agent.md |
| Model Builder capabilities | `models.catalog` (layers and templates), `models.save` (create a new editable design). Training, tuning, evaluation through pipeline adapters. | `lib/ai/agent/document-capabilities.ts:10-32`; `grant-policy.ts:8` |
| Capability API | `registerStudioCapability({ id, domain, title, description, inputSchema (zod), effects: read/artifact/execution/external/code, network: none/configured/external, execute })` | `lib/ai/agent/catalog.ts:8-12`; `types.ts:39-40` |
| Providers | Anthropic, OpenAI Responses, Gemini, DeepSeek and compatible endpoints; structured requests with a JSON schema; Zod validation after transport | `lib/ai/providers/transport.ts:13-30`; registry |
| Local models today | **Custom OpenAI-compatible** in Settings → AI connects Ollama/LM Studio/vLLM, but **requests originate from the DLWAY backend**; private hosts need `AI_PROVIDER_ALLOW_PRIVATE_HOST=true` on the operator's server | README "AI Copilot" |
| Direct gateway | Industry mode: the browser sends company payloads **directly** to an internal gateway with exact-origin CORS and private-network headers, and blocks external fallback, XHR and sockets | docs/studio-agent-industry.md §"Public interface with a direct company gateway"; `__tests__/ai/gateway-transport.test.ts` |
| Network guard | `installAiNetworkGuard()` wraps `fetch`, `XMLHttpRequest` and `WebSocket` and refuses destinations the policy doesn't allow | `lib/ai/policy-client.ts`; gateway-transport test |
| CSP | the app's `connect-src` already allows `http://localhost:*` and `http://127.0.0.1:*` (added for local Jupyter) | `proxy.ts:59-61` |
| Local assistants | Rule-based: formula/DAX explanations, formula fixes, data insights, descriptions. "Nothing here calls a language model." | `lib/assist/*.ts` |
| Local model assets | Industry installs can serve transformers.js models from `NEXT_PUBLIC_STUDIO_MODEL_BASE` with remote fallback disabled; `mirror-runtime-assets.mjs` mirrors pinned runtimes | studio-agent-industry.md §"Internal runtime assets" |
| In-browser LLM | none | — |
| Analytics | PostHog integration that, per `trust_and_gpu_plan.md` W1, sends Copilot and Research prompts and answers; decision D12 there is open | [trust_and_gpu_plan.md](../../trust_and_gpu_plan.md) §1, W1 |
| Desktop | "Desktop AI chat/agent panel wired to Ollama (local) + Anthropic (cloud)" **(Desktop, unverified)** | [docs/backlog.md](../backlog.md) E8 |

---

## 3. Options considered

| Option | What it is | Verdict |
|---|---|---|
| **A. Extend the Studio Agent with canvas capabilities, add browser-direct local and in-browser model routes, and an offline policy layer** | Reuse planning, approvals, budgets, undo and the guard | **Recommended.** No third agent; the offline guarantee is enforced by code that already exists and is tested. |
| B. A separate "canvas chat" with its own loop | Simpler at first | No. It would duplicate approvals, undo and policy, and the policy is where "never calls the network" must live. |
| C. Ollama through DLWAY's backend (today's route) | Works now | Not offline: the request leaves the browser for DLWAY's server. Kept for teams that run a shared Ollama next to their self-hosted Studio. |
| D. transformers.js for generation | Already used for encoders | Text generation with tool use at useful sizes is better served by WebLLM's WebGPU kernels and grammar-constrained decoding; transformers.js stays for embeddings. Revisit if WebLLM's spike fails. |

---

## 4. Design

### 4.1 Offline model routes

**Route 1: a model server on this computer** ("This computer" in Settings → AI → Provider)
- **Endpoints:** OpenAI-compatible `/v1/chat/completions` and `/v1/models` at a loopback address (default `http://127.0.0.1:11434` for Ollama; `:8080` for llama.cpp's server; `:1234` for LM Studio). It is called **from the browser**, never through DLWAY's backend, using the direct-gateway transport's code path (exact origin, no credentials sent elsewhere).
- **Setup guide in the panel:**
  - start the server with the DLWAY origin allowed (`OLLAMA_ORIGINS=https://<studio-origin>`; llama.cpp `--cors` equivalents);
  - pull a recommended model (§4.6);
  - expect the browser's one-time "Apps on device" / local-network permission prompt. Chrome asks before a public site reaches loopback (explained in `explorer_gpu_training_plan.md` §3). The Studio **never probes `127.0.0.1` on its own**, only after the person clicks Connect.
- **Connection test:** model list, one tiny structured request, and whether the server honours JSON-schema output (Ollama's `format`/`response_format`, llama.cpp grammars). This decides which reliability tier (§4.5) the model gets.
- **Desktop:** the same route. The Desktop's Ollama panel can point at the same server **(Desktop, unverified)**.

**Route 2: in the browser** ("This browser", needs WebGPU)
- **Library:** WebLLM (MLC), pinned and **self-hosted** (mirrored like the other runtimes, `mirror-runtime-assets.mjs`), and lazy-loaded only when chosen, which keeps the bundle-discipline check green.
- **Models:** small instruct models compiled for WebLLM, chosen by §4.6's evaluation from candidates in the 1.5–3 B range at 4-bit. The download size is shown before download (roughly 1–2 GB); the weights are cached in Cache Storage and work offline after that.
- **Weights source:** the CDN the library uses, or a mirror (`NEXT_PUBLIC_STUDIO_MODEL_BASE`, as industry installs do for transformers.js) for air-gapped installations.
- **Pre-checks:** WebGPU adapter present; a memory check against the model's stated requirement (M2's budget logic where available); integrated-GPU warning (`use-gpu-adapter.ts`).
- **Runs in a worker** so the UI stays responsive. Tool calls use the library's JSON-schema-constrained generation.
- **Spike first** (Phase 4): load time, tokens per second and tool-call validity on the reference laptop (RTX 3050 dGPU, Intel UHD iGPU), and on a machine without a discrete GPU. If no candidate is usable, Route 2 ships as "experimental" behind a setting, with the measurements recorded.

**Route 3: cloud** — unchanged, and unavailable while Offline AI is on.

### 4.2 Offline AI mode

A switch in Settings → AI and in the copilot header: **Offline AI: on**. Implemented as one more **policy layer** (`mode: "offline"`, the most restrictive, at the user level). Because it is policy, the existing guard and server-side assertions enforce it everywhere AI is used: Copilot, Studio Agent, Research extraction, inline completions.

| While on | Mechanism |
|---|---|
| Model requests go only to Route 1's loopback origin or Route 2's in-worker engine | provider resolution refuses other connections |
| DLWAY's AI routes (`/api/studio/ai/*`) are not called | guard refuses them |
| External providers, MCP servers, the Copilot's web tool, Research's arXiv fetch | capabilities with `network: "external"` refused with "Offline AI is on" |
| Analytics events (all of them, not just AI ones) | the analytics client is paused (D4) |
| Project context sent to the model | unchanged rules (aggregates by default; samples opt-in), now going only to the local model |

**Visible proof:**
- a header indicator ("Offline AI · Ollama qwen2.5:3b on this computer");
- a **request log**: every request the guard saw while AI was active, with destination, size and allowed/blocked. It is kept for the session, exportable, and contains no payloads.

This is a small, honest version of report M15 ("air-gap proof mode"), limited to AI traffic.

**What it can't promise:** the Web Studio page itself is served by DLWAY. Loading the page needs DLWAY's server, and non-AI features (a Kaggle import the person starts) still use the network. The switch is about AI. A fully offline Studio is `trust_and_gpu_plan.md` W4 (offline-capable Studio) or the Desktop, and the panel says so in one sentence.

### 4.3 Canvas capabilities

New capabilities in the `modelBuilder` domain, all `network: "none"`:

| Id | Effects | What it does |
|---|---|---|
| `builder.describe` | read | The open design as the model should see it: layers in order with **canvas names** ("Conv2D 1"), shapes and parameters (M1), connections, issues (M1/validation) and findings (M10) with ids, training settings, the bound dataset's schema summary. Compact text plus structured JSON. |
| `builder.addLayers` | artifact | Add one or more layers after a named layer (or at the end), with fields |
| `builder.insertBetween` | artifact | Insert layers on the connection between two named layers |
| `builder.connect` / `builder.disconnect` | artifact | Connect two named layers (port by position) |
| `builder.setFields` | artifact | Set fields on named layers ("units", "activation", "p", …), validated against the registry's field definitions |
| `builder.removeLayers` | artifact | Remove and bridge (as M1's `remove` fix does) |
| `builder.addBlock` | artifact | Named macros: **conv block** (Conv2D → BatchNorm → ReLU [→ MaxPool2D]), **residual block** (two conv blocks and an Add with a projection when channels differ), **classifier head** (GlobalAvgPool2D/Flatten → Dense → Dropout → Dense(classes)), **dropout after** a layer |
| `builder.setTraining` | artifact | epochs, batch, learning rate (optimizer node or default), early stopping, seed |
| `builder.applyFix` | artifact | Apply a fix listed by `describe` (M1 issue fixes, M10 finding fixes) by id |
| `builder.explain` | read | For an issue or finding id, or "the last training error": DLWAY's deterministic explanation and evidence (M1 messages, M10 rule text, validation, run errors) |

**Proposals, not silent edits:**
- **Validate on a copy:** every `artifact` capability applies its change to a **copy** of the graph and runs M1's engine. A change that adds a shape error is returned as a failure with the engine's message, so the model can fix its own mistake once.
- **Bundle into a proposal:** successful changes from one request collect into a **proposal**, shown on the canvas as ghost nodes and highlighted field changes, with a summary: "Adds Conv2D 3, BatchNorm 3, ReLU, MaxPool2D 3 after MaxPool2D 2; Dense 1 now receives 1,152 instead of 3,136".
- **Apply:** one **Apply** commits it through the Builder's reducer as **one undoable action**; Discard drops it.
- **Agent mechanism:** this is the Studio Agent's existing approval step, with `artifact` effects and a canvas preview as the approval UI.
- **Layout:** new nodes are placed by the Builder's existing placement rules (`insertOnConnection` and the column layout), not by the model.

**Name resolution:** the model speaks canvas names. The tool layer resolves them to node ids with `layerNames()`. An ambiguous name ("Dense") gets a clarifying answer listing the candidates, never a guess.

### 4.4 The canvas command bar

**Where:** a command bar on the canvas ("Tell the canvas or ask…", ⌘/Ctrl + J), and the same in the Studio Agent panel when the Builder is attached.

**Context chips:** the selected layer, a red connection, the latest finding. **Suggestions** come from state: "Explain the red connection", "Fix: insert Flatten", "Why is ReLU 2 dead?".

**Answers:** text, plus a proposal when edits were made.

**Without a model:** the command layer and deterministic explanations still work, so the bar is useful with AI off.

### 4.5 Making small models reliable

| Layer | What it does |
|---|---|
| **1. Deterministic command layer** (`lib/ai/canvas/commands.ts`) | A small grammar over canvas verbs and nouns: add/insert/remove/set/change/connect/disconnect/rename; layer kinds and canvas names; numbers with units ("64 units", "dropout 0.3", "kernel 5", "learning rate 1e-4"); positions ("after Dense 1", "between Conv2D 1 and MaxPool2D 1", "at the end"); blocks ("a conv block with 64 filters"). It parses perhaps half of real edit requests on its own (measured by §4.6). A parse becomes the same capability call a model would make; no model is involved. |
| **2. Narrow tool surface** | The canvas copilot gets only §4.3's capabilities and `describe`'s compact text, not the Studio's whole catalogue. A system prompt of about 1.5k tokens, with 6 worked examples. |
| **3. Constrained decoding** | Tool calls are produced under the capability's JSON schema: WebLLM's grammar mode, Ollama's `format`/`response_format`, llama.cpp grammars. Where a server can't constrain, Zod validation after transport plus **one repair attempt** (the agent's existing limit). |
| **4. Deterministic explanations first** | `builder.explain` returns DLWAY's own text and evidence. The model is asked to answer the question using it, and the answer shows the deterministic part as its source. A small model can't invent a diagnosis the evidence doesn't contain, because the panel shows the evidence beside its words. |
| **5. Tiers by measured ability** | Each connected model gets a tier from §4.6's suite: *edit + explain*, *explain only* (edits fall back to the command layer), or *not recommended*. The panel says which, and why. |

### 4.6 The evaluation suite

`scripts/canvas-copilot-eval.mjs`, recorded per model in `docs/canvas-copilot-eval-<date>.md`:

**Edit tasks (about 60):** over the nine templates and broken fixtures. Single edits, multi-step edits, blocks, fixes and ambiguous names.
- **Pass** = the resulting graph equals the expected graph (structural compare, field tolerance) with no new M1 issue.
- **Clarification tasks** pass when the model asks rather than guesses.

**Explain tasks (about 30):** M1 issues, M10 findings, training errors and memory messages.
- **Pass** = the answer contains the required facts (layer name, numbers, cause) and nothing contradicting the evidence (checked by rules against the evidence values). A sample is also reviewed by hand.

**Measured per route and model:**
- pass rates;
- share handled by the command layer;
- tool-call validity;
- latency per request (first token, total);
- tokens per second for in-browser models.

**Candidates:** two or three Ollama models in the 3–8 B range, two or three WebLLM models in the 1.5–3 B range, and one cloud model as the reference. The specific models are picked at Phase 5 from what each runtime offers then, and recorded with exact versions.

**Recommended defaults** (D6) come from this table. So does the claim (§11).

---

## 5. Phases

Estimates are for one person. The two-person schedule is in §10.

### Phase 0 — Offline AI policy and request log (≈ 3 days)

1. `offline` policy layer; provider resolution; capability refusals for `network: "external"`; analytics pause.
2. Guard request log (session, no payloads, exportable); header indicator.
3. Tests: with Offline AI on, every AI surface refuses external and DLWAY AI routes; the log records attempts; analytics sends nothing.

### Phase 1 — Route 1: a model server on this computer (≈ 1 week)

1. Browser-direct provider (direct-gateway transport), loopback-only origins, connect flow (no probing before a click), setup guide per server, connection test (models, structured output support).
2. Structured output via `format`/`response_format`/grammar where supported; repair otherwise.
3. Works for the Copilot, Studio Agent and Research extraction (with M9's measured caveats).

*Done when:* with Ollama on the reference laptop and Offline AI on, the Studio Agent answers a question about a dataset, and the request log shows only `127.0.0.1:11434`.

### Phase 2 — Canvas capabilities and proposals (≈ 1.5 weeks)

1. §4.3's capabilities with name resolution, copy-validation through M1's engine (or the existing validation before M1 lands), and proposals.
2. Ghost preview on the canvas, summary, Apply/Discard, one undo step.
3. Command bar with context chips and suggestions; Studio Agent panel integration.

*Done when:* "add a conv block with 64 filters after MaxPool2D 1" on the Simple CNN gives a correct proposal whose preview shows the new shapes, and Apply plus Undo round-trip exactly.

### Phase 3 — Command layer and deterministic explanations (≈ 4 days)

Grammar, parser, mapping to capabilities; `builder.explain` for M1/M10/validation/run errors; useful with AI off.

### Phase 4 — Route 2: in the browser (≈ 1 week, spike first)

1. Spike: two or three WebLLM models on the reference machines (load, speed, tool validity) → go/experimental decision.
2. If go: self-hosted pinned library; worker; download with size and progress; cache; WebGPU/memory checks; constrained tool calls.

### Phase 5 — Evaluation, defaults and docs (≈ 1 week)

The suite; runs per model; tiers; recommended defaults; the published results document; Docs page "Using AI offline"; a tutorial.

---

## 6. Testing

| Level | What | Where |
|---|---|---|
| Policy | Offline layer refuses external/DLWAY AI/MCP/web/analytics at UI, direct API and queued-job boundaries; log content without payloads | `__tests__/ai/offline-policy.test.ts` (style of `gateway-transport.test.ts`) |
| Route 1 | Browser-direct requests go only to the configured loopback origin; no probe before Connect; structured output detection; repair on invalid JSON (mock server) | `__tests__/ai/local-server.test.ts` |
| Capabilities | Each capability on templates: correct graph change; name resolution and ambiguity; copy-validation rejects shape-breaking edits with M1's message; proposals apply as one undo step | `__tests__/ai/canvas-capabilities.test.ts` |
| Command layer | Grammar coverage on the suite's phrasings; unparseable input falls through to the model; no false parses on questions | `__tests__/ai/canvas-commands.test.ts` |
| Explanations | Deterministic explanations contain the evidence values; model answers checked against evidence by rules (in the eval) | `__tests__/ai/canvas-explain.test.ts` |
| Route 2 | Worker loading, cache, WebGPU-absent path (mocked); real-model checks in the eval script, not CI | `__tests__/ai/webllm.test.ts` |
| Evaluation | Recorded measurement per model | `scripts/canvas-copilot-eval.mjs`; `docs/canvas-copilot-eval-<date>.md` |
| UI | Command bar, ghost preview, Apply/Undo, offline indicator and log; CDP smoke with a mock local server | `scripts/canvas-copilot-ui-smoke.mjs` |

---

## 7. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Small models make wrong edits | High | Medium | Proposals, never silent edits; M1 validation; the command layer for common edits; tiers from measurement. |
| Browser local-network permission confuses people | Medium | Medium | Explained before the prompt appears; never probed without a click. |
| WebLLM too slow or too large on typical laptops | Medium | Medium | Spike first; "experimental" fallback; Route 1 is the primary offline route. |
| "Offline" read as "the whole Studio works without the internet" | Medium | High | One-sentence scope in the panel and docs; W4/Desktop named as the full answer. |
| Analytics decision (trust plan D12) still open | Certain until decided | High | Offline AI pauses analytics regardless; the plan doesn't depend on D12's outcome. |
| Model servers differ in their OpenAI compatibility (structured output, tool calls) | Medium | Low | Connection test detects capability; structured output is used where present, otherwise JSON + repair. |

---

## 8. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | Where the canvas copilot lives | **Inside the Studio Agent** (capabilities, approvals, undo, policy) plus a canvas command bar. No third agent. **Decided 1 Nov 2026: as recommended.** |
| D2 | Edits: proposed or applied directly | **Proposed** (ghost preview, one Apply, one undo step). **Decided 1 Nov 2026: as recommended.** |
| D3 | Offline routes and order | **Route 1 (model server on this computer, browser-direct) first; Route 2 (WebLLM) after its spike**; the cloud unchanged. **Decided 1 Nov 2026: as recommended.** |
| D4 | Analytics while Offline AI is on | **Paused entirely** (all events), regardless of trust plan D12. **Decided 1 Nov 2026: as recommended.** |
| D5 | Deterministic command layer | **Yes.** It works with no model and makes small models usable. **Decided 1 Nov 2026: as recommended.** |
| D6 | Default local models | **Chosen from Phase 5's measurements**, recorded with versions. No default is named before then. **Decided 1 Nov 2026: as recommended.** |
| D7 | In-browser weights source | **The library's CDN on first use (size shown), with a mirror setting** for air-gapped installs (the transformers.js pattern). **Decided 1 Nov 2026: as recommended.** |
| D8 | Claims about quality | **Only from the published evaluation**, per model and route. **Decided 1 Nov 2026: as recommended.** |

---

## 9. Out of scope

- A third agent, or replacing the Copilot.
- Fine-tuning models for DLWAY's tools (a possible later step if Phase 5 shows a gap a small fine-tune would close).
- Voice input.
- Retrieval over papers and project files (report M41; a copilot extension).
- Full air-gap proof for the whole Studio (report M15, trust plan W4/W5); this plan covers AI traffic.
- Autonomous multi-step experimentation (report M34).

---

## 10. Effort

| Phase | One person |
|---|---|
| 0 Offline policy and log | 3 days |
| 1 Local server route | 1 week |
| 2 Canvas capabilities and proposals | 1.5 weeks |
| 3 Command layer and explanations | 4 days |
| 4 In-browser route | 1 week |
| 5 Evaluation and docs | 1 week |
| **Total** | **≈ 6 weeks; about 3 weeks with two people** |

In line with the report's "M". The demo needs Phases 0–3 and a slice of 5 (about 4 weeks for one person). Route 2 (WebLLM) is the riskiest part, and it is not required for the offline claim, because Route 1 carries it.

---

## 11. Demo and claims

**Demo:**
1. Turn on **Offline AI**. Connect Ollama on the laptop. The header says "Offline AI · on this computer". Turn off Wi-Fi.
2. On the Simple CNN: "add a conv block with 64 filters after MaxPool2D 1". A ghost Conv2D, BatchNorm, ReLU and MaxPool2D appear. The summary says Dense 1 now receives 1,152 values. **Apply.**
3. Delete the Flatten. The connection turns red (M1). Ask "why is this red?": the answer quotes the canvas's own explanation and offers **Insert Flatten**.
4. After training: "why is ReLU 2 dead?" → M10's finding, explained, with **Switch to LeakyReLU**.
5. Open the **request log**: every AI request went to `127.0.0.1:11434`; nothing else left the laptop.

**Safe claims:**
- "DLWAY's copilot can work offline with a model on your own computer. With Offline AI on, nothing AI-related leaves the device, and the request log shows it."
- "It edits the model on the canvas: proposed edits, checked for shape errors, applied in one step you can undo."
- "Measured on our 90-task suite: model X completes N % of canvas edits and explains M % of issues correctly" (from the published evaluation only).

**Not to claim:** "the whole Studio runs offline" (W4/Desktop); "works as well as cloud models" unless the evaluation shows it.

---

## 12. Relation to other modules

- **M1:** copy-validation of every edit, shapes in `describe`, issues and fixes to explain and apply.
- **M10:** findings and fixes to explain and apply.
- **M5:** "compare these two runs" can be a command that opens M5's analysis.
- **M9:** Research extraction with a local model is measured by M9's corpus before it is offered as "offline extraction".
- **M14:** the offline model route and mirrors are part of the low-bandwidth story.
- **M3:** the Desktop can share Route 1 (one local server for both products).

---

## 13. File map

New:

```
lib/ai/providers/localServer.ts        browser-direct OpenAI-compatible route (loopback only)
lib/ai/providers/webllm.ts, lib/ai/workers/webllm.worker.ts   in-browser route (lazy, pinned, self-hosted)
lib/ai/policy/offline.ts               offline policy layer; analytics pause
lib/ai/requestLog.ts                   guard log (no payloads)
lib/ai/agent/canvas-capabilities.ts    builder.* capabilities
lib/ai/canvas/{commands,resolve,proposal,explain}.ts
components/studio/builder/CommandBar.tsx, ProposalPreview.tsx
components/studio/ai/OfflineIndicator.tsx, RequestLog.tsx
scripts/canvas-copilot-eval.mjs, scripts/canvas-copilot-ui-smoke.mjs
docs/canvas-copilot-eval-<date>.md
__tests__/ai/{offline-policy,local-server,canvas-capabilities,canvas-commands,canvas-explain,webllm}.test.ts
```

Changed:

```
lib/ai/policy-client.ts (installAiNetworkGuard)   offline layer, log hook
lib/ai/agent/grant-policy.ts, lib/ai/agent/catalog.ts   modelBuilder grants for builder.*
lib/ai/settings.ts, components/studio/settings/*  "This computer" / "This browser" providers; Offline AI switch
components/studio/builder/{BuilderCanvas,useBuilderGraph}.tsx   proposal preview; apply as one reducer action
lib/analytics/*                                   pause while Offline AI is on
scripts/mirror-runtime-assets.mjs                 WebLLM library mirror
```

---

## 14. Implementation status (26 November 2026)

**How this was found out.** Another session built most of this module and left it uncommitted. This section is from reading that code, its tests and its docs page; the canvas command bar and the offline settings were not clicked through in a browser in this pass.

**Built by the other session (found in the working tree).**
- **Phase 0, offline AI mode:** `lib/ai/offline.ts` (the offline policy layer, loopback-only origins, the request log), `components/studio/settings/OfflineAiCard.tsx`, tests `__tests__/ai/offline-policy.test.ts`.
- **Phase 1, Route 1 (a model server on this computer):** `lib/ai/local/client.ts` (the browser calls a loopback server directly, never probes before Connect, sends no credential, asks for structured output where the server supports it), `components/studio/settings/LocalModelPanel.tsx`, `__tests__/ai/local-model.test.ts`.
- **Phase 2, canvas capabilities and proposals:** `lib/ai/agent/builder-capabilities.ts` (`builder.describe`, `builder.edit`), `components/studio/builder/canvasProposal.ts` (a copy of the graph is changed, checked by the shape engine, and shown as a proposal with Apply and Discard, one undo step), `canvasDescribe.ts`, `components/studio/builder/CanvasCommandBar.tsx`, tests `__tests__/builder/canvasProposal.test.ts`, `__tests__/ai/builder-capabilities.test.ts`.
- **Phase 3, the command layer:** `lib/ai/canvas/{commands,modelCommands,vocabulary}.ts` (the grammar), `localCopilot.ts`, tests `__tests__/ai/canvas-commands.test.ts`, `__tests__/builder/localCopilot.test.ts`.
- **Docs:** the page "Using AI offline".

**Done in this pass.** The spike that decides Phase 4 (below). Nothing else.

**Not built.**
- **Phase 4, Route 2 (a model in the browser):** built later the same day as experimental (§17). WebLLM is loaded from jsDelivr (pinned), not self-hosted, and its download is not in the download manager.
- **Phase 5, the evaluation suite** (about 60 edit tasks and 30 explain tasks, a results document per model, the tiers and recommended defaults): partly built. `__tests__/canvasCopilot/tasks.ts` has 45 edit tasks and `__tests__/live/canvasCopilot.live.test.ts` marks a local model on them and writes the results document (run on 29 November, §16). There are no explain tasks, and the panel shows no tier from them.
- **`builder.explain`** as a separate capability (deterministic explanations of M1 and M10 findings and run errors): the plan has it; the capabilities found are `describe` and `edit`.

## 15. The Phase 4 spike (26 to 27 November 2026)

`scripts/webllm-spike.mjs` (headless Chromium, WebGPU on the RTX 3050 6 GB, WebLLM 0.2.79, a JSON schema with one branch per operation, eight edit tasks on a Simple-CNN-like canvas, one run each). Raw answers: `docs/measurements/m12-webllm-spike-rtx3050*.json`.

| Model (4-bit, f16) | Load (first time) | Tokens a second | Valid JSON | Right edit |
|---|---|---|---|---|
| Qwen2.5-0.5B-Instruct | 71 to 77 s | 15 to 17 | 8 of 8 | 1 of 8 |
| Qwen2.5-1.5B-Instruct | 214 s | 11.6 | 8 of 8 | 4 of 8 |
| Qwen2.5-3B-Instruct | 476 s | 10.3 | 8 of 8 | 2 of 8 |

- **Constrained decoding works:** every answer was valid JSON. A schema that listed every field of every operation did much worse (1 of 8 for 0.5B and 1.5B): small models filled in the last field and stopped, so the schema has to have one branch per operation.
- **The edits are mostly wrong**, usually because the model asked a clarifying question it did not need to (the prompt told it to ask when a name is ambiguous, and it asked far more than that). A different prompt might do better; this was one prompt and one run.
- **The command layer beats all three with no model:** of the same eight tasks it parses six exactly, claims nothing for the ambiguous one, and leaves "make Dense 1 narrower, 64 units" (`__tests__/ai/canvas-commands.test.ts`).

**Decision, by the plan's own rule** ("if no candidate is usable, Route 2 ships as experimental behind a setting, with the measurements recorded"): Route 2 was not built. If it is, it should be experimental, use the 1.5B model, ask the model only when the command layer claims nothing, and show every edit as a proposal.

## 16. Route 1 with real models (29 November 2026)

Ollama 0.40.18 on the reference laptop (RTX 3050 6 GB) with `qwen2.5:7b` and `qwen3.5:9b`, through the app's own client, and in the Studio in a headless browser.

**Seen in the browser:** nothing called the model server before Connect; Connect listed both models; Test answered and reported "Holds to a JSON schema" for both; a typed command was answered with no model; a request the grammar does not read went to the model and came back as a preview; Discard left the canvas as it was; Apply, then one Ctrl Z, restored it. With Offline AI on, the request log showed only `127.0.0.1:11434`, and no analytics event and no AI route of DLWAY's was posted to.

**Faults found by running a real model, and fixed:**
- A thinking model (`qwen3.5:9b`) spent its whole answer limit thinking: Test and the canvas bar both failed. A local server is now asked with `reasoning_effort: "none"`, left out again if it refuses the field (`lib/ai/local/client.ts`).
- A server that constrains the answer writes the keys in the schema's order. The place (`after`, `before`, `between`) was listed before `fields` while the prompt's examples write `fields` first, so a model that followed them could not say where a layer goes and it went to the end. The schema now has the examples' order, and a test holds them together.
- The schema allowed no `true` or `false`; models sent `1` and were refused.
- The prompt did not say that `training` changes batch size, rate or seed, nor which fields a block takes.
- A BatchNorm added from the bar (typed or by a model) got the default 64 features wherever it went, with a warning that the PyTorch export would fail. It now follows its input, as in a conv block.

**The 45 tasks** (`docs/canvas-copilot-eval-2026-11-29-*.md`; one run each, so a task or two moves between runs):

| Model | Before the fixes | After | In the app (typed commands first) | Median time |
|---|---|---|---|---|
| `qwen2.5:7b` | 22 | 38 | 43 | 1 to 2 s |
| `qwen3.5:9b` | 25 | 40 | 42 | 3 to 5 s |

In the app the grammar reads 28 of the 45 (all correctly), so a model sees 17: `qwen2.5:7b` got 15 of them and `qwen3.5:9b` 14. The "In the app" column is that sum.

**What remains the model's own:** both guess instead of asking which layer is meant ("add dropout 0.2 after Dense"), `qwen2.5:7b` every time. On "make the network a bit wider and add some regularisation", `qwen2.5:7b` widened one layer and *lowered* the dropout rate from 0.5 to 0.3; `qwen3.5:9b` doubled both convolutions and the dense layer (four times the weights) and added three dropout layers. Both are shown before anything changes. The Studio Agent and the Copilot are still not connected to a local model.

## 17. Route 2, built as experimental (29 November 2026)

**What was built.** `public/webllm-worker.js` (WebLLM 0.2.79 from jsDelivr, in a worker of its own), `lib/ai/local/browserModel.ts` (Qwen2.5-1.5B-Instruct q4f16, about 1 GB, off until turned on; with Offline AI on only a model already downloaded is used), `components/studio/settings/BrowserModelPanel.tsx`, and `browserCommandSchema` in `lib/ai/canvas/modelCommands.ts`. The canvas bar asks it only for requests the typed-command grammar does not read, and only when no server on this computer is connected. Every answer is a proposal, as always. Test: `__tests__/ai/browser-model.test.ts`.

**Two faults a real model showed, both fixed.**
- The in-browser grammar (xgrammar, inside WebLLM) does not read all of JSON Schema, and when it fails the engine **never answers** (GPU idle, no error). A list of types (`type: ["number","string","boolean"]`) did it, and so did a bare `{"type":"object"}` (a parse error that aborts the grammar). The shape now uses `anyOf`, has no `maxItems` (unsupported), and an answer that has not come in 180 s stops the worker with a message.
- Left free to write names, the model named layers that are not on the canvas and put a layer's name where its kind goes. The shape is now built for each request, with this canvas's layer names and the kinds it may add written in.

**The 45 tasks** (same tasks and marking as §16; RTX 3050 6 GB, headless Chromium made to use it; `docs/canvas-copilot-eval-2026-11-29-browser-qwen1.5b*.md`; one run each):

| Shape | Alone | In the app (typed commands first) | Of the 17 the grammar leaves to a model | Median time |
|---|---|---|---|---|
| fixed names | 27 | 38 | 10 | 6 to 11 s |
| this canvas's names | 29 | 39 | 11 | 6 to 11 s |

For comparison, `qwen2.5:7b` on a server on this computer gets 15 of those 17 and answers in 1 to 2 s (§16). The model never asks which layer is meant ("remove the dense layer"), but the grammar does, before the model is asked.

**Limits.** On a Windows laptop with two graphics cards, Chrome ignores the page's preference for the faster one ([crbug 369219127](https://crbug.com/369219127)), so this model may run on the integrated GPU and take much longer; it was not timed there. It needs 16-bit shader support (`shader-f16`).

## 18. The Copilot and the Studio Agent on a local model (29 November 2026)

**Tested by the person who owns the project; this corrects §16's last line and the worry in §8.** The Copilot (the **AI Copilot** tab in Explorer) already runs its tool loop in the browser; DLWAY's server only passes the messages on to the provider the person set up. So a model server on this computer (Ollama) works with it when the Studio runs on a local dev server, with nothing rebuilt. It does not work with **Offline AI** on (the messages go through a DLWAY route), nor from a hosted Studio, which cannot reach the person's computer.

- **Copilot, chat and agent mode:** both work with `qwen2.5:7b` and `qwen3.5:9b` after the fixes below. A write-and-run task took 22 s on `qwen3.5:9b` and 14 s on `qwen2.5:7b`, which needed one retry.
- **Studio Agent:** it runs on both, but plans badly and slowly with models this small.
- **Fixed:** replies of thinking models were hidden (their reasoning comes in a field of its own); a price was made up for local models; Python runs were dropped; tools ran although they had not been offered, so plan mode was not safe.

**What is left from this:** the Studio Agent's planning with a small model (a prompt or plan shape that suits it, or the smaller "ask about this dataset or model" bars considered instead), and saying in the AI settings which of the agents a local model can drive, and when (local dev server, Offline AI off).

## 19. Deterministic explanations (`builder.explain`, 29 November 2026)

- `components/studio/builder/canvasExplain.ts` answers questions about the canvas from DLWAY's own checks, with their findings as evidence: what is wrong (validation and shape-engine problems with their first fix), what a layer is and does here (registry description, shapes in and out, weights, settings; by canvas name, "the first/last <kind>", or the selection), where the size is and why it is slow (weights per layer, what the model ends in, the widest output), why the last run stopped (the run console's last `[error]` line and the problems marked `fails`), and the last run's X-ray findings (M10). A question it does not recognise returns null and the request goes on as an edit.
- **The canvas bar** answers such a question before the typed grammar and before any model, in a panel that says it is DLWAY's checks and not a model's words; an edit request is unchanged. Seen in a browser on the Simple CNN template (four questions answered, then an edit still proposed).
- **The Studio Agent** has it as `builder.explain` (read, no network, in the modelBuilder grant domain).
- **The explain tasks** (§4.6): `__tests__/canvasCopilot/explain.test.ts`, nine tasks on the fixtures, each passing when the answer carries the facts the evidence holds; the four question tasks of the edit suite are answered (three or more) and no edit task is taken for a question. These test DLWAY's own answers, not a model's; the panel still shows no tier from the edit suite.
- **The settings say which assistant a local model drives** (Settings → Offline AI → A model on this computer, and the "Using AI offline" page), per §18.
- **Tiers from the suite in the panel (§4.5 layer 5).** The tasks and their marking moved from `__tests__/canvasCopilot` into the app (`lib/ai/canvas/evalSuite.ts`; the test files re-export them). `lib/ai/canvas/measure.ts` asks the connected model the tasks the app would send it (not read by the typed commands, not answered by `canvasExplain`), through `askLocalModel`, and gives a tier: *good for edits* (≥ 75% right and ≤ 20% wrong edits), *edits often wrong: check each* (≥ 40%), *not recommended for edits*. Settings → Offline AI → **Measure on the canvas tasks**, with Stop; kept per server and model in this browser. The tier changes nothing by itself (every edit is a proposal). Measured in a browser with Ollama `qwen2.5:7b`: 11 of 13 right, 2 wrong, 1.2 s median, *good for edits*, in 24 s. Tests: `__tests__/canvasCopilot/measure.test.ts`.

## 20. The rest, built (30 November 2026)

This replaces §18's "it does not work with Offline AI on".

- **Copilot with Offline AI on** (`lib/copilot/offlineLocal.ts`): chat and agent mode (sub-agents and compaction too) call the connected model on this computer **from the browser**, with no key, cookie or DLWAY header; the server route's translation is shared (`anthropicEventsFrom`). A server that ends a tool call with `stop` is read as a tool call. Spending limits do not hold back a model that costs nothing.
- **Studio Agent with Offline AI on** (`lib/ai/agent/offlineAgent.ts`): the local model plans (48 KB of context, 4,096 tokens, the plan shape as a grammar and in words, one correction). Approvals are kept in the browser after the same scope checks the server makes, and hold only while the switch stays on. **Not for industry policies**, which record approvals on their server.
- Both were run against `qwen2.5:7b` outside the app (a tool call, a chat answer, a planning turn). **The screens were not clicked.** A planning turn took 12 s; whether a 7B model plans a whole multi-step workflow well was not tested.
- **The in-browser model from an installation's mirror:** with `NEXT_PUBLIC_STUDIO_RUNTIME_ASSET_BASE` set, `webllm-worker.js` takes the library (`lib/index.js`, self-contained), the weights and the compiled model from it. `scripts/webllm-manifest.mjs` lists them with SHA-256 (39 files, run once) for `mirror-runtime-assets.mjs --manifest`, whose path check no longer fails on Windows. **A mirror was not set up and loaded from.**
- **The evaluation suite:** 63 edit tasks (four more templates) and 30 explain tasks. `qwen2.5:7b` on the 63: 53 pass asked alone; in the app (typed commands and DLWAY's checks first) 59 of 63, the model seeing 22 and getting 18 (`docs/canvas-copilot-eval-2026-11-30-qwen2.5_7b.md`). Clarifying is still its weak point (0 of 6 alone), which is why the typed commands ask first.
- Fixed on the way: a model naming "LSTM 1" when the only LSTM is "LSTM" was refused; a size question on a model whose shapes cannot all be worked out answered with only the layers it could count, as if they were the whole.
