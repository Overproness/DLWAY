# Research browser QA — 4 October 2026

The Research module was tested in the real logged-in Studio through Chromium's existing CDP connection on port 9222. Authentication, provider replies, training and chart rendering were not mocked. Testing used the isolated project **Research live QA 2026-10-04** and the original CC0 acceptance sources/data under `public/samples/research`.

The existing shared Copilot Kimi profile was reused: Anthropic-compatible endpoint `https://api.kimi.ai/coding/`, model `k3`. Research did not require another credential entry. No login password or provider key was added to scripts, project exports or this report. A temporary output limit of 8,192 tokens bounded later extraction attempts; the original 25,600-token limit was restored afterward. The existing Research request/token caps were retained. Cached reanalysis issued zero provider requests. Subscription cost is not estimated from unknown upstream usage.

## Failures found and corrected

| Failure | Correction and verification |
| --- | --- |
| **Provider settings** did nothing. | Studio's navigation event accepted only main sidebar destinations and omitted bottom destinations such as Settings. Both destination lists are now accepted. The button opened the actual shared Copilot provider card, and its connection test succeeded against Kimi. |
| Live extraction failed strict schemas, JSON parsing and source offsets. | Stage prompts now specify complete evidence records and exact field contracts. One bounded repair receives useful schema diagnostics. A complete JSON Markdown fence is accepted; prose, multiple blocks and truncated JSON remain invalid. Exact, uniquely identifiable source quotes can align offsets; wrong identities, ambiguous quotes and fuzzy matches still fail. All five real Kimi stages succeeded after these fixes. |
| Reported optimizer/normalization spellings and numeric class labels did not match executable controls. | Known semantic equivalents are canonicalized while preserving the reported candidates and audit history. Conventional mean-loss figure intents bind to measured `loss`; missing mathematical details remain explicit. The live fixture produced runnable configuration and three measured figure intents. |
| Invalid list edits still showed errors after **Reset to pinned baseline**. | Reset clears the local validation error and restores the pinned value. The malformed feature-list case passed in the browser. |
| Experiment/figure changes accessed a React event after asynchronous work. | Values are captured before the asynchronous action. Figure exclusion survived a reload and was explicitly restored. |
| **Open runtime controls** opened Code instead of a connection dialog; local Jupyter requests were blocked by CSP. | Research opens the existing Compute runtime dialog. CSP permits HTTP/WebSocket connections to loopback runtime hosts. A real local Python kernel connected and executed PyTorch and scikit-learn projects. |
| Native continuation used current editor files rather than the original run; an executing continuation could be mistaken for a safely paused segment after reload. | Continuation resolves the original specification/generation and leaves its remote snapshot untouched. Executing segments are recorded before dispatch. Reload recovery exposes **execution unknown**, then read-only reconciliation verifies existing artifacts. The historical run completed with its original batch size despite a later editor change. |
| Uploaded full-data rows were temporary UI state; regeneration after a parameter change could also retire bound dataset files. | JSON uploads are saved as content-addressed project files and a configuration revision. Compilation carries the active bound file and matching binding receipt into later generations. Full runs passed after reload and after changing parameters; the Data Hub version binder also passed. |
| Dashboard chart edit/delete controls were clipped or covered by adjacent controls. | Controls sit inside the canvas widget and have accessible labels. Ordinary clicks edited a title and deleted a chart. Reconciliation preserved both choices. |
| Explicit figure restoration collided with a concurrent project save. | A bounded retry rereads current project state for local revision conflicts. Other failures remain visible. Restoration retained chart edits; an injected concurrent-save regression also passed. |
| Downloaded Dashboard PNGs were blank despite visible charts. | Iframe captures now complete before DOM rasterization, with a bounded deadline and explicit failures. Export includes the full scrolled canvas. The downloaded full-run PNG was visually inspected and contained the learning curve, complete confusion matrix and accuracy chart. |
| First opening Model Builder after publication showed an empty canvas. | Builder restores the existing project graph when mounting, then subscribes to changes. Pinned Research diagrams expose disabled generic generation/training/import controls. The four-node graph appeared after a fresh reload before first opening Builder. |

The classical-family target selection and unsupported-target diagnostics were also tightened. UI regeneration continues to require explicit Keep/Replace choices for edited files.

