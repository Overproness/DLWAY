# Remote compute architecture and operations

DLWAY treats remote compute as one shared Python execution provider, not as a Kaggle-only branch in each feature. With no attachment, existing Pyodide/WASM execution remains unchanged.

## Provider spike (verified September 2026)

### Kaggle: supported in the web IDE

Kaggle documents an experimental Jupyter Server panel with both “Colab Compatible URL” and “VS Code Compatible URL” values. To connect:

1. Start a Kaggle notebook session and keep it running.
2. Open **Run → Kaggle Jupyter Server**.
3. Copy the **VS Code Compatible URL**, not the Colab-compatible value.
4. Sign in to DLWAY, open the **Where Python runs** menu (it says **Your own compute**), choose **Kaggle**, and paste the URL. Public providers use the authenticated relay.
5. Treat the URL as a credential. It expires when Kaggle ends the session, and detaching DLWAY does not stop the Kaggle session or its quota usage.

See [Kaggle Notebooks: Kaggle Jupyter Server](https://www.kaggle.com/docs/notebooks). Because Kaggle marks this feature experimental, its URL or behavior may change independently of DLWAY.

### Standard Jupyter: supported with prerequisites

Compatible servers need token/query authentication, the Kernels REST API, Contents API, and kernel WebSocket endpoint. DLWAY reuses the first running kernel; when none exists, it starts the configured `python3` kernelspec. There is no kernel picker yet. Project sync/save additionally requires a writable Contents API.

Password forms, cookie-only login, and provider-specific OAuth flows are not supported by the URL field. Public relay targets must use HTTPS and pass the server-side SSRF check. Direct browser targets must permit the DLWAY origin for both CORS and WebSockets; an HTTPS DLWAY page cannot connect to an untrusted/self-signed or mixed-content HTTP endpoint. Consult the [Jupyter Server REST API](https://jupyter-server.readthedocs.io/en/latest/developers/rest-api.html), [WebSocket protocol](https://jupyter-server.readthedocs.io/en/latest/developers/websocket-protocols.html), and [security guidance](https://jupyter-server.readthedocs.io/en/latest/operators/security.html).

Accepted input is a full HTTP(S) URL (including `?token=...`), a URL plus token override, or JSON containing `url`/`serverUrl`/`baseUrl` and optional `token`.

### Hosted Colab: not supported in the web IDE

Google's hosted Colab compute uses Google OAuth and runtime-proxy credentials rather than a pasteable standard Jupyter token. Do not paste a Colab notebook/runtime URL into DLWAY. Google's supported routes today are its [Colab VS Code extension](https://github.com/googlecolab/colab-vscode) and [`google-colab-cli`](https://github.com/googlecolab/google-colab-cli), whose `colab ssh` command tunnels SSH over WebSocket. A native Desktop integration is the appropriate follow-up; the web IDE does not imitate or scrape Google's authentication flow.

A user-controlled Jupyter server configured as a Colab local runtime is still a standard Jupyter connection and can work when it permits DLWAY's origin.

## What uses the attached kernel

All routed Python surfaces share one kernel, namespace, installed packages, working directory, and interrupt/restart lifecycle.

| Surface | Attached behavior |
|---|---|
| Editor `.py`, terminal Python/REPL, and pip | Remote Jupyter |
| Editor `.ipynb` Run | Code cells execute in order; output streams to the terminal |
| Copilot `run_python` | Remote Jupyter |
| PrepFlow | The graph is generated as native pandas/scikit-learn Python, executed remotely, and returned to the existing node previews/materialization flow |
| Pipeline Python code steps | Remote Jupyter |
| JavaScript/TypeScript and TensorFlow.js | Browser-only |
| Model Builder Train | User-selectable: browser TF.js, or native TensorFlow/scikit-learn Python on Jupyter |
| Fine-Tune: a LoRA run on a Hugging Face model | A background job on the kernel, watched from the browser; see below |

Model Builder and PrepFlow do not translate JavaScript source into Python. Their saved node graphs
are the shared intermediate representation: the browser target lowers a graph to JavaScript/TF.js,
while the Jupyter target lowers the same graph directly to Python libraries. Generated remote files
are visible in the Code Editor (`generated_model.py` or `generated/prepflow.py`) alongside
`requirements-remote.txt`. A generated script checks its imports and installs only missing packages
into the attached kernel before running.

Generated source files never contain the selected dataset or a browser/database access token.
DLWAY injects the current in-memory rows only into the transient execution request. A generated
Model Builder script run outside DLWAY can instead read `DLWAY_DATASET_PATH` (CSV, JSON, JSONL,
or Parquet); a generated PrepFlow script can read `DLWAY_PREPFLOW_INPUT` (a JSON map from source
node IDs to record arrays). Multi-input TensorFlow graphs consume consecutive flattened feature
ranges in graph-input order and validate every declared tensor shape before training.

This feature does not provide a remote shell, terminal session, filesystem browser, GPU provisioning or job scheduler. The one thing that runs on the kernel as a job of its own is Fine-Tune's LoRA run, described next; nothing else is recovered after a lost connection.

## A LoRA run as a background job

Fine-Tune → Hugging Face Hub → **Write a LoRA script** → **Run it on a kernel** starts a fine-tune that outlives a request, a tab and a kernel interrupt or restart. It works like this, and the code is in `lib/fineTune/kernel/`:

1. DLWAY sends the generated script (`finetune.py`), the rows as a CSV (`dataset.csv`) and a small launcher (`runner.py`) into `dlway-runs/ft-<id>/` of the kernel's working directory, in pieces of a few hundred KB through ordinary execute calls (up to 25 MB of data). Project sync is not used.
2. A short call starts `runner.py` as a process of its own (`start_new_session` on Linux; a new, detached process group on Windows), with its output going to `run.log`. The launcher installs only the packages the kernel lacks, then runs the script, and writes `exit.json` when it ends.
3. The script appends one JSON line at a time to `metrics.jsonl` (its stage, row counts, the most-common-class baseline, each logged step, each epoch's validation numbers, how it ended), and looks for a file named `STOP` after each step.
4. DLWAY looks at those files every three seconds with calls that take well under a second, folding the lines into what the screen shows. A look that finds the kernel busy with another request is skipped. Eight looks in a row that fail are reported as lost contact, not as a failed run.
5. **Stop** creates `STOP`; the script stops after its current step and keeps its best epoch. A run that is not training yet, or has not stopped 90 seconds later, is ended (`SIGTERM`, then `SIGKILL`, to its process group; `taskkill /T /F` on Windows).
6. When the script says it saved, the adapter's files come back in pieces of 384 KB, printed as base64 and put together in the browser (paced, since a relay answers a limited number of requests a minute and a server may drop output sent too fast; a lost piece is asked for again). They are kept in the project as an export bundle. An adapter over 300 MB is left on the kernel.
7. The project's record of the run says which folder it is in, so after a reload the screen lists it as running and **Reconnect** reads the files again from the start. **Remove from the kernel** deletes the folder.

What this has been checked against: a local Jupyter server (Linux), with a real small model (4 million parameters), including a stop, a reload with a reconnect, and a 40 MB transfer. It has not been checked against Kaggle or Colab; what a provider does with a process left running after the browser disconnects, and how long it keeps a session alive, are the provider's to decide, and a run lives only as long as that session does.

## Transport and trust boundary

- Public HTTPS servers use the authenticated DLWAY relay because browser CORS and WebSocket Origin checks commonly reject third-party web editors. The relay's URL input uses the shared SSRF guard; private, loopback, link-local, and cloud-metadata addresses are rejected.
- Local/private servers use a direct browser connection and must explicitly allow the DLWAY web origin.
- Connection values are persisted only in the current tab's `sessionStorage` and are removed by **Switch to your own compute**. In relay mode, the credential, code, synced files, and pulled content still pass through DLWAY's backend while requests are processed.
- A remote kernel can execute arbitrary code and access whatever its Jupyter account can access. Only connect trusted servers and treat copied connection URLs as secrets.

## Project files versus the remote filesystem

When **Sync project files** is on, a Python run uploads changed editor-buffer text and known local deletions to `.dlway/<sanitized-project-name>`, then changes the kernel working directory there. Upload happens when code runs, not when a file is saved. `.git` and `node_modules` are excluded. A run fails before execution when more than 300 file changes or 4 MB of changed text must be transferred.

Sync is incremental within the tab. Remote edits remain when the corresponding local buffer has not changed. Connecting, restarting, switching projects, or reloading the tab clears the in-memory hash cache, so the next run republishes current text; files deleted before that cache was established cannot be inferred and may remain remotely. Sanitized project names can collide, so users handling similarly named projects should choose distinct names.

The remote filesystem is provider-controlled and may be temporary or durable. DLWAY does not clean it up or shut it down.

**Save to project** is an explicit, one-file pull. Enter the exact text-file path from the Jupyter Contents root—files created from the synced working directory normally begin with `.dlway/<project-name>/`. There is no remote path browser. Pulling is limited to 4 MB, overwrites the selected project path without confirmation, and writes through to the opened project directory when disk access is available. Binary artifacts and directories require a future streamed artifact-transfer path.

## Disconnect, interrupt, and restart

- A dropped WebSocket/request reports the current run as disconnected and attempts to establish a usable kernel for the next run. Code is never retried automatically because it may already have produced side effects.
- Reconnect lists kernels and reuses the first available one, or starts `python3`; it does not guarantee the same in-memory state.
- Same-tab reload restores the session-scoped connection and attempts to reconnect. New tabs and later browser sessions do not inherit it.
- **Stop** interrupts the shared kernel and can also interrupt work started from the provider UI or another DLWAY surface.
- The shared kernel runs one DLWAY request at a time. Editor, Model Builder, PrepFlow, Copilot, and
  pipeline requests made while it is busy are rejected with a busy message instead of replacing
  the active run's interrupt handle.
- **Restart kernel** clears Python memory and the local sync cache, but does not delete remote files, uninstall packages, end the provider session, or release provider quota.
- **Switch to your own compute** detaches DLWAY and clears its session value. It does not shut down the remote kernel.
- A timeout or lost stream does not prove execution stopped; inspect provider state before rerunning side-effecting work. (A LoRA run's process is not tied to any stream: it is looked at again, not rerun.)

## Known limits

- Normal executions default to a 120-second stream; relayed requests are capped at 290 seconds by the route/deployment. Provider code may continue after the stream is lost. Long training should use provider-native jobs and checkpoints, or Fine-Tune's LoRA run, which is a job of its own on the kernel.
- Interactive `input()` is disabled.
- Streams, plain-text results, and PNG images are handled. Widgets, comms, HTML rendering, and other rich MIME output are not proxied.
- `.ipynb` Run executes code cells as a batch. Markdown and saved outputs are not changed, and execution results are not written back into notebook JSON.
- Remote syntax checking is deferred to execution instead of making network requests on every edit.
- PrepFlow image transforms that read browser-private `archive://` or OPFS media references stay on
  the browser runtime; a hosted kernel cannot dereference those URLs. The remote runner refuses such
  a graph with an explicit list of affected transforms. Other PrepFlow steps—including tabular
  cleaning/encoding/scaling, joins, text features, imbalance sampling, audio arrays, assertions, and
  custom Python—use the generated Python path.
- Model Builder also refuses `media_ref` image manifests on the remote path until a remote-file
  bridge exists. Image models can train remotely when PrepFlow has already materialized the input as
  flattened numeric features matching the declared tensor shape; browser image manifests continue
  to use the TF.js path, which can decode browser-owned files.

## Deployment checklist

The relay requires authenticated API access, outbound HTTPS and WSS, streaming responses, the Node `ws` package, SSRF/DNS protections, and a platform request duration compatible with `maxDuration = 300`. Keep the per-user relay rate limit enabled. Manual acceptance should cover Kaggle, a direct local Jupyter server, a public relay server, expired URLs, reconnect/restart/interrupt, sync on/off and limits, tab reload, pull overwrite, and browser fallback.
