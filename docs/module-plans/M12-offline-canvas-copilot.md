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