## Real browser coverage

| Area | Actions and outcomes |
| --- | --- |
| Entry/session navigation | Created a Research project through Projects; created/selected sessions; traversed all five stages; persisted configuration and session selection through reloads. **Load original tutorial** opened its specification without an AI request. |
| Provider sharing | Opened Settings from Research, inspected the existing compatible profile without printing its key, ran one live connection test, and used that same profile for extraction. |
| Sources | Real PDF.js parsing of the original main/textless PDFs; primary/reference roles and inclusion; exact extracted text inspection; rendered original PDF with evidence highlighting. Invalid PDF bytes were rejected per file, duplicate files were reused, and manually supplied text retained its manual-evidence label. |
| arXiv | Non-arXiv URL rejected. The real **Fetch arXiv** action downloaded and parsed explicit public version `1502.03167v1`; no AI analysis was requested for this additional paper. |
| Analysis/review | All five live Kimi stages passed: inventory, architecture, training, data and figures. Exact evidence and raw parameter candidates were inspected. Failed attempts produced bounded diagnostics/repair and budget enforcement. Cache reuse required zero requests. |
| Configuration | Invalid negative learning rate blocked Apply; SGD exposed its conditional momentum field; override/audit/evidence/reset controls were exercised. Applied values persisted and were recorded in actual runs. Source-conflict resolution has separate repeatable fixture tests. |
| Generated project | Target changes, compilation, explicit edited-file conflict decisions, saved files, Code navigation and static validation. A real Monaco configuration edit was accepted through **Review and apply edited config**, reflected in controls, and retained after reload. Malformed editor JSON produced a visible error while retaining the accepted specification. |
| Model Builder | Fresh reload followed by first opening Builder restored the pinned four-node graph and disabled generic code generation. |
| Complete data | Real Data Hub CSV import/version selection and immutable binding; direct JSON upload, malformed JSON rejection and retry; 120 complete rows retained through reload and later parameter regeneration. Full evaluation covered all 24 held-out rows. |
| Browser execution | Real TensorFlow.js CPU worker smoke/full classification, regression, CNN and residual-family smoke runs. Long-run cancellation persisted a cancelled status and did not publish fabricated completed results. |
| Native execution | Actual Jupyter kernel, CPU PyTorch smoke/full runs, segmented continuation, checkpoints and returned artifact checksums. Actual native scikit-learn logistic-regression smoke run. |
| Native recovery | Reload during an executing continuation; **Reconcile remote run** verified existing outputs without starting training; further segments completed the original frozen run. |
| Portability | Specification and run JSON downloads; ZIP with original PDFs and historical runs; real ZIP import restored runs and an original rendered source PDF. Invalid specification JSON did not create a session. Run JSON imports rejected a different specification and an attempt to overwrite completed measurements. |
| Results/Dashboard | Three ordinary rendered charts, complete confusion counts, source metrics, run configuration/checks, figure correction and inclusion. Chart edit/delete, reconciliation, deliberate restore, PNG download and visual inspection. Unsupported ablation remained unsupported rather than receiving invented measurements. |

The regression/CNN/residual/classical fixtures were explicitly labeled synthetic QA specifications. They are template/workflow checks, not extraction accuracy claims about a published paper. Likewise, the small full-data fixture establishes complete-data execution, not paper-equivalent benchmark accuracy.

## Measured run records

These run IDs remain inspectable in the isolated QA project's Research sessions:

