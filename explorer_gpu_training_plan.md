# Explorer: Python frameworks and training on the dedicated GPU

**Status:** Deferred on 9 October 2026. DLWAY stays a no-install tool; [trust_and_gpu_plan.md](trust_and_gpu_plan.md) comes first. This plan remains the route to full PyTorch and TensorFlow if that is wanted later. No application code is changed by this document.

**Written:** 9 October 2026.

**Asked for:** let people write models in Python with PyTorch and TensorFlow, not only TensorFlow.js; train on the computer's dedicated GPU by default, without anyone forcing the browser onto that GPU in a GPU control panel; overhaul the Explorer (the Code editor) around this.

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [What the platform allows](#3-what-the-platform-allows) · [Options](#4-options-considered) · [Design](#5-design) · [Phases](#6-phases) · [Testing](#7-testing) · [Risks](#8-risks) · [Decisions needed](#9-decisions-needed) · [Out of scope](#10-out-of-scope) · [Sources](#11-sources)

## 1. Summary

**A web page cannot do this by itself.** Two limits are outside our control:

1. **Chrome and Edge on Windows ignore a page's GPU request.** They run all GPU work on the one adapter Windows gives the browser, which on a laptop is usually the integrated GPU. `tfjs-worker.js` already asks WebGPU for `powerPreference: "high-performance"`, and Chrome documents that this has no effect on Windows. The only switches are the Windows per-app graphics setting and `chrome://flags/#force-high-performance-gpu`. A website can change neither.
2. **PyTorch and TensorFlow are native libraries.** They need CUDA or ROCm. Pyodide cannot load them, and no browser API reaches CUDA.

**The way through is a small local companion, installed once: "DLWAY Runtime"** (working name). It runs on the user's machine and listens only on `127.0.0.1`. The Studio page talks to it directly, so code and data never pass through DLWAY's server. Once it is installed:

- **Python runs natively with real PyTorch, TensorFlow and Keras, and training lands on the dedicated GPU by default.** A CUDA program always runs on the NVIDIA card. The Windows graphics preference only chooses the adapter for drawing APIs (Direct3D, OpenGL, Vulkan), so no control panel is involved.
- **The correct GPU build of PyTorch is chosen automatically.** On this laptop, `uv pip install torch --torch-backend=auto` read the NVIDIA driver (592.82) and chose `torch 2.14.1+cu132`. The `torch` already installed here is `2.7.1+cpu`, which is what a plain `pip install torch` gives on Windows: CPU only. That is the trap users fall into today.
- **The browser's own TF.js training can move to the dedicated GPU with one click.** The runtime writes the same per-user Windows setting that the Graphics settings page writes, then asks for a browser restart. `scripts/set-browser-gpu-preference.ps1` already does this for developers; on this laptop `chrome.exe` and `msedge.exe` were set that way by hand.

**Without the runtime, nothing is lost.** TF.js and Pyodide stay as the zero-install default. When training is on the integrated GPU, the Explorer says so and offers the two manual fixes.

**The runtime is built on Jupyter Server plus a DLWAY extension, not on a new server.** The Studio already speaks Jupyter's protocol (the attached-kernel feature). Jupyter Server brings token authentication, origin and host checks, kernels and terminals. The extension adds what Jupyter lacks: GPU discovery, managed environments, background training runs that survive a closed tab, dataset transfer, run outputs and GPU telemetry.

**The Explorer becomes a front end for whichever computer runs the code**, instead of a browser with a simulated terminal:

- a compute switch (*This browser* / *This computer · RTX 3050 6 GB* / *Jupyter server*);
- a Runs panel with live loss and GPU charts;
- environment and package management;
- a real terminal while the runtime is connected;
- PyTorch and Keras templates;
- a small `dlway` Python package that mirrors the worker's JavaScript `dlway.*` helpers (metrics, checkpoints, saving models, datasets).

**The Model Builder gets the same target.** *This computer (GPU)* trains the graph natively, and its memory check uses the GPU's real memory instead of today's assumption.

## 2. Where we are

| Area | Today | Code |
| --- | --- | --- |
| Explorer runtimes | A TF.js worker (WebGPU → WebGL → WASM → CPU), a Pyodide worker and a JS sandbox. The terminal is simulated: `node`, `python`, `pip`, `npm`, `ls` and `cat` are parsed in JavaScript. | [CodeEditor.tsx](components/studio/CodeEditor.tsx) (6,170 lines), [use-tfjs.tsx](hooks/use-tfjs.tsx), [use-pyodide.tsx](hooks/use-pyodide.tsx), [tfjs-worker.js](public/tfjs-worker.js) |
| Choice of GPU | The worker asks WebGPU for the high-performance adapter, which Windows Chrome ignores. [use-gpu-adapter.ts](hooks/use-gpu-adapter.ts) labels the adapter "Integrated GPU ⚠", and its warning tells the user to change OS or driver settings. A developer script writes the Windows setting for installed browsers. | [set-browser-gpu-preference.ps1](scripts/set-browser-gpu-preference.ps1) |
| Python | Pyodide 0.26.4: CPU, WebAssembly, no PyTorch or TensorFlow. Or an attached Jupyter kernel from a pasted URL and token: direct for local hosts, relayed through DLWAY's server for public ones. One kernel serves the editor, Copilot, PrepFlow and pipeline code steps. | [use-python-runtime.tsx](hooks/use-python-runtime.tsx), [remoteRuntimeStore.ts](lib/runtime/remoteRuntimeStore.ts), [lib/runtime/jupyter/](lib/runtime/jupyter), [route.ts](app/api/studio/runtime/jupyter/route.ts) |
| Limits of the attached kernel | [remote-compute.md](docs/remote-compute.md) says it has no terminal, no file browser, no GPU provisioning, no job scheduler and no background-run recovery. Sync is text only, at most 4 MB and 300 files per run. A dataset is written into the executed code as JSON (`hubData = json.loads(…)`). | same |
| Model Builder | Two targets: browser TF.js, or "Jupyter · Python", which generates `tensorflow` Keras or scikit-learn code. **On a Windows kernel that Keras code trains on the CPU**, because TensorFlow has had no native Windows GPU support since 2.10. `generatePyTorchCode` exists but nothing calls it. The memory check assumes a budget for the browser and asks the user to type one for a kernel. | [pythonCodeGenerator.ts](components/studio/builder/pythonCodeGenerator.ts), [codeGenerator.ts](components/studio/builder/codeGenerator.ts), [memoryBudget.ts](components/studio/builder/memoryBudget.ts) |
| Run plumbing | The editor owns the runners. Other views start runs and watch them through `runConsole` (`runGeneratedCode`, `beginRun`, `reportRunMetrics`). The TF.js lease keeps pipeline training and interactive runs apart. | [runConsole.ts](lib/studio/runConsole.ts), [tfjsLease.ts](lib/runtime/tfjsLease.ts) |
| Large datasets | Tables over 1,000,000 rows are left out of the flat registry, so the Explorer and Model Builder cannot pick them. | `LEGACY_INLINE_MAX_ROWS` in [toLegacyDataSource.ts](lib/dataHub/model/toLegacyDataSource.ts) |
| Content Security Policy | `connect-src` already allows `http://127.0.0.1:*` and `ws://127.0.0.1:*` for local Jupyter. No change is needed. | [proxy.ts](proxy.ts) |
| This laptop | NVIDIA GeForce RTX 3050 6 GB Laptop GPU and Intel UHD Graphics; NVIDIA driver 592.82; Chrome 154, Edge 153; Python 3.11.9 with `torch 2.7.1+cpu`; 13 GB free on C:, 36 GB on D:. | |
| Desktop app | The README lists a separate Tauri Desktop IDE with native PyTorch and CUDA, in development. `../vscodium-rust` has `pytorch_detect`, `pytorch_install` and `pytorch_verify`, including AMD's ROCm 7.2.1 wheels for Windows. You put desktop work off until later. This plan does not depend on it, but the runtime is designed so the desktop app can host the same service. | `../vscodium-rust/src-tauri/src/application/commands/pytorch.rs` |

## 3. What the platform allows

Checked on 9 October 2026.

| Question | Answer | What it means here |
| --- | --- | --- |
| Can a page choose the dedicated GPU on Windows? | No. Chrome uses the adapter already allocated to the browser, which on laptops is generally the integrated GPU, and `powerPreference` has no effect. Chrome does not use two adapters at once. The documented fixes are `chrome://flags/#force-high-performance-gpu` or Windows Settings → System → Display → Graphics. Chrome lists this under "Windows-specific limitations". | The page can detect the problem and explain it. Changing it needs something outside the page. |
| Can a page run PyTorch or TensorFlow? | No. They are native CUDA/ROCm libraries, and Pyodide does not ship them. | A native process is needed. |
| Does CUDA on a laptop need the Windows graphics setting? | No. That setting picks the adapter for Direct3D, OpenGL and Vulkan; CUDA talks to the NVIDIA card through its own driver. | Native training uses the dedicated GPU by default. |
| Can an HTTPS page talk to a program on `127.0.0.1`? | Yes, after a one-time browser permission. Chrome 142+ asks before a public site reaches local addresses. Since Chrome 145 (10 Feb 2026) reaching the user's own machine is a separate permission, `loopback-network` ("Apps on device" in site settings). Since Chrome 147 WebSockets are covered too, and Chrome 154 added `targetAddressSpace` to the WebSocket constructor. Chrome 156 (20 Oct 2026) removes the enterprise opt-out. Firefox asks as well: from version 149 for strict tracking protection, rolling out to everyone from 151. `navigator.permissions.query({ name: "loopback-network" })` reports the state without prompting. | It works after one prompt. **The Studio must never probe `127.0.0.1` on its own:** everyone without the runtime would get a puzzling permission prompt. It probes only after pairing or a click on Connect, and explains the prompt first. |
| Can the right PyTorch build be picked automatically? | Yes. uv's `--torch-backend=auto` reads the installed driver and picks the PyTorch index (CUDA, ROCm or Intel XPU), or the CPU build when there is no GPU. Verified on this laptop: `torch==2.14.1+cu132`. AMD on Windows is the exception: AMD publishes its own wheels (ROCm 7.2.1, Python 3.12), which uv does not handle yet; the desktop repo already has their URLs. Intel GPUs on Windows have PyTorch XPU wheels (2.7+). Apple Silicon's default wheels include MPS. | One automatic install path, plus a small table for AMD on Windows. |
| TensorFlow on a Windows GPU? | TensorFlow 2.10 was the last release with native Windows GPU support; newer releases use the GPU only under WSL2. Keras 3 can run on a PyTorch backend (`KERAS_BACKEND=torch`). | On Windows, Keras code defaults to Keras 3 on PyTorch, which reaches CUDA natively (to be confirmed in P0). `import tensorflow` code runs on the CPU natively, or on the GPU through WSL2 in a later phase. On Linux, TensorFlow uses the GPU natively. |
| Jupyter Server security | Tokens may arrive in the `Authorization` header or as `?token=` (needed for WebSockets). In jupyter-server 1.12.0–2.17.0, `allow_origin_pat` only matches the start of the Origin (PYSEC-2026-3472). | Patterns are always anchored (`^…$`), the version is pinned past the fix, and DLWAY's handlers check the Origin again. |

## 4. Options considered

| Option | Dedicated GPU by default | PyTorch / TensorFlow | Install | Verdict |
| --- | --- | --- | --- | --- |
| Browser only: TF.js and WebGPU, better messages | No on Windows | No | None | Stays as the zero-install default. Not a solution. |
| Guide users through the Chrome flag or the Windows setting | After manual steps | No | None | Stays as the fallback when the runtime is not installed. |
| Remote Jupyter (exists today) | Their GPU, not the user's | Yes | Paste a URL and token | Stays. Not local. |
| **DLWAY Runtime: a local companion on `127.0.0.1`, Jupyter Server plus a DLWAY extension** | **Yes** (CUDA, ROCm, XPU, MPS), plus one click for the browser's TF.js | **Yes** | One command, once (a signed installer later) | **Recommended.** |
| The same companion on a custom server (FastAPI or aiohttp) | Yes | Yes | Same | Possible, but it re-implements authentication, origin checks, kernels and terminals that Jupyter Server already has and that the Studio already speaks. |
| Browser extension with native messaging | Yes | Yes | An extension and a native host, per browser | More friction and browser-specific. |
| Desktop app hosting the Studio (Tauri or Electron) | Yes: a desktop shell can start its embedded Chromium on the high-performance GPU | Yes | A full application | You deferred desktop work. The runtime is designed so the desktop app can embed it later. |
| A tunnel through DLWAY's server (like VS Code tunnels) | Yes | Yes | Install plus account | Vercel functions cannot hold long-lived sockets. It would add cost and latency, and every run would leave the machine, which breaks the local-first rule. Not now. |

## 5. Design

```
Browser tab (Studio, HTTPS)                         User's computer
┌──────────────────────────────┐   127.0.0.1:47823   ┌──────────────────────────────────────┐
│ Explorer · Model Builder     │  HTTP + WebSocket   │ DLWAY Runtime (Jupyter Server)       │
│  ├ This browser: TF.js,      │ ◄─────────────────► │  ├ /api/kernels, /api/terminals       │
│  │   Pyodide (fallback)      │  token + Origin     │  └ /dlway/v1: info, envs, runs,       │
│  ├ This computer ────────────┼─ check + browser    │      blobs, outputs, telemetry,       │
│  └ Jupyter server (remote)   │  permission prompt  │      browser-gpu                      │
└──────────────────────────────┘                     │ envs/pytorch  → python ─► CUDA → RTX  │
                                                     │ workspaces/<project>/runs/<id>/…      │
                                                     └──────────────────────────────────────┘
```

### 5.1 The runtime

**Package.** A Python package, `dlway-runtime`, in a new top-level `runtime/` folder, installed as a uv tool. uv gives the tool its own isolated Python and downloads one if the machine has none. The process is Jupyter Server with the `dlway_runtime` server extension and no JupyterLab interface.

**Install, once.** On Windows the user runs `powershell -ExecutionPolicy ByPass -c "irm https://<dlway>/runtime/install.ps1 | iex"`; on macOS and Linux, `curl -LsSf https://<dlway>/runtime/install.sh | sh`. The script:

1. installs uv if it is missing, using Astral's per-user installer;
2. runs `uv tool install dlway-runtime`;
3. runs `dlway-runtime setup`, which picks the data folder, registers per-user autostart and pairs with the browser.

No administrator rights are needed. The PyTorch environment is installed afterwards from the Studio, so the user sees its size and progress.

**Where things live.** `DLWAY_HOME` defaults to `%LOCALAPPDATA%\DLWAY\Runtime`, `~/.local/share/dlway/runtime` or `~/Library/Application Support/DLWAY/Runtime`. Setup offers another drive when space is short: a CUDA environment takes 5–7 GB, and this laptop has 13 GB free on C:.

| Path | Contents |
| --- | --- |
| `config.json` | Port, allowed origins, settings |
| `envs/<name>/` | Managed Python environments |
| `workspaces/<projectId>/` | Project files synced from the Studio, plus `.dlway/runs/<runId>/` (log, `metrics.jsonl`, figures, outputs) |
| `blobs/<contentHash>` | Datasets, addressed by the same hash as OPFS blobs (`sha256-…`, or `mrkl-…` over 8 MB chunks) |
| `cache/uv` | uv's shared download cache |

**Network and security.**

- Binds `127.0.0.1` and `::1` only, on a fixed default port (proposed 47823, falling back to the next two). Never the LAN unless a flag says so.
- Token: 256 random bits created at setup. HTTP requests send `Authorization: token …`; WebSockets, which cannot carry headers, send `?token=`.
- Origins: an exact allowlist (the production origin, plus `http://localhost:3000` in development) with anchored patterns. DLWAY's handlers check the Origin again.
- Host header: must be `127.0.0.1` or `localhost` (Jupyter's `allow_remote_access=False`). This blocks DNS rebinding.
- Terminals stay off until the user turns them on in the Studio.
- Kernels and runs execute arbitrary code by design. That is the same trust model as an attached kernel today, and the Studio says so where the runtime is connected.
- No telemetry and no outbound traffic except downloads the user starts (PyPI, `download.pytorch.org`, `repo.radeon.com`).

**Pairing (getting the token into the browser without copy and paste).**

1. Setup ends by opening `https://<dlway>/studio/explorer#runtime=<port>.<token>` in the default browser. A URL fragment never reaches DLWAY's server. The Studio stores the pairing for this device in IndexedDB and clears it from the address bar.
2. For another browser, or later: the Studio's *Connect this computer* calls `POST /dlway/v1/pair` (no token; the Origin is checked). The runtime shows a native confirmation, "Allow DLWAY in Chrome to run code and use the GPU on this computer?", with a six-digit code that the Studio also shows. Allow returns the token. Without a display (a Linux server), the code is printed in the terminal and typed into the Studio.
3. `dlway-runtime pair` prints a fresh link at any time. `dlway-runtime unpair` rotates the token.

**Endpoints.** These are added by the extension under `/dlway/v1`. All need the token except `ping` and `pair`.

| Endpoint | Purpose |
| --- | --- |
| `GET ping` | Name and version; whether pairing is needed. No secrets. |
| `GET info` | OS, CPU, RAM, free disk; GPUs (vendor, name, memory, driver, CUDA/ROCm version, compute capability) and which one is best; whether WSL2 is available; the browsers installed and their GPU setting. |
| `GET/POST envs` | List, create or repair an environment from a profile. Install progress is streamed. |
| `POST envs/{id}/packages` | Install or remove packages with uv. |
| `PUT workspaces/{project}/files` | Incremental sync by hash manifest, with deletions. No 4 MB / 300-file cap beyond a sane limit. |
| `PUT blobs/{hash}` | Streamed dataset upload. The runtime re-hashes it and refuses a mismatch. |
| `POST runs` | Start a run: environment, entry file and arguments, datasets, GPU. Returns a run id. |
| `GET runs`, `GET runs/{id}` | List runs and their status. Lets the Studio re-attach after a reload. |
| `WS runs/{id}/stream` | Log lines, structured metrics, status and GPU telemetry, resumable from a cursor. |
| `POST runs/{id}/stop` | Ctrl+C first, then the whole process tree is killed after a grace period. |
| `GET runs/{id}/outputs[/path]` | List or download the files a run wrote. |
| `GET gpu/telemetry` | Live utilisation, memory, temperature and power (NVML or `nvidia-smi`; `rocm-smi`; `xpu-smi`). |
| `POST system/browser-gpu` | Windows only: set or revert "High performance" for the browser the Studio names. Returns "restart needed". |

Jupyter Server's own `/api/kernels` gives a kernel per environment (for the REPL and notebooks), and `/api/terminals` gives terminals once the user turns them on.

**Environments.**

| Profile | Contents | Device |
| --- | --- | --- |
| `pytorch` (default) | `torch`, `torchvision`, `torchaudio` through `--torch-backend=auto` (AMD's wheels on Windows); numpy, pandas, pyarrow, scikit-learn, matplotlib, ipykernel; the `dlway` package | CUDA, ROCm, XPU, MPS or CPU |
| `keras` | Keras 3 inside the `pytorch` environment, with `KERAS_BACKEND=torch` | Same as `pytorch` |
| `tensorflow` | Linux: `tensorflow[and-cuda]`. macOS: `tensorflow-metal`. Windows: CPU natively, GPU through a WSL2 environment (P5). | Depends on the OS |
| `project` | The project's `requirements.txt` or `pyproject.toml` on top of a base profile | Inherited |

Before installing, the runtime checks free disk space (at least 8 GB for a CUDA profile) and whether the driver is new enough for any CUDA build; if it is not, the message links to the driver download. After installing, `dlway-runtime doctor` runs a short matrix multiply on the GPU and reports the device and its speed against the CPU.

**Runs, the job model.**

- Each run is a child process, `envs/<name>/python -u <entry> <args>`, started in the project's workspace in its own process group (a job object on Windows).
- It gets these environment variables: `DLWAY_RUN_ID`, `DLWAY_RUN_DIR`, `DLWAY_DATASETS` (JSON, name → path), `DLWAY_DATASET_PATH` (the selected dataset; the Model Builder's generated scripts already read it), `PYTHONUNBUFFERED=1`, `PYTHONIOENCODING=utf-8`, `CUDA_VISIBLE_DEVICES` for the chosen GPU, `KERAS_BACKEND`, and `MPLBACKEND=Agg` (figures are saved and streamed instead of opening a window).
- Output goes to `log.txt`. Metrics come from the `dlway` package into `metrics.jsonl`; for scripts that only print, the existing `epochsFromLog` rules read Keras-style lines.
- Runs outlive the tab. On load the Studio re-attaches and shows whatever finished in the meantime.
- One GPU-heavy run per GPU at a time; later runs wait in a queue. This is the same idea as the TF.js lease, and the lease learns about runtime runs, so a browser on the same GPU does not fight a native run for memory.
- Stop sends an interrupt, waits, then kills the process tree. *Resume from last checkpoint* uses `dlway.checkpoint`.

**The `dlway` Python package.** It is installed into every environment and mirrors the worker's JavaScript `dlway` object. Outside DLWAY it still works (it prints and writes files), so scripts stay portable.

| Call | What it does |
| --- | --- |
| `dlway.device()` | Returns the best torch device (`cuda`, `mps`, `xpu` or `cpu`) and prints which GPU it is |
| `dlway.dataset(name=None)` | Returns a pandas DataFrame, or a path, for a dataset sent with the run |
| `dlway.log(step=None, **metrics)`, `dlway.report_epoch(epoch, total, loss=…, val_loss=…, accuracy=…)` | Metrics; epochs map onto `runConsole`'s `RunEpoch` |
| `dlway.checkpoint(model, name, epoch, …)`, `dlway.save_model(model, name)` | PyTorch `state_dict` as safetensors, Keras `.keras`, scikit-learn joblib, plus a manifest the model registry reads |
| `dlway.keras_callback()`, `dlway.lightning_logger()` | Adapters for the common training loops |

**The browser GPU switch (Windows).**

- The Studio reads the browser's WebGPU adapter and the runtime's GPU list, and can say: "This browser trains on Intel UHD Graphics. This computer also has an NVIDIA GeForce RTX 3050."
- *Use the NVIDIA GPU for this browser* makes the runtime write `HKCU\Software\Microsoft\DirectX\UserGpuPreferences\<browser exe> = "GpuPreference=2;"`. That is a per-user, reversible value, the same one the Windows Graphics page writes. The Studio then asks the user to restart the browser.
- A Revert button sits next to it, with a note that a browser on the dedicated GPU uses more battery.
- Without the runtime, the Studio shows the two manual routes. It gives a copy button for `chrome://flags/#force-high-performance-gpu` (pages cannot open `chrome://` links) and the Settings path.

### 5.2 Studio plumbing

- **`lib/runtime/local/`** holds the client (ping, info, pair, environments, runs, blobs, stream) and a zustand store shaped like `remoteRuntimeStore`.
  - The Studio never contacts `127.0.0.1` unless the device has a saved pairing or the user clicked Connect. It checks `navigator.permissions.query({ name: "loopback-network" })` first and explains the browser's prompt before it appears. If the permission is denied, it shows how to allow it again in site settings.
  - While the Explorer or Model Builder is visible, it pings every 15 seconds. States: not installed, not running, needs permission, connected, busy, error.
- **Routing.** `usePythonRuntime` gains a third target. An attached Jupyter kernel still wins when the user chose one; otherwise a paired, running runtime; otherwise Pyodide. The choice is per project and always visible.
- **Datasets go as files, not as JSON pasted into code.** The Studio uploads the dataset version's blob by content hash, once; later runs reuse it. This also brings tables over 1,000,000 rows within reach. The `hubData` preamble stays for Pyodide and remote kernels.
- **Outputs and models.** Run outputs appear in the Runs panel. *Keep model* registers a `modelArtifact` with `metadata.storage: "runtime"` (a path on the runtime), so Deployment and Fine-Tune list it next to browser and disk models. *Copy into project* downloads it into the project folder or OPFS.

### 5.3 The Explorer overhaul

Following your redesign workflow (learn the functionality first, design the screens from scratch on the shared kit), the new Explorer is organised around *where code runs*:

1. **Compute switch** in the Explorer header: *This browser (TF.js · Intel UHD)*, *This computer (RTX 3050 · 6 GB · CUDA 13.2)*, *Jupyter (Kaggle)*, with a status dot. It opens the Compute panel, which replaces today's Remote runtime dialog.
2. **Compute panel.** *This computer*: install steps for the user's OS, pairing, GPUs, environments with install progress, disk use, the browser GPU switch. *Jupyter servers*: today's dialog. *This browser*: the backend in use, the adapter, and the fix.
3. **Run configurations**: entry file, arguments, environment, datasets to send, GPU. *Run* starts a background run; *Run in console* uses a kernel. Python files default to *This computer* once it is paired.
4. **Runs panel** in the dock: a list with status, duration and device; the live log; loss and accuracy charts (reusing `RunChart`); GPU utilisation and memory; figures; outputs; Stop, Resume and Keep model. It re-attaches after a reload.
5. **A real terminal** (xterm.js over Jupyter terminals) while the runtime is connected. The simulated terminal stays for browser mode.
6. **Packages** per environment: install and remove, a "GPU build" badge on torch, and sync with `requirements.txt`.
7. **Templates**: a PyTorch image classifier (torchvision MNIST or CIFAR-10), PyTorch on a DLWAY table, Keras 3 on the PyTorch backend, and a Hugging Face LoRA fine-tune (see [D9](#9-decisions-needed)). The TF.js template stays, labelled *Browser*.
8. **`CodeEditor.tsx` is split** as part of the work: runtimes, terminal, runs and the file tree become separate modules. At 6,170 lines it cannot absorb this change safely.

### 5.4 Model Builder

- A third target, *This computer (GPU)*. Neural graphs lower to PyTorch: `generatePyTorchCode` is revived and brought to the coverage of the Keras and TF.js generators, or Keras 3 on the PyTorch backend serves as a stop-gap ([D6](#9-decisions-needed)). Classical graphs keep the scikit-learn generator.
- Runs go through `runConsole` with a new runner, `local`; epochs come from `dlway` metrics.
- The memory check uses the GPU's real memory from the runtime instead of an assumption.
- Kept models are registered with `storage: "runtime"`.
- Pipelines' Train step can target the runtime later (P5), under the same one-run-per-GPU rule.

## 6. Phases

Each phase ends with unit tests and a check in a real browser on this laptop, as the other modules do.

**P0 — Spike on this laptop.** Goal: answer every open question before building.

- A runtime skeleton: Jupyter Server and an extension stub, pairing through the URL fragment, Origin, token and Host checks.
- A uv `--torch-backend=auto` CUDA environment on D: (about 3 GB to download).
- A short MNIST-sized run on the RTX 3050 with metrics streamed into a bare Studio panel.
- Keras 3 with `KERAS_BACKEND=torch` on CUDA natively on Windows.
- The browser GPU switch, checking that the WebGPU adapter changes after a restart.
- The permission prompt seen from an HTTPS origin (a Vercel preview).
- Safari's behaviour with a local HTTP server.

Exit: numbers and screenshots, and a go or no-go on Jupyter Server as the base.

**P1 — Runtime MVP.**

- The CLI: `setup`, `start`, `stop`, `status`, `pair`, `doctor`, `uninstall`.
- Per-user autostart with no console window: a Startup entry on Windows, a LaunchAgent on macOS, a `systemd --user` unit on Linux.
- Environments: the `pytorch` profile and project requirements.
- Runs, streaming, stop and outputs; blobs; info and telemetry; the browser GPU switch; the `dlway` package.
- A pytest suite that includes security cases: wrong origin, no token, wrong host, path traversal in workspaces and outputs, upload hash mismatch, no orphaned processes after stop.

**P2 — Explorer integration.**

- The local client and store.
- The compute switch and Compute panel.
- Routing for `.py`, `.ipynb`, the REPL and `pip`.
- The Runs panel with charts and GPU telemetry, templates, outputs into the model registry, and dataset upload.
- The new parts are built as standalone components on the shared kit, so P4 can place them.

**P3 — Model Builder.** The *This computer* target, the PyTorch generator, the real memory budget and kept models.

**P4 — Explorer redesign.** New screens from scratch, the real terminal, the split of `CodeEditor.tsx`, and the docs (`docs/remote-compute.md` becomes `docs/compute.md`).

**P5 — Breadth and distribution.**

- A signed Windows installer (MSIX or MSI), a macOS package and Linux packages.
- AMD-on-Windows wheels, Intel XPU, and TensorFlow on the GPU through WSL2.
- Pipeline steps on the runtime.
- The Desktop IDE embedding the runtime.
- Self-update.

## 7. Testing

- **Python (pytest).** The extension's handlers: the authentication, origin and host matrix, path traversal, the run lifecycle including killing the process tree on Windows. Environment profiles resolved with `--dry-run` against fixture GPUs from each vendor.
- **TypeScript (vitest).** The client, the store and the discovery rules (above all: no probe without pairing or a click), routing, metrics parsing, and golden files for the `dlway` package's protocol.
- **Live (opt-in, like `__tests__/live`).** The real runtime with CUDA on this laptop: the same small model timed on the GPU and on the CPU, non-zero GPU telemetry, and no orphaned `python.exe` after stopping mid-epoch.
- **Browser.** The existing CDP harness against the dev server. That is loopback to loopback, so no permission prompt appears. One manual pass from an HTTPS preview covers the prompt.

## 8. Risks

- **One install step remains.** It is unavoidable on Windows. A one-line installer and clear guidance in the Studio keep it small; a signed installer comes in P5. Managed or corporate machines may block local-network permissions or scripts.
- **Disk and bandwidth.** A CUDA environment is 5–7 GB. The Studio shows the size before downloading and lets the user choose the drive.
- **A local code-execution endpoint is a target.** Mitigations: loopback only, a token, an anchored origin allowlist, the Host check, the browser's own prompt, a pinned Jupyter Server version, and a short published threat model. Cross-site scripting on the DLWAY origin would amount to code execution on paired machines, so the strict nonce-based `script-src` must stay.
- **Browsers.** Chromium browsers and Firefox prompt and then work. Safari is checked in P0 and may get a "use Chrome, Edge or Firefox" note, as other Chromium-first features already do.
- **Old drivers.** The automatic backend falls back to an older CUDA build or the CPU, and `doctor` tells the user.
- **Battery.** A browser on the dedicated GPU drains a laptop faster. The switch is opt-in and reversible.
- **Python on the machine.** The user's own Python is never touched; the runtime's environments are isolated.
- **Index churn.** uv tracks PyTorch's index names. The AMD-on-Windows table must be updated by hand.

## 9. Decisions needed

| # | Decision | Recommendation |
| --- | --- | --- |
| D1 | Accept a one-time local install as the way to reach the dedicated GPU and native PyTorch/TensorFlow. On Windows no browser-only route exists. | Yes |
| D2 | Base the runtime on Jupyter Server plus an extension, or on a custom server | Jupyter Server |
| D3 | First distribution: a one-line script plus `uv tool install dlway-runtime` from PyPI (or as a wheel served from the DLWAY site); or a signed installer now (needs a code-signing certificate) | Script and uv first, signed installer in P5 |
| D4 | Let the runtime set the Windows per-app GPU preference for the user's browser, on a click | Yes, opt-in and reversible |
| D5 | Windows TensorFlow: Keras 3 on PyTorch natively by default; real TensorFlow on the GPU through WSL2 later | Yes |
| D6 | Model Builder's GPU target: a native PyTorch generator (more work) or Keras 3 on PyTorch (less work) | Keras 3 first, PyTorch generator in P3 |
| D7 | Name and default port: "DLWAY Runtime", 47823 | Your call |
| D8 | Explorer redesign: a full redesign (P4) or new panels inside today's layout | Full redesign after P2 |
| D9 | Your earlier held items that this plan touches. It does not decide them. (1) Fine-Tune phase 5, LoRA on an attached kernel: the runtime is a natural home for it, and the LoRA template waits for you. (2) Fine-Tune I5 / phase 4. (3) A storage cap for kept models: runtime models add to that question. (4) The Model Builder's unshuffled last-20% validation split: generated PyTorch and Keras scripts would inherit it, so it is worth settling before P3. | Your call |

## 10. Out of scope

- Using another device's GPU through DLWAY (a phone or tablet driving a home PC). That needs a tunnel or relay ([§4](#4-options-considered)).
- Multi-GPU and distributed training. The runtime picks one GPU per run.
- Cloud GPUs. The attached-Jupyter feature (Kaggle and others) stays as it is.
- TensorBoard event files and experiment-tracker integrations (MLflow, Weights & Biases), as later additions to the Runs panel.
- Running Explorer JavaScript or TypeScript on the runtime. TF.js stays a browser runtime.

## 11. Sources

- Chrome, [WebGPU: Troubleshooting tips and fixes](https://developer.chrome.com/docs/web-platform/webgpu/troubleshooting-tips) ("Windows-specific limitations"), and [Chromium issue 40268366](https://issues.chromium.org/issues/40268366), "WebGPU powerPreference option ignored".
- Chrome, [New permission prompt for Local Network Access](https://developer.chrome.com/blog/local-network-access); release notes for [Chrome 145](https://developer.chrome.com/release-notes/145) (the `local-network` / `loopback-network` split), [Chrome 154](https://developer.chrome.com/release-notes/154) (`targetAddressSpace` for WebSocket) and [Chrome 156](https://chromestatus.com/release-notes/156) (opt-out removed; WebSockets covered since 147).
- MDN, [Local network access](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Local_network_access) (`permissions.query` for `local-network` and `loopback-network`).
- Mozilla, [Control personal device and local network permissions in Firefox](https://support.mozilla.org/en-US/kb/control-personal-device-local-network-permissions-firefox).
- uv's `--torch-backend`: [How to install PyTorch with uv](https://pydevtools.com/handbook/how-to/how-to-install-pytorch-with-uv/) and [uv issue 21471](https://github.com/astral-sh/uv/issues/21471) (official ROCm repository on Windows). Verified locally with uv 0.12.24: `uv pip install --dry-run torch torchvision --torch-backend=auto` picks `torch==2.14.1+cu132`.
- AMD, [PyTorch via pip on Windows (ROCm)](https://rocm.docs.amd.com/projects/radeon-ryzen/en/latest/docs/install/installrad/windows/install-pytorch.html); PyTorch, [Getting started on Intel GPU](https://docs.pytorch.org/docs/main/notes/get_start_xpu.html).
- TensorFlow forum, [2.10 last version to support native Windows GPU](https://discuss.ai.google.dev/t/2-10-last-version-to-support-native-windows-gpu/32465); Keras, [Getting started](https://keras.io/getting_started/) (backends: `jax`, `tensorflow`, `torch`).
- Jupyter Server, [security documentation](https://github.com/jupyter-server/jupyter_server/blob/main/docs/source/operators/security.rst); [PYSEC-2026-3472](https://osv.dev/vulnerability/PYSEC-2026-3472) (`allow_origin_pat` prefix match).