| Run | Evidence |
| --- | --- |
| `run-74eaaa0d-3d92-47ad-aa4f-7730796366b8` | Browser classifier smoke, applied SGD configuration. |
| `run-0594fd21-b1c9-45be-9993-0fe0230223aa` | Real native PyTorch smoke. |
| `run-4e66d800-e162-4e80-83fb-d441dcab8c36` | Native full run: five epochs, 24 test rows, checkpoint/evaluation checks passed. |
| `run-f0d3f453-e0b4-4f3d-9ee5-0623dd040248` | Browser full run: five epochs, 24 test rows, checks passed. |
| `run-7f65a8b8-c29c-4a97-baac-330d459a2fd2` | Uploaded JSON binding retained across reload, then full evaluation. |
| `run-1b111245-6873-40aa-a889-7ae6027c48fc` | Browser regression: measured MSE/MAE and reload checks. |
| `run-62eb83aa-b308-4a81-8266-6a560e2c4346` | Browser CNN smoke. |
| `run-88be3760-55ed-4997-9dc6-577b7c04777c` | Browser residual classifier smoke. |
| `run-ed89c4b0-abc1-4ec9-8214-de43760db86b` | Actual native scikit-learn logistic-regression smoke. |
| `run-ad26346f-8969-448c-89eb-56c46ef3ea08` | Cancelled browser full run. |
| `run-66253049-ab24-492d-a8c3-294d2181a894` | Complete bound data survived subsequent parameter changes and regeneration. |
| `run-a4d1063a-6e6c-4184-a6e5-4b3b26f0c167` | Interrupted native continuation reconciled and finished: batch size **16**, five epochs and 24 test rows, while the editor had batch size **17**. All checks passed. |

Local artifacts remain under the ignored `.research-validation/` directory: `recovered-native-run.json`, `full-native-run.json`, `full-browser-run.json`, family run JSONs, exported ZIP/specification, `dashboard-retry.png`, `live-native-recovery.png`, `live-pinned-builder.png`, `live-code-config-roundtrip.png` and `live-arxiv.png`. The maintained CDP regression additionally produced `cdp-1791081535007/` with screenshots, a measured run manifest and Dashboard PNG. No credentials are included in these artifacts.

## Repeatable checks

Final repository suite: **2,902 passed, 95 skipped**, across **322 passing / 13 skipped test files**. Native tests were enabled with the isolated Python environment. The final Builder UI adjustment was followed by its real-browser regression, **12 passing Builder/compiler tests**, TypeScript and another successful production build. Focused Research/provider/CDP lint passed. The production build generated all 56 pages and passed the bundle-discipline check.

The repository's previously recorded lint debt remains; a clean repository-wide lint result is not claimed. Builder's three existing errors are outside the restoration/control changes. Research quota, exact evidence alignment, provider parsing, semantic canonicalization, concurrent figure restoration, native frozen continuation and bound-file retention all have focused regression coverage.

To repeat the paid-call-free CDP control regression, open a disposable QA project containing a completed Research run in the existing logged-in Chromium profile:

```powershell
$env:RESEARCH_QA_PROJECT = 'Research live QA 2026-10-04'
node scripts/research-cdp-driver.mjs scripts/research-cdp-regression.mjs
```

The driver defaults to CDP port 9222 and `http://localhost:3000/studio`. It uses the isolated Playwright module under `.research-validation/browser`; set `RESEARCH_PLAYWRIGHT_MODULE`, `RESEARCH_CDP_URL` or `RESEARCH_TEST_URL` to override. It does not close the user's browser. Its action toggles/restores figure inclusion, tests shared Settings navigation and run-import guards, reloads before opening Builder, renders measured charts and downloads a PNG. It does not call a provider or retrain a model. PNG appearance still requires visual inspection. The earlier isolated browser scripts cover tutorial generation and multi-PDF fixtures with mocked auth/provider responses and actual worker execution.

## Boundaries of this verification

- Live provider conformance was checked for the existing Kimi compatible profile only. Other providers, model discovery failures, paid pricing and a broad published-paper corpus are not certified by this test.
- Execution used CPU. GPU/WebGPU/CUDA, full image-folder transfer and large-data native transfers were not verified through this browser session. The native bridge's existing 1 MiB encoded snapshot bound still applies.
- The QA project used browser storage. Folder permission/quota failure, compensated publication and lock rejection have injected automated tests; a real OS folder-permission revocation was not exercised here.
- Scientific curve/metric edge cases and structural conflicts have automated fixture coverage. Every combination of datasets, operators, scheduler settings and malformed external files was not manually entered.
- Development hot reload needed recovery during intermediate edits. The final browser workflows and late-mounted Builder were verified from fresh reloads; exhaustive development hot-reload resilience is not claimed.
- Unsupported OCR, attention/custom operators, multi-paper synthesis and unavailable ablation measurements remain visible limits documented in `research.md`.

The temporary QA Python runtime was disconnected and stopped after testing. The original shared provider limit and profile were retained, and the browser was left open on the QA project's measured Research results.
