// Documentation pages added alongside the originals in docs.ts. `after` names the page each is listed after (a page added here can
// anchor another), so the sidebar keeps a sensible order. `content` is the Markdown subset components/marketing/content/Prose.tsx renders.

import type { DocPage } from "./docs";

export const ADDED_DOC_PAGES: { after: string; page: DocPage }[] = [
  {
    after: "quick-start",
    page: {
      slug: "studio-tour",
      title: "Studio Tour",
      description: "A map of the DLWAY Studio: the sidebar modules, how they hand work to one another, and the shared tools (command palettes, Job Centre, status bar) that appear everywhere.",
      readTime: "5 min read",
      content: `## One workspace, many modules
The Studio is a single page with an icon sidebar on the left. Each icon opens a module, and every module you have opened stays loaded in the background, so switching away and back does not lose open files, loaded datasets or a half-built chart.

## The sidebar, top to bottom
- **Projects:** create, open, rename and delete projects. See [Projects](/docs/projects).
- **Explorer:** the [Code Editor](/docs/code-editor). While it is open the sidebar adds three tools of its own: **Search** across files, [Source Control](/docs/source-control) and the [AI Copilot](/docs/ai-copilot).
- **Model Builder:** design a network on a canvas and train it. See [Visual Model Builder](/docs/model-builder).
- **Data Hub:** your dataset library. While it is open the sidebar adds **Database connections** and **PrepFlow**. See [Data Hub](/docs/data-hub) and [PrepFlow](/docs/prepflow).
- **Pipelines:** repeatable, schedulable runs. See [Pipelines](/docs/pipelines).
- **Research:** turn a paper into a runnable project. See [Research](/docs/research).
- **Dashboard:** charts, parameters and stories. See [Dashboard](/docs/dashboard).
- **Deployment:** try a model and export it. See [Deployment](/docs/deployment).
- **Fine-Tune:** continue training a model or write a LoRA script. See [Fine-Tuning](/docs/fine-tuning).
- **Settings and account:** appearance, compute, AI provider, spending limits and your account. See [Settings and account](/docs/settings-and-account).

An Extensions marketplace exists in the code base but is switched off in the sidebar.

## How the modules hand work to each other
Most of the Studio is about passing an artifact from one module to the next without exporting and re-importing it:
- A dataset loaded in the **Data Hub** is the active dataset for **PrepFlow**, the **Model Builder**, the **Dashboard** and the **Code Editor**.
- A PrepFlow graph can be materialized back into the Data Hub as a new dataset version, or reused as a step in a **Pipeline**.
- A model trained in the **Model Builder** is kept in the project and can be opened in **Fine-Tune**, **Deployment** or a **Pipeline** from the training run's summary.
- A pipeline can refresh the **Dashboard**, build a deployment package and open it in **Deployment**.
- **Research** generates ordinary project files, a Model Builder graph and Dashboard figures, so everything it makes is editable in the module that normally owns it.

The Project page can draw these relationships for you: its **Connections** card lists, for each item, what it was built from and what was built from it.

## Tools available everywhere
- **Command palettes:** the Code Editor has one (Ctrl+Shift+P, or ⌘⇧P on a Mac) and the Data Hub has its own (Ctrl+K). The Model Builder opens a layer search with Ctrl+K. See [Keyboard shortcuts](/docs/keyboard-shortcuts).
- **Job Centre:** imports, profiling, conversions, pipeline runs and Research figures run as background jobs. See [Jobs and notifications](/docs/jobs-and-notifications).
- **Status bar:** cursor position, language, indentation, the current git branch and the editor's error and warning counts.
- **Resource monitor:** live CPU, memory and GPU usage while a model trains, and the Model Builder's memory estimate.
- **Source control:** a git client that works offline, on the same files as the editor.

## Where your work is saved
A project is saved in your browser's own storage, or, in Chrome, Edge and other Chromium browsers, in a real folder on your disk. Either way the project's asset list is mirrored to a manifest, so a refresh does not lose anything. See [Projects](/docs/projects) and [Privacy and storage](/docs/privacy-and-storage).

## Where to go next
Follow the [Quick Start](/docs/quick-start) or work through the [tutorials](/tutorials), starting with [Train a Classifier in Your Browser](/tutorials/train-a-classifier-in-your-browser).`,
    },
  },
  {
    after: "studio-tour",
    page: {
      slug: "projects",
      title: "Projects",
      description: "How projects work in DLWAY: starting one from a template or a paper, where it is stored, the one-tab rule, and the Connections view that shows what was built from what.",
      readTime: "4 min read",
      content: `## What a project holds
A project keeps your files, datasets and their versions, PrepFlow workflows, model graphs and trained models, pipelines and their run history, Dashboard layouts and Research sessions together. The **Projects** view lists every project with its last-opened time and a summary of how many datasets, models and generated code files it contains.

## Starting a project
Choose **New Project** and pick one of:
- **TensorFlow.js + WebGPU:** a starter for in-browser training.
- **Python Data Science:** a \`main.py\`, a \`requirements.txt\` and a README.
- **React + TypeScript:** a small front-end starter.
- **From research papers:** opens the [Research](/docs/research) module and creates the project from the paper's experiment.
- **An empty project.**

## Where a project is stored
- **In your browser:** every browser can do this. The project is saved in the browser's own storage and comes back when you reopen the Studio in the same browser. It is not a folder you can see in a file manager.
- **In a folder on your disk:** Chrome, Edge, Brave and other Chromium browsers can save a project to a real folder you choose. DLWAY keeps a \`.dlway/project.json\` manifest next to your files so the asset list survives a refresh. Firefox and Safari do not support this, and the Studio says so when you try.

If a folder-backed project's folder is deleted from your computer, opening the project uses the copy kept in the browser.

## One tab at a time
Only one browser tab may have a project open for editing. If you open the same project in a second tab, that tab shows a blocking dialog instead of the Studio, because two tabs holding stale copies of the same project would overwrite each other's edits. Use **Work here instead** in the blocked tab to ask the other tab to let go, or simply close the first tab. The lock is released automatically when a tab closes or crashes.

## Seeing how things connect
Open a project card's **Connections** to see every item in the project and what it is wired to: for each dataset, model or generated file, the items it was built from and the items built from it. Use it to answer questions like "which dashboard depends on this cleaned dataset?" before you change or delete something.

## Renaming and deleting
Rename a project from its card. Deleting asks for confirmation, and removes the project's files and its records.

## Storage
The **Storage** tab beside **Projects** shows where the space goes. At the top, how much of the browser's allowance is used (with a warning at 80%) and a button to ask the browser to keep this data. Below, one bar for each module, largest first, so the module taking the most is the first one you see; each file is counted once, in the first module that uses it, so the bars add up to the project's total. Choose a module to list exactly what is in it, largest first.

Every item shows two sizes: what it **holds**, and what deleting it **frees**. They differ when a file is shared: a copy of a dataset uses the same file, so deleting one of the two gives nothing back until the other goes too, and the row says which it shares with. Delete asks the module that owns the item to do it, names what refers to it first ("used by the pipeline Weekly refresh"), and shows what it will give back. A pipeline's run history can be trimmed to its newest runs, and a dataset's older versions removed (the current, pinned, recent and used ones always stay, and the confirm step names each one that stays and why). A package a pipeline built is listed under Deployment with its targets and the model it came from; deleting it says that files you already downloaded from it, and anything you published, keep working. **Unused files**, which nothing in the project names, are listed as one item you can delete. Sizes of files are exact; records such as a pipeline's runs are measured as saved text, so those are about.

Encoder models the browser downloaded for a head are listed apart, since they belong to the whole browser and not to one project: delete one and it is downloaded again the next time it is needed. You can look at another project's storage here, and delete only from the project that is open. Your own files and the Studio's small bookkeeping records are shown with a lock and are not deleted from here.

## Switching projects safely
If a pipeline is running when you switch projects, the Studio asks before leaving, because pipeline runs belong to the project that started them. See [Running pipelines](/docs/pipeline-runs-and-schedules).

## Related
- [Privacy and storage](/docs/privacy-and-storage) explains what leaves your machine and when.
- [Source Control](/docs/source-control) tracks the project's files with git.`,
    },
  },
  {
    after: "projects",
    page: {
      slug: "jobs-and-notifications",
      title: "Jobs and Notifications",
      description: "Imports, profiling, conversions, pipeline runs and Research figures run as background jobs. Learn to read the Job Centre, retry or cancel work, and get alerts when something finishes.",
      readTime: "3 min read",
      content: `## What runs as a job
Long work does not block the interface. These run as jobs: dataset **imports**, archive **extraction**, format **conversion**, **profiling**, **transforms**, **exports**, storage **clean-up** and **sync**, pipeline **steps** and Research **figure** generation.

Jobs are durable: they are saved, so a reload does not forget a queue. They still only run while the Studio is open in a tab. Closing the browser pauses everything; nothing runs on a server.

## Reading the Job Centre
The Job Centre has a summary rail and the queue as a ledger. A job is in one of five states: **running**, **queued**, **failed**, **cancelled** or **done**. Running jobs are listed first, then queued, failed, cancelled and done. The rail shows counts, how many workers are busy, bytes processed and the current throughput. Pipeline steps are grouped under the run they belong to, so a ten-step run is one row.

## Controlling the queue
- **Cancel** stops a running or queued job. Cancelling a pipeline row cancels the whole run.
- **Retry** runs a failed job again. The attempt counter advances, and the failure's diagnostic stays visible so you can see what changed.
- **Pause queue** stops new jobs from starting; **Resume** lets them continue. Use it before a heavy training run or while you reorganise a dataset.
- Queued imports can be **prioritised** or **removed** without touching anything that is already running.

## Notifications
While the Studio is on screen, results appear as in-app toasts. Because jobs only run while a tab is open, the useful extra signal is an alert while that tab is in the background. Under **Settings → Notifications** you choose:
- **Desktop alerts**, with an option to send them only when the Studio is in the background.
- **Which outcomes to announce:** finished jobs and pipeline runs, and failed ones (a run held at a quality gate, or finished with a warning, counts with the failures).
- **A webhook**, which your browser calls itself when a job finishes or fails. Nothing goes through the DLWAY server.
- **A minimum duration:** jobs and runs shorter than this are skipped, so quick work does not interrupt you.

Housekeeping jobs (clean-up and sync) never notify, and a pipeline raises one alert when the whole run ends instead of one per step. After a reload, jobs that were already finished are not announced again.

## When a job fails
Open the failed row for its diagnostic. A damaged archive, an unreachable URL and an unsupported format all say so in plain words. Fix the cause and press **Retry**. If the failure is a storage problem, see **Storage** in [Profiles, versions and lineage](/docs/profile-versions-lineage).`,
    },
  },
  {
    after: "browser-requirements",
    page: {
      slug: "keyboard-shortcuts",
      title: "Keyboard Shortcuts",
      description: "Every default shortcut in the Studio: the editor and workspace keys you can rebind, plus the canvas keys shared by the Model Builder, PrepFlow and Pipelines.",
      readTime: "3 min read",
      content: `## Reading this page
Shortcuts are written for Windows and Linux. On a Mac, use ⌘ in place of Ctrl and ⌥ in place of Alt. The Studio shows the right key for your system next to each command.

## Workspace shortcuts
These are the defaults you can rebind under **Settings → Keyboard shortcuts**:
- **Ctrl+S:** save the current file
- **Ctrl+W:** close the current tab
- **Ctrl+Shift+R:** run the current file (⌘R on a Mac)
- **Ctrl+Backtick:** show or hide the terminal
- **Ctrl+Shift+P:** open the command palette
- **Ctrl+Shift+E:** open the Explorer
- **Ctrl+Shift+F:** search across files
- **Ctrl+Shift+G:** open Source Control
- **Ctrl+Shift+A:** open or close the AI Copilot
- **Ctrl+,:** open Settings

## Editor shortcuts
- **Ctrl+Backslash:** split the editor
- **Ctrl+F:** find in the file
- **Ctrl+G:** go to a line
- **Ctrl+/:** comment or uncomment
- **Shift+Alt+F:** format the document
- **Alt+Z:** toggle word wrap
- **Ctrl+Shift+M:** toggle the minimap
- **Ctrl+Shift+L:** toggle line numbers

## Rebinding
Open **Settings → Keyboard shortcuts**, choose a command and press the keys you want. Use the reset control to put the defaults back.

## Canvas shortcuts
The Model Builder, PrepFlow, Pipelines and the Data Hub's data model share the same pointer tools and clipboard keys:
- **V:** Select tool. Dragging on empty canvas draws a box around what it touches.
- **H:** Hand tool. Dragging moves the canvas, and Shift-drag still draws a selection box.
- **Space** (held) or the **middle mouse button:** move the canvas with the Select tool active.
- **Shift-click:** add a layer, step or node to the selection or remove it.
- **Ctrl+A:** select everything.
- **Ctrl+C, Ctrl+X, Ctrl+V:** copy, cut and paste the selection. A copy is plain text, so it can be pasted into another project or kept in a file.
- **Ctrl+D:** duplicate in place (Model Builder).
- **Ctrl+K:** open the layer search in the Model Builder; add a layer by typing its name.
- **Ctrl+Z and Ctrl+Shift+Z:** undo and redo in the pipeline editor.

The tool you pick is remembered.

## Data Hub
- **Ctrl+K** opens the Data Hub's own search to find a dataset by name, tag or column name.

## AI Copilot
Type **/** in the Copilot's message box to open the slash-command list. See [AI Copilot reference](/docs/copilot-agent).`,
    },
  },
  {
    after: "source-control",
    page: {
      slug: "remote-compute",
      title: "Remote Compute",
      description: "Attach a Kaggle notebook or a Jupyter server to run Python and native model training on bigger hardware, and understand exactly what is sent, what is shared and what the limits are.",
      readTime: "6 min read",
      content: `## Why attach a kernel
By default Python runs in your browser (Pyodide). That covers NumPy, pandas and scikit-learn work, but native PyTorch or TensorFlow, large installs and heavy training need a real Python environment. You can attach a **Jupyter** server, including a **Kaggle** notebook, and the Studio routes its Python through it. Nothing is attached unless you choose to, and with no kernel attached everything keeps running in the browser.

## Connecting
1. Sign in to DLWAY.
2. Open **Settings → Compute** (or the Compute runtime control in the editor) and paste the server URL.
3. The Studio reuses the first running kernel, or starts the server's \`python3\` kernel if none is running. There is no kernel picker yet.

### Kaggle
Start a Kaggle notebook session and keep it running, open **Run → Kaggle Jupyter Server**, and copy the **VS Code Compatible URL** (not the Colab-compatible one). Treat the URL as a credential: it expires when Kaggle ends the session, and detaching DLWAY does not stop the Kaggle session or its quota use. Kaggle marks this feature experimental, so its behaviour can change independently of DLWAY.

### Any Jupyter server
A compatible server needs token or query authentication, the Kernels REST API, the Contents API and the kernel WebSocket endpoint. Project sync additionally needs a writable Contents API. A Jupyter server configured as a Colab local runtime is still a standard Jupyter connection and can work if it permits the DLWAY origin.

## What runs on the kernel
All routed Python surfaces share one kernel, one namespace, one set of installed packages and one working directory:
- Editor \`.py\` files, the terminal's Python and REPL, and pip
- Editor \`.ipynb\` Run: code cells execute in order and stream to the terminal
- Copilot's \`run_python\` tool
- **PrepFlow:** the graph is generated as native pandas and scikit-learn Python, executed remotely, and returned to the usual previews and materialize flow
- Pipeline **Run code** steps written in Python
- **Model Builder Train:** you choose browser TensorFlow.js or native TensorFlow and scikit-learn on the kernel

JavaScript, TypeScript and TensorFlow.js always stay in the browser.

### Generated files
Model Builder and PrepFlow do not translate JavaScript into Python. Their saved graphs are the shared description: the browser target lowers a graph to TF.js, and the Jupyter target lowers the same graph to Python. The generated files appear in the editor as \`generated_model.py\` or \`generated/prepflow.py\` next to \`requirements-remote.txt\`. A generated script checks its imports and installs only the packages that are missing from the kernel.

Generated files never contain your dataset or a token. The Studio injects the current rows only into the transient execution request. If you run a generated Model Builder script elsewhere, it can read \`DLWAY_DATASET_PATH\` (CSV, JSON, JSONL or Parquet); a generated PrepFlow script reads \`DLWAY_PREPFLOW_INPUT\`.

## What is sent, and who can see it
- A **public HTTPS** server is reached through DLWAY's authenticated relay, because browser CORS and WebSocket origin checks usually reject third-party web editors. In this mode your credential, your code, synced files and pulled content pass through DLWAY's backend while a request is processed. The relay refuses private, loopback, link-local and cloud-metadata addresses.
- A **local or private** server is reached directly from your browser and must explicitly allow the DLWAY origin.
- Connection details are kept only in the current tab's session storage. **Use browser Python** removes them.
- A remote kernel can execute arbitrary code and reach whatever its account can reach. Connect only servers you trust.

## Syncing project files
With **Sync project files** on, a Python run first uploads changed editor text (and known deletions) to \`.dlway/<project-name>\` on the server and switches the kernel's working directory there. Uploads happen when code runs, not when you save. \`.git\` and \`node_modules\` are skipped. A run fails before it starts if more than 300 files or 4 MB of changed text would have to be transferred.

Remote edits are kept while the matching local file has not changed. Connecting, restarting, switching projects or reloading the tab clears the Studio's change cache, so the next run republishes current text. Distinct project names avoid collisions, because names are sanitised for the path.

**Save to project** pulls one text file back: enter its exact path from the Jupyter Contents root (usually starting with \`.dlway/<project-name>/\`). It is limited to 4 MB and overwrites the project file at that path without asking. Binary files and folders cannot be pulled yet.

## Stopping, restarting and disconnecting
- **Stop** interrupts the shared kernel. This can also interrupt work you started from the provider's own page.
- **Restart kernel** clears Python memory and the sync cache. It does not delete remote files, uninstall packages, end the provider session or release quota.
- **Use browser Python** detaches DLWAY without shutting the kernel down.
- The kernel runs **one request at a time**. If the editor, Model Builder, PrepFlow, Copilot or a pipeline asks while it is busy, the new request is rejected with a busy message instead of replacing the running one.
- A dropped connection reports the run as disconnected and tries to find a usable kernel for the next run. Code is never retried automatically, because it may already have had side effects. Reconnecting does not guarantee the same in-memory state.
- Reloading the same tab restores the connection; a new tab or a later browser session does not.

## Limits
- A normal execution streams for up to 120 seconds, and relayed requests are capped at 290 seconds. Provider code may keep running after the stream is lost, so long training should use the provider's own jobs and checkpoints.
- \`input()\` is disabled.
- Streams, plain-text results and PNG images are shown. Widgets, HTML and other rich output are not.
- \`.ipynb\` Run executes code cells as a batch and does not write results back into the notebook.
- There is no remote shell, file browser, GPU provisioning or scheduler.
- PrepFlow image transforms that read browser-only media cannot run on a hosted kernel, and the run refuses with a list of the affected steps. Model Builder refuses media-reference image manifests remotely too; materialize the images to numeric features first, or train in the browser.

## Related
[Visual Model Builder](/docs/model-builder), [PrepFlow](/docs/prepflow), [Training and metrics](/docs/training-metrics) and [Privacy and storage](/docs/privacy-and-storage).`,
    },
  },
  {
    after: "data-hub",
    page: {
      slug: "importing-data",
      title: "Importing Data",
      description: "Every way to bring data into the Data Hub: files, folders, URLs and pasted text, the supported formats, parse options, duplicate handling and the size limits to know.",
      readTime: "6 min read",
      content: `## The Add data wizard
Choose **Add data** in the Data Hub to open a full-screen wizard with four steps: **Source** (where the data lives), **Files & parse** (pick what to attach and review parse options), **Structure** (only when a folder with a complex layout is detected) and **Confirm** (name, collection and visibility). The wizard can also open straight on a source's file step from the library's Kaggle and From URL buttons.

You can also drop files or a folder onto the library, use **Add files**, **Add folder**, **Import from URL**, or **Connect database** from the toolbar.

## Sources
- **Files:** one or many files from disk.
- **A folder:** loaded as one structured dataset. DLWAY looks at the paths and suggests a layout. See [Folders and structure](/docs/folders-and-structure).
- **A URL:** a public address to a file. Invalid URLs, unsupported protocols and HTTP errors such as 404 show a visible error and keep the confirm button disabled.
- **Kaggle** and **Hugging Face:** see [Kaggle and Hugging Face](/docs/kaggle-and-huggingface).
- **A live database:** see [Database connections](/docs/database-connections).

## Supported formats
The format is detected from the file's extension and its content.
- **Tables:** CSV, TSV, pipe-separated (PSV), fixed-width text, JSON, JSON Lines, Excel (.xlsx, .xls, .xlsm, .xlsb), Parquet, Arrow and Feather, Avro, Apache ORC, SQLite, Stata, SAS (.sas7bdat) and MATLAB files up to v7.2
- **Scientific and array data:** HDF5, NetCDF, NumPy (.npy, .npz), SafeTensors, ONNX models, TFRecord, NIfTI and DICOM
- **Geospatial:** GeoJSON, TopoJSON, KML, KMZ and GeoTIFF
- **Documents:** PDF, Word (.docx), Rich Text, Markdown, HTML, EPUB, XML, plain text, and subtitle files (SubRip and WebVTT)
- **Images, audio and video:** common image formats including HEIC, TIFF and SVG; WAV, MP3, FLAC, OGG, Opus, M4A and AAC; MP4, WebM, MKV, MOV and AVI
- **3D:** PLY, OBJ, STL, glTF and GLB
- **Annotations:** COCO, YOLO, Pascal VOC and LabelMe
- **Archives:** ZIP, TAR and gzip, whose contents become datasets of their own

Documents, media, images and meshes are imported as a table of metadata, one row per file. For example, an MP3 and an MP4 each become a one-row table with duration, sample rate and channel information, and a PDF becomes a row with its extracted text and an OCR flag. Video support reads container metadata; there is no playback or frame extraction.

## Parse options
For delimited and similar text files you can adjust how the file is read before confirming: the **delimiter**, whether the first row is a **header**, the **text encoding** (including UTF-16) and whether to read every column as **text** instead of guessing types. Your choices are saved with the dataset and carried into profiles, bundles and re-imports.

Large delimited files (over about 2 MB) are read with a streaming parser. It requires UTF-8, a header in the first row and double quotes, and it infers column types; the delimiter remains editable, and the import screen tells you when these rules apply.

## Duplicates
Each file is hashed before it is stored and compared with what the project already holds. If it is a duplicate, you choose:
- **Keep copy:** import it as a new dataset.
- **Link it:** create the dataset over the existing stored bytes, copying nothing.

## Previews come first
Importing opens the dataset's preview. Full profiling is optional: choose **Profile dataset** when you want statistics. Small CSV, TSV and PSV tables use a bounded in-memory path; larger and native formats are read by DuckDB. The bundled Iris sample is available for trying things out.

## Stored but not read
Python pickle files (.pkl, .pickle, .pt, .pth, .joblib) are stored but never opened, because loading a pickle can run arbitrary code. Convert the contents to SafeTensors or NumPy first. ONNX models are previewed (their structure is shown) but not loaded as a table.

## Limits to know
- Formats DuckDB cannot read natively are parsed in memory with a bounded path: **16 MB or 200,000 rows**. For larger data, convert to Parquet first.
- Some Transform steps work only on the bounded preview. SQL and native formats support much larger tables.
- A random split of a folder dataset treats each file as a sample. Use grouping or folder rules to keep an image with its label.
- Cloud object-store imports (S3, GCS, Azure) and shared dataset visibility are not available.

## After you import
Open the dataset to see its [profile, versions and lineage](/docs/profile-versions-lineage), clean it in the [Transform window](/docs/transform-window), or send it to [PrepFlow](/docs/prepflow).`,
    },
  },
  {
    after: "importing-data",
    page: {
      slug: "database-connections",
      title: "Database Connections",
      description: "Connect PostgreSQL, MySQL, MongoDB, Snowflake, BigQuery, SQL Server, Redshift, REST APIs and vector stores, browse tables, import live or as a snapshot, and control whether pipelines may write.",
      readTime: "6 min read",
      content: `## Open the Connections screen
In the sidebar, open the **Data Hub** and then **Database connections**. The screen shows a connector catalogue and your saved connections. You can also choose **Connect database** from the Data Hub toolbar.

## Supported engines
- **PostgreSQL**, **MySQL** and **SQL Server**: relational SQL
- **Amazon Redshift**: a Postgres-compatible warehouse
- **Snowflake** and **Google BigQuery**: cloud warehouses
- **MongoDB**: a document store; collections appear alongside tables
- **REST / GraphQL API**: an HTTP endpoint that returns JSON records
- **Vector databases**: Pinecone, Qdrant and Chroma

A few connection options are not supported yet and the form says so: SSH tunnels, and IAM authentication for connectors that offer it.

## Creating a connection
Choose an engine, fill in its fields, and use **Test** before saving. The fields depend on the engine:
- **PostgreSQL, MySQL, SQL Server, Redshift, MongoDB:** host, port (defaulted for you), database, schema, user and password, or a connection string, plus an SSL switch.
- **Snowflake:** account, warehouse and role, with a user and password or key.
- **BigQuery:** project, dataset, location and a service-account JSON key.
- **REST / GraphQL API:** a base URL, the path to the records in the JSON response, a pagination style (none, offset or page) and an authentication mode (none, bearer token, custom header or basic).
- **Vector databases:** the provider (Qdrant, Chroma or Pinecone), a collection and a namespace. Tables, views and collections are then discovered and listed; **Re-discover tables** refreshes the list.

## How credentials are protected
Connection secrets are encrypted at rest with AES-256-GCM on the server and are redacted from error messages. Rows travel to the browser as Apache Arrow. Connecting is something you ask for: nothing is queried until you browse or import. The server refuses private, loopback and cloud-metadata hosts by default; an operator can opt in to private-network hosts with the \`DB_CONNECT_ALLOW_PRIVATE_HOSTS\` setting.

## Browse, then import
Select a connection to browse its tables and preview rows. When you import a table you choose how the data is held:
- **Live:** the dataset stays bound to the table and reads from it. The preview is limited (the first rows) and is clearly marked as a preview. Transform needs a snapshot, because it refuses to treat a 200-row preview as the whole table.
- **Snapshot:** a complete copy of the table is stored as a dataset version. Snapshots are read in batches by key and are capped at **25,000 rows**; a truncated copy is labelled as partial.

A table can be imported both ways. A saved connection remembers which tables you have imported and how, and reconnects the live binding after a reload. Imports made before complete table references were saved may need re-importing to reconnect.

Key-based batch reading is not a repeatable-read transaction. Sources that fall back to offsets carry a weaker consistency warning.

## Letting pipelines write
Reading a table into a pipeline is always allowed. **Writing is off until you turn it on**, per connection, under that connection's **Writes** settings, and the server enforces whatever is saved. Choose one of five modes:
- **Off:** pipelines can read but never write.
- **Ask each time:** a run that writes stops and shows what it is about to do. You approve with a click; replacing a whole table makes you type the table's name.
- **Type to confirm:** every write needs the table's name typed out.
- **Dry run first:** the write is tried inside a transaction and rolled back, and you see exactly what would be added, changed and removed. Only those rows can then be applied.
- **Auto:** writes without asking, only to the tables you list and only up to the row limit. For scheduled runs nobody is watching.

The same screen lists a **write log** of what pipelines have done on this connection: table, kind of write, status, whether it was a dry run, how many rows, how it was approved and when. See the Write to Database step in [Pipeline steps](/docs/pipeline-steps).

## Tips
- Use a read-only database user for connections you only browse.
- Combine a database refresh step with an upsert step in a [pipeline](/docs/pipeline-runs-and-schedules) to load only rows that changed.
- Live SQL Server, Snowflake, BigQuery and vector connections have adapter-level tests, but have not all been exercised against real accounts. Report anything unexpected.`,
    },
  },
  {
    after: "database-connections",
    page: {
      slug: "kaggle-and-huggingface",
      title: "Kaggle and Hugging Face",
      description: "Search, preview and import datasets from Kaggle and Hugging Face, understand how credentials are stored, and choose between importing Parquet splits and linking them live.",
      readTime: "4 min read",
      content: `## Kaggle
### Connect your account
Open **Import from Kaggle** (from the Data Hub toolbar or the Add data wizard). The first time, choose **Connect your Kaggle account** and paste a Kaggle API token. Older username-and-key credentials still work: enter the username and key in the two fields. DLWAY tests the credential, shows **Connected as** and keeps the result of the last check. The credential is encrypted on the server and is never sent back to the browser; you must be signed in to DLWAY to use it.

### Search, preview, attach
Search for datasets by keyword, or paste a kaggle.com/datasets URL or an \`owner/slug\`. Pick a result to see its files, licence and size before attaching. Choose **Attach from Kaggle** to download the files into your project.

If the download is a ZIP, its contents are extracted. Every file inside becomes its own dataset, and each one keeps its Kaggle provenance. The confirmation step names the children it will create.

### Keeping up to date
Datasets remember where they came from. A [pipeline](/docs/pipeline-steps) can follow a Kaggle dataset with **Refresh from Kaggle**, which downloads only when Kaggle has a newer version.

## Hugging Face
### Find a dataset
Choose **Add from Hugging Face**, search for a dataset (press Enter), or paste a huggingface.co/datasets URL or \`owner/name\`. Pick a dataset to see its splits before adding it. Public repositories need no token. For private or gated datasets, enter a token that starts with \`hf_\`.

Where the token lives: it is sent only to huggingface.co as an authorisation header, never to the DLWAY server, and never stored in job records, bundles or logs. **Remember on this device** (the default) keeps it in the browser's storage so it survives a reload; untick it to keep the token in memory for the session only.

### Import or link
You can add a Parquet split two ways:
- **Import:** stream the file into the project's browser storage. It is never fully buffered in memory, so large splits are fine.
- **Link (remote):** attach the split as a live reference. Queries read only the byte ranges they need over HTTP, so nothing large is downloaded up front.

If the Hub has converted only part of a dataset to Parquet, DLWAY says the rows available are a subset. For gated datasets you must first accept the terms on huggingface.co.

Imported and linked datasets show their Hugging Face provenance, and an **up-to-date** check compares them with the upstream commit.

## Models
Hugging Face also supplies pretrained models for [Deployment](/docs/deployment) (run in the browser through transformers.js) and for [Fine-Tuning](/docs/fine-tuning). Searching models works without signing in.

## Privacy
Searching and downloading contacts Kaggle or Hugging Face; that is the only time these imports touch the network. See [Privacy and storage](/docs/privacy-and-storage).`,
    },
  },
  {
    after: "kaggle-and-huggingface",
    page: {
      slug: "profile-versions-lineage",
      title: "Profiles, Versions and Lineage",
      description: "What the Data Hub knows about a dataset: its column profile and quality checks, schema roles and constraints, version history with diff and rollback, a lineage graph, storage usage and portable bundles.",
      readTime: "7 min read",
      content: `## The library
The Data Hub opens on a **dataset library**. Search by dataset or column name (Ctrl+K), switch between grid and list, sort, tag datasets, group them into collections, and archive or delete in bulk. Archive hides a dataset and keeps its history; deleted datasets go to a trash from which they can be restored. Smart collections filter on properties such as format or tags.

Opening a dataset shows tabs: **Preview**, **Columns**, **Files** (for folder datasets), **Versions** and **Lineage**, with the schema editor one click away.

## Profile
Profiling is optional and starts when you choose **Profile dataset**. It reports for every column the type, the number of missing values, the exact number of distinct values and the distribution, plus data-quality findings and the strongest **correlated columns**. Results are saved per dataset version and reused until the data changes.

How much is shown automatically when you open a dataset is a setting: **Settings → Data and pipelines → Data Analysis** can be Off, Quick (compact charts and key statistics) or Complete (full statistics and larger charts).

If a snapshot holds only the first rows of a bigger source, the profile says so ("a partial copy").

## Schema, roles and constraints
The **schema editor** records what each column means, separately from its storage type.
- **ML roles:** target, feature, ignore, id, group, timestamp or unresolved. DLWAY suggests roles from column names and statistics (for example, an \`_id\` column becomes id, a column called \`label\` becomes the target). Apply every suggestion with one click or override each one. Roles belong to the dataset, not a version, because they describe intent.
- **Type changes:** preview a conversion before applying it. The preview reports values that would be out of range.
- **Constraints:** a range (min and/or max), a uniqueness rule or a not-null rule per column. Each is re-checked against every new version, and the editor shows the violation count.
- **Leakage check:** once a target is set, features that predict it suspiciously well are flagged. For a categorical target it measures how often the majority class within each feature value is right; for a numeric target it uses correlation.
- **Hashing a column** replaces values with their one-way SHA-256 hash, useful for removing identifiers.

Constraints saved here are also what the [Validate data](/docs/pipeline-steps) pipeline step checks.

## Versions
Every dataset has a version history. A new import starts at v1, and each transform, re-import or pipeline output adds a version. The **Versions** tab lists them with who made them and how, lets you compare any two with a **diff**, and offers three actions:
- **Promote** a newer version to be the current one.
- **Roll back** by making an older version current again; nothing is deleted.
- **Pin for training** to record the version training should read. A new version never replaces a pin silently.

## Lineage
The **Lineage** tab draws what a dataset came from and what was built from it. **Dataset level** shows datasets, recipes, models, dashboards and pipelines; **Column level** traces individual columns through recipes. Stale dependents, items built from a version that has since been replaced, are highlighted so you know what to refresh.

## Storage
**Local Storage** shows how much of your browser's quota the project uses and lists every stored file. You can delete a file, remove files that no dataset references any more, view the background job history, and reconcile the newer per-project transform storage. Cleanup shows what it will remove and keeps the content that current and historical versions still need.

## Bundles: moving datasets between projects
**Export bundle** packages datasets and their versions into one archive, including parsing choices, so an imported copy keeps its version numbers and profile settings. Choose which versions to include (a bundle holds at most 4 GB) and where to save: **Downloads** (built in memory, so very large bundles may fail) or a **project folder** (streams to disk). Importing a bundle restores the datasets in another project.

For folder datasets you can also export a **manifest** (one row per file) as CSV, JSONL or Parquet. See [Folders and structure](/docs/folders-and-structure).`,
    },
  },
  {
    after: "profile-versions-lineage",
    page: {
      slug: "transform-window",
      title: "The Transform Window",
      description: "Clean and reshape a dataset in the Data Hub with a ribbon of steps, a live preview, SQL and pandas code views, parameters and reusable templates, then save the result as a new version.",
      readTime: "6 min read",
      content: `## What it is for
The Transform window is the Data Hub's own wrangling tool, in the spirit of Power Query. It handles plain table work: renaming, retyping, filtering, sorting, deduplicating, grouping, joining, reshaping and checking data. Machine-learning-specific work (encoders, scalers, imbalance handling, PCA, embeddings, imputation and custom code) lives in [PrepFlow](/docs/prepflow).

Open it from a dataset with the **Transform** button. It is available for formats DuckDB can read, so a live database preview must first be imported as a snapshot.

## The layout
- A **ribbon** of commands across the top.
- **Applied steps** on the side: your recipe, in order. Click a step to see the data as of that step, edit its settings in the inspector, switch it on or off, or remove it. A small marker shows when a step runs as SQL in the engine.
- A **preview grid** showing the current result.
- A **code drawer** with the generated Python (pandas) and SQL.

## The ribbon
Commands are grouped on four tabs:
- **Home:** Choose columns, Reorder columns, Rename, Data type; Filter rows, Remove duplicates, Remove missing, Remove empty; Sort rows, Group by; Join and Append.
- **Transform:** Trim, Change case, Format, Split column, Merge columns; Replace values, Extract (regex), Data type; Pivot, Unpivot, First row as header; Clean names.
- **Add column:** Custom column from a formula; or build a column from existing ones with Merge columns, Split column, Extract (regex) or Hash.
- **Data quality:** assertions that a column has no nulls, stays within a range or is unique; Drop constant columns, Remove empty, Remove duplicates.

Some commands appear on more than one tab. Pick a command, set its options in the inspector, and the preview updates.

## Joining and appending
**Join** combines the current table with another dataset in your library on one or more key pairs. **Append** stacks another dataset under it, mapping columns by name; a mapping can also be supplied as JSON. Steps that bring in another dataset are marked in the applied list.

## Code views
- **SQL tab:** shows steps folded into one SQL query, and tells you how far the fold went ("folded through step N · the rest runs locally"). You can edit and **run** a query as a scratchpad, which never changes your steps. A plain SELECT (projection, WHERE, ORDER BY, CAST, simple aggregates and a single-condition JOIN) can be converted back into steps with **→ steps** or used to replace the whole recipe. Anything outside that grammar is rejected and your steps stay as they were.
- **Python tab:** the equivalent pandas code, for reading or copying. It is display-only.

## Parameters and templates
A recipe can declare **parameters** (text, number, true/false, choice or column) and use them in step settings as \`{{name}}\`. The values used for a particular run are stored with the resulting version, and a recipe is hashed with its references intact, so the same template stays the same however it is applied. Choose **Save as template** to keep a recipe in the project; **Templates in this project** lists them for reuse on other datasets.

## Saving
**Save** writes the result as a **new dataset version**; the original version is kept and the new one records which recipe produced it. Open [Versions](/docs/profile-versions-lineage) to compare, promote, roll back or pin. Recipes appear in the lineage graph, and a [pipeline](/docs/pipeline-steps) can apply a saved recipe with **Apply Recipe**.

## Limits
- Some steps work only on the bounded preview; SQL-folded steps and native formats handle far larger tables.
- Datasets parsed outside DuckDB (non-native formats) are bounded to 16 MB or 200,000 rows. Convert large inputs to Parquet.
- A step that cannot fold to SQL runs locally on the loaded rows and says so in the code drawer.`,
    },
  },
  {
    after: "transform-window",
    page: {
      slug: "folders-and-structure",
      title: "Folders and Structure",
      description: "Load an image or annotation folder as one structured dataset: layout detection (ImageFolder, COCO, YOLO, Pascal VOC, Hugging Face, Hive), roles, links, splits, manifests and loader code.",
      readTime: "5 min read",
      content: `## One folder, one dataset
Drop a folder onto the Data Hub, or use **Add folder**. Instead of a pile of files you get a single dataset whose **Files** tab shows the tree. The wizard looks at the paths and offers a layout it recognises; the **Structure Manager** is where you refine it.

## Detected layouts
The detector reports "Detected COCO" and the like with a confidence figure. It covers:
- **ImageFolder:** one folder per class
- **COCO:** a JSON annotation file beside images
- **YOLO:** \`images/x.jpg\` paired with \`labels/x.txt\`
- **Pascal VOC:** \`JPEGImages/x.jpg\` paired with \`Annotations/x.xml\`
- **Hugging Face style:** files named by split
- **Hive partitions:** \`key=value\` folders

For YOLO and VOC, confidence is the genuine fraction of files that have a partner. For COCO the path heuristic is deliberately cautious; use **Verify** on the Roles tab to read the annotation file and confirm. If nothing matches you get "No known layout recognized in these paths" and can map roles by hand.

## The Structure Manager tabs
- **Roles:** tag files by glob rule, such as \`images/**/*.jpg\` as image or \`train/**\` as train. Rules show unmapped files so nothing is silently ignored.
- **Links:** pairs images with their labels or annotations (COCO, YOLO and VOC), and shows how many pairs matched. Image dimensions are read so they are available as columns.
- **Manifest:** a table with one row per file. Add columns by extracting values from paths with a regular expression, for example \`scene_(\\d+)/\` into a scene column. Export the manifest as CSV, JSONL or Parquet.
- **Splits:** assign each file to train, validation or test by **folder rule**, **random** percentages with a seed (optionally grouped by a regex so related files stay together), or **stratified** on class labels.

You can also create empty folders inline and drag files between folders; each change is a new version in the dataset's history.

## Keep samples together
A random split treats every file as a sample. For an image and its label file, use folder rules or a grouping regex so they land in the same split. Folder rules preserve image and label pairs.

## Loader code
From the dataset you can preview loader code for your framework: **pandas**, **PyTorch**, **tf.data** or **Hugging Face**. The code is generated from your roles and splits; it is meant to be copied into a script, and the Studio does not run it for you.

## Related
[Importing data](/docs/importing-data), [Profiles, versions and lineage](/docs/profile-versions-lineage), [Visual Model Builder](/docs/model-builder).`,
    },
  },
  {
    after: "folders-and-structure",
    page: {
      slug: "data-model",
      title: "The Data Model",
      description: "Draw relationships between datasets on a canvas, validate them for orphan rows, define reusable measures such as SUM(orders.amount), and export the model as JSON, SQL DDL, Pandera or Pydantic.",
      readTime: "4 min read",
      content: `## Model relationships across datasets
Choose **Model relationships across your datasets** in the Data Hub to open the data model. Each dataset is drawn as a table node listing its columns. Select the datasets you want on the canvas, then connect them:
- **Drag between two fields** to draw a relationship, or click an existing line to inspect it.
- Set the **cardinality** of the relationship: one-to-one, one-to-many or many-to-many.
- The canvas uses the same pointer tools and clipboard shortcuts as the other canvases. See [Keyboard shortcuts](/docs/keyboard-shortcuts).

The Studio also **suggests** relationships by comparing column names and values. Suggestions are drawn dashed and labelled suggested until you accept them.

## Validate a relationship
A relationship can be **validated** against the data. The check measures referential integrity in both directions: how many rows on each side have no partner (orphans) and whether the key is really unique where it should be. For example, linking two Iris tables by \`Id\` reports a one-to-one relationship with zero orphans both ways.

## Measures
A **measure** is a named formula such as \`SUM(orders.amount)\` that you define once. Use **New measure**, give it a name and a formula over fields of the modelled datasets. Formulas are checked as you type, and table names that need quoting are quoted for you. A measure can be previewed: it is computed against the live tables, so you see a real number before you rely on it. Measures are saved with the model and persist after reload.

## Export the model
**Export model** writes the relationships and column information in the form you need:
- **JSON:** the model itself
- **SQL DDL:** tables, keys and foreign keys
- **Pandera:** a Python schema for validating DataFrames
- **Pydantic:** typed models for records

## Where it fits
The model documents how your datasets join, and gives the exports a single source of truth for the shapes of your data. The joins you actually run are still done in the [Transform window](/docs/transform-window) or a [pipeline](/docs/pipeline-steps). Roles and constraints on individual columns are set in the schema editor; see [Profiles, versions and lineage](/docs/profile-versions-lineage).`,
    },
  },
  {
    after: "prepflow",
    page: {
      slug: "prepflow-transforms",
      title: "PrepFlow Transform Reference",
      description: "How to build, run and save a PrepFlow graph, and a category-by-category reference of its 70-plus transforms: cleaning, encoding, scaling, imbalance, text, time series, imaging, audio and validation.",
      readTime: "8 min read",
      content: `## Building a graph
PrepFlow opens from the Data Hub's tools in the sidebar. The canvas has three kinds of node: **Source** nodes (a dataset from the Data Hub), **Step** nodes (one transform each) and an **Output** node.
1. Attach one or more datasets. The **Datasets** panel lists what the Data Hub has loaded and can bring in more.
2. Drag a transform from the **palette** (search it by name) onto the canvas, or add it from the **outline** view, and connect it to what it should read.
3. Fill in the step's settings in the configuration panel. Column pickers read the real columns of the upstream node, and steps with problems list them (for example, a missing column).
4. Click a node to see a **live preview** of the data at that point, so each step's effect is visible before you move on.

Undo and redo are available from the toolbar, and the canvas shares the selection and clipboard shortcuts described in [Keyboard shortcuts](/docs/keyboard-shortcuts). Nodes can be copied between projects.

## Marking the target
Mark the **prediction target** column or columns. The mark feeds the steps that need a label (stratified splitting, SMOTE, target encoding and others) and becomes the Output node(s) in the [Model Builder](/docs/model-builder).

## Running, saving and reusing
- **Save result** runs the whole graph, then saves the result in the [Data Hub](/docs/data-hub) as a new version of the dataset it was made from (the first choice when the flow reads one dataset; the earlier versions stay and any can be restored) or as a new dataset. The log panel records what ran. With a Jupyter or Kaggle kernel attached, the same button runs on the kernel instead ("Run on Jupyter"); see [Remote compute](/docs/remote-compute).
- **Python** generates inspectable pandas and scikit-learn code and a requirements file from the graph, so you can read, run or ship what the graph does.
- **Save** flattens the active chain into a preprocessing artifact the Model Builder can use, so the same steps run on new data at prediction time.
- **Add to pipeline** puts the workflow into a [pipeline](/docs/pipeline-steps) as a step, so it can run on a schedule.

Steps that learn from data (scalers, encoders, imputers) must be fitted on training rows only and then replayed unchanged on validation, test and new data, or information from the test set leaks into training. Inside a [pipeline](/docs/pipeline-steps), the **Fit preprocessing** step fits a PrepFlow workflow on the training rows only and **Apply preprocessing** replays it.

## Cleaning
- **Record Deduplication**, **Constant Column Removal**, **Row-Wise Missing Value Removal**, **Entirely Empty Record Pruning**
- **Missing Value Imputation** (constant or statistic), **Forward and Backward Fill**, **Interpolation** (linear or quadratic), **Datetime Forward/Backward Fill**
- **Outlier Detection** (flag), **Outlier Treatment**, **Outlier Clipping / Winsorizing**, **Percentile Classification Flag**
- **Equi-Width and Equi-Depth Binning**
- **Standardize Values**, **Fuzzy String Clustering**, **String Phonetic Fingerprinting**, **Normalize Values Within a Delimited Cell**
- **Label Noise Diagnostics**

## Structure and shape
Keep or remove columns, rename, reorder, cast types, format and hash columns, split and merge columns, sanitise column names, promote a row to the header, **Pivot**, **Unpivot**, **Explode Delimited Column to Rows**, **Automated Schema Discovery**, **Derive Column (Formula)**, **Aggregate / Group By**, **Filter rows**, **Sort rows**.

## Combining
**Join**, **Union / Append** and the **As-Of Temporal Join** (match each row to the nearest earlier row of another table).

## Encoding
**One-Hot**, **Ordinal / Label**, **Target / Mean**, **Weight of Evidence**, **Frequency / Count**, **Hashing**, and **Rare Label Grouping**.

## Scaling and reduction
**Min-Max Scaling**, **Z-Score Standardization** and **PCA / SVD** dimensionality reduction.

## Class imbalance
**Random Over-Sampling**, **Random Under-Sampling**, **SMOTE**, **SMOTE-ENN**, **SMOTE-Tomek** and **NearMiss**. Apply them to training rows only.

## Feature engineering
**Polynomial and Interaction Features**, **Cluster Distance Features (K-Means)**, **Relational Aggregation Features**, **Lag / Lead** offsets, **Rolling Window** aggregations and **Date/Time Component Extraction**.

## Text
**Whitespace Trimming**, **Case Normalization**, **Regex Parsing and Extraction**, **Tokenization**, **Stopword Removal**, **Stemming / Lemmatization**, **TF-IDF Vectorization** and **Sentence Embedding** (a Hugging Face transformer running in your browser).

## Images and audio
- **Images:** Resize, Channel Normalization, Spatial Augmentation and a Quality / Blur check. These read images imported through the Data Hub.
- **Audio:** Waveform Resampling and Mel Spectrogram Extraction.

On a remote kernel, steps that read browser-only media cannot run. See the limits in [Remote compute](/docs/remote-compute).

## Splitting and data checks
- **Dataset Split (Train / Val / Test)**, reproducible with a seed, and stratified by the target when you ask.
- **Data Valuation (KNN Shapley)** estimates how much each training row contributes.
- **Assert Not Null**, **Assert Value Range**, **Assert Unique Values** and **Feature Drift Detection** check data against an expectation.
- **IP Address Conversion** and **URL Parameter Parsing** for specialised string fields.

## Custom code
**Custom Code** runs your own Python on the data inside the graph when no built-in step fits.

## How PrepFlow differs from the Transform window
The Data Hub's [Transform window](/docs/transform-window) covers plain wrangling and compiles to SQL for larger tables. PrepFlow is for machine-learning preparation and fitted transforms, and it adds the target, splits and a graph you can reuse.`,
    },
  },
  {
    after: "pipelines",
    page: {
      slug: "pipeline-steps",
      title: "Pipeline Step Reference",
      description: "Every step you can put in a pipeline, grouped by job: reading data, preparing it, training and evaluating models, checking quality, refreshing and writing to outside sources, control flow and delivery.",
      readTime: "9 min read",
      content: `## How steps connect
A pipeline is a graph of **steps** joined by wires. Each step has typed ports, so the editor only lets you connect an output to an input that accepts it; a step with several inputs labels them (data, model, baseline and so on) so two wires cannot be confused. You can add steps from the **Steps** tab, drag a project asset (a dataset, a saved model, a PrepFlow workflow) from the **Assets** tab, or build from a template. See [Running pipelines](/docs/pipeline-runs-and-schedules) for how a pipeline is saved, published and run.

Steps that are deterministic can reuse their result when neither their settings nor their inputs have changed. Steps that run your code, train a model or talk to the outside world are never reused from a cache.

## Reading data
- **Read Dataset:** brings a dataset from the Data Hub into the pipeline. Choose which version to read: the latest ready version, or a pinned one.
- **Apply Recipe:** applies a saved Data Hub recipe (from the [Transform window](/docs/transform-window)) to a dataset.
- **Run PrepFlow:** runs a whole [PrepFlow](/docs/prepflow) workflow.
- **Use Model:** brings a trained model into the pipeline.
- **Use Fitted Preprocessing:** brings in preprocessing that an earlier step fitted.

## Getting data from outside
- **Fetch from URL:** downloads a file from a public address and only publishes a new version when its content changed.
- **Refresh from Kaggle:** follows a Kaggle dataset and downloads only when it has a newer version.
- **Refresh from Hugging Face:** follows a public Hugging Face dataset and downloads only when it has a newer commit.
- **Refresh from Database:** reads a table of a saved connection, only when its rows changed. It can read only the rows past a growing column, such as an id or timestamp, since the last successful run.

## Keeping a table current
- **New Rows:** passes on only the rows that arrived since the last successful run. With nothing new the step finishes without output and what depends on it is skipped, not failed. Deletions are not passed on.
- **Upsert Rows:** merges rows into a table by key. A row whose key exists replaces it, a new key is added, everything else stays. Merging the same rows twice gives the same table, so a retry cannot duplicate anything, and a change that adds nothing creates no new version. Large merges run inside the database engine and are written as Parquet, so a table can grow past what a tab holds as rows.
- **Replace Partitions:** replaces whole partitions. Rows of a partition that arrives again replace its old rows, and partitions that do not arrive stay. Unlike Upsert, a row that vanished from the source also vanishes from its partition, so re-running a time window gives the same table.
- **Run SQL:** queries the connected datasets and publishes the result as a new version. The upstream data is the table named \`data\`.

## Preparing data for ML
- **Split Dataset:** assigns every row to train, validation or test with a seed, adding a \`split\` column.
- **Fit Preprocessing:** fits a PrepFlow workflow on the training rows only, then applies it to validation and test rows. Held-out rows never influence the statistics.
- **Apply Preprocessing:** replays fitted preprocessing on another dataset without refitting.

## Training and evaluating
- **Train Model:** trains a neural network drawn in the [Model Builder](/docs/model-builder), in the browser, on the partitions a split produced. The model is stored in the browser and registered with a training record. It supports tabular and image data, classification and regression, and one or several outputs.
- **Train Classical Model:** trains one of the Model Builder's classical algorithms (linear and logistic regression, decision tree, random forest, AdaBoost, k-nearest neighbours, naive Bayes, SVM) and reports held-out metrics. These produce metrics only, not a model that can be deployed.
- **Evaluate Model:** scores a model on the test or validation partition and records classification or regression metrics. A head on a Hugging Face encoder is scored on its text or \`media_ref\` column, read through the encoder first (the step's **Input column** setting names it when the model did not record it).
- **Batch Predict:** adds a model's predictions to every row of a dataset. Every input row keeps its place and a \`row_id\`; rows with missing or non-numeric features are kept, left without a prediction and marked, unless you choose to fail the run.
- **Fine-tune Model:** continues training a trained model on new train rows. See [Fine-Tuning](/docs/fine-tuning).
- **Export Fine-tune Script:** writes a Hugging Face LoRA script and its data as an export bundle. DLWAY does not run it.

## Checking quality
- **Validate Data:** checks a dataset against the rules saved on it in the schema editor (range, unique, not-null), plus required columns, a minimum row count and extra rules. A broken rule fails the step, so nothing downstream runs on bad data, or, when set to warn, the run finishes "with warnings". The dataset passes through unchanged.
- **Quality Gate:** compares an evaluation's metrics with conditions you set, optionally against a baseline evaluation, and records approve or reject. A missing metric fails its condition. A rejection is not a failure: the step succeeds, and whatever depends on its decision, such as a package, is withheld while the run ends "gated". A baseline comparison is only made between comparable evaluations.

## Delivering results
- **Refresh Dashboard:** gives the [Dashboard](/docs/dashboard) new data after checking that its fields still match.
- **Build Package:** packages an approved model as a browser demo page and/or a model file with a hashed manifest, after a one-input smoke check. See [Packaging and export](/docs/deployment-packages).
- **Publish Deployment:** sends a deployment's newest build to where it is live: a Hugging Face static Space, a model repository or a Python Space, GitHub Pages, a GitHub repository for Streamlit, or the project folder. You choose the deployment (made in Deployment, which keeps the page, the settings and where it is live) and the place. With a model connected it publishes that model and, once it has, the deployment follows it; with none, it builds the deployment's own again. It builds and checks as Deployment does, a quality gate in front of it must approve this very model, and a failing check sends nothing and leaves what is live as it was. It changes something outside the project, so like **Write to Database** it is never retried by itself and never reused from an earlier run. See "Keeping a live page up to date" in [Deploying and publishing models](/docs/deployment-packages).
- **Save Files:** writes a dataset (as stored or as CSV), export files, a model or metrics into a folder inside the connected project folder. It needs the folder connected and permitted, never writes outside the chosen folder, never overwrites unless told to, and reports a file saved only after reading its size back.
- **Write to Database:** puts rows into a table of a saved connection. Writing must be allowed on that connection, and the connection's mode decides whether it asks, types, dry-runs or writes automatically. See [Database connections](/docs/database-connections).

## Your own code
**Run Code** runs JavaScript or Python over one or more datasets and publishes the rows it returns as new dataset versions. The step keeps its own copy of the script and only runs code whose exact content you have trusted. It runs in a worker created for the step, which separates it from the page but is not a security boundary. Code steps are never cached and never retried; cancelling terminates the worker. Python runs in the browser, or on an [attached kernel](/docs/remote-compute).

## Control flow
- **Branch:** sends a result down one of two paths by a condition, looking at the artifact itself or at another one wired to its test port (typically an evaluation). The path not taken produces nothing, and steps that depend only on it are skipped as "branch not taken".
- **Merge:** brings the paths back together. It runs when at least one input was produced.
- **Stop:** ends the run there, either successfully ("nothing new to process") or as a failure with your message. Put it on a branch so it only fires when that path is taken.
- **Run Pipeline:** runs another pipeline in the same project (its published version) and waits for it. Its parameters take the values given here, and one of its steps can be handed on as the result. A pipeline cannot run itself directly or through others, and nesting stops at three levels.

## Typical recipes
- **Incremental load:** Refresh from Database → Upsert Rows → Validate Data → Refresh Dashboard.
- **Retrain with a gate:** Read Dataset → Split → Train Model → Evaluate → Quality Gate → Build Package.
- **Retrain and keep a live page up to date:** Read Dataset → Split → Train Model → Evaluate → Quality Gate → Publish Deployment.
- **Keep a table current from a file:** Fetch from URL → Upsert Rows → Validate Data.

The Templates dialog builds these shapes for you from the assets you pick.`,
    },
  },
  {
    after: "pipeline-steps",
    page: {
      slug: "pipeline-runs-and-schedules",
      title: "Running Pipelines",
      description: "Drafts and published revisions, parameters, partial runs, schedules and dataset triggers, backfills, parameter sweeps, run history and comparison, retries, and the settings that govern them.",
      readTime: "8 min read",
      content: `## The pipeline library
**Pipelines** opens on a library of the project's pipelines, searchable and filterable by tag. From it you can create a pipeline, start from a **template**, **import** a pipeline file, put pipelines away in the **Archived** view (archived pipelines stop running on a schedule and nothing is deleted), and manage the tables that pipelines keep up to date.

Templates build a ready-made draft from the assets you pick: clean data then refresh a dashboard, retrain and evaluate a model, score new data with a saved model, train-gate-and-package, keep a table up to date from a source, load only what changed from a database, check a dataset before anything uses it, summarise with SQL then refresh a dashboard, train a challenger and compare it with the current model, and export a cleaned dataset to the project folder. A template never invents an asset and never embeds a credential.

## The editor
The editor shows the graph as a canvas or as an **outline**, with undo and redo. A palette offers **Steps**, and your project's **Assets** can be dragged straight on to the canvas. A node's configuration opens beside it, and each step summarises its settings on the card. Problems are listed rather than hidden: a **missing asset** (a dataset or model that has been deleted) offers replacement choices, and a banner tells you when a step is pinned to something that has since changed.

The pipeline is also available as plain text in the **Definition** editor, so it can be diffed, reviewed and shared.

## Draft, publish, run
- **Draft:** your working copy, saved as you go with the canvas positions.
- **Publish:** turns the draft into a numbered, immutable **revision**. Publishing when nothing executable changed does not create a new one.
- **Publish & Run:** publishes and starts a run. Runs always use a published revision, so what ran is always recoverable.

**Revision history** lists revisions and shows a graph diff between any two. A nested **Run Pipeline** step uses another pipeline's published version.

## Parameters
Parameters are named values you can change per run without editing the pipeline: a threshold, a dataset to read, a date window. Give each a name (letters, digits and underscores, starting with a letter), a type and a default. Bind a parameter to a step setting; a binding can only replace a setting that already exists with a value of the same kind, so a typo fails loudly instead of being ignored. A parameter is a value, never spliced into SQL, a shell command or code, and the settings that decide what code runs cannot be bound.

## Running
Before a run, an **estimate** panel states what can be measured: which datasets are read (version, rows, size), which steps use TensorFlow.js or run your own code, and a warning when a source has more rows than a later step accepts. It does not guess times.

- **Start from step** runs just part of a pipeline, reusing earlier results.
- The **run timeline** shows each step as it starts, succeeds, fails, is skipped (for example "branch not taken") or is withheld by a quality gate.
- **Run details** list each step's inputs, outputs and messages, including the datasets and models it produced, which are opened in their own modules.
- A step that failed in a way that can pass on its own (training, evaluation and similar) is **retried** with a growing wait. A step that runs your code is never retried.
- A run that writes to a database stops and shows what it is about to change, according to that connection's write mode. See [Database connections](/docs/database-connections).
- If you try to switch or close the project while a pipeline is running, the Studio asks whether to stop the run first.

Runs execute in your browser tab. They continue while the Studio is open and stop if the tab closes. A late result from a tab that lost its claim on the project cannot commit.

## Schedules and triggers
Open a pipeline's **Schedule** section to run it automatically:
- **Timed:** every minute, 5, 15 or 30 minutes, hour, 6 hours or day; **daily** at a time you choose; or a **cron** expression (the editor previews the next time it will fire).
- **When a dataset gets a new version:** pick the dataset to watch. Nothing runs for data that was already there when you turned it on.
- Give automatic runs their own parameter values; blank means the default.
- **Missed runs:** if the project was closed when a run came due, a new schedule either runs once to catch up or skips. The default for new schedules is set in Settings.

Because runs happen in the browser, a scheduled pipeline runs only while the Studio is open in a tab.

## Backfill
**Backfill** runs a pipeline once per window of a past period, oldest first: a number of days, weeks or months between a first date and a date to stop before (up to 60 windows). Each window is a normal run whose "from" and "to" parameters are its two ends, so a step's filter decides what a window means. Windows are half-open, so consecutive windows meet without overlapping, and dates are whole calendar dates counted in UTC. Pair it with **Replace Partitions** so re-running a window gives the same table.

## Parameter sweeps
A **sweep** runs the same published revision once per combination of values you list for one or more parameters (up to 12 runs), one after another. Each is a normal recorded run, steps that do not depend on the swept values are reused, and the results can be compared like any other runs. A pipeline with a **New Rows** step finds nothing new on the second run of a sweep, because the first run moved its position forward.

## History and comparison
Every run is recorded with its inputs, outputs, status and parameter values. **Compare** two or more runs side by side: parameters, evaluation metrics, a model's final training numbers and a quality gate's verdict, with the better value of a metric such as accuracy or loss marked. How many runs are kept is a setting, and **Clean up history** shows what it would remove before you confirm.

## Sharing and keeping files
- **Export** a pipeline as a definition file and **import** it in another project. Steps copied with Ctrl+C are plain pipeline-file text and paste into another pipeline.
- **Project folder** copies your pipelines into the connected project folder and can restore them from it.
- **Tables kept up to date by pipelines** lists the datasets that Upsert and Replace Partitions maintain. A table with many versions can be compacted, keeping only the newest ones you choose.

## Settings
Under **Settings → Data and pipelines**:
- **Runs kept per pipeline:** default 50 (5 to 200). Older finished runs are removed when a new one starts; runs in progress, and the run an incremental step needs, are always kept.
- **"Clean up history" keeps:** default 10 runs (1 to 100).
- **Tries for a step that could not start:** default 3 (1 to 5).
- **First wait before a retry:** default 2 seconds (1 to 60); each wait doubles, up to half a minute.
- **Missed runs for new schedules:** run once, or skip.

## Related
[Pipeline step reference](/docs/pipeline-steps), [Jobs and notifications](/docs/jobs-and-notifications), [Database connections](/docs/database-connections).`,
    },
  },
  {
    after: "dashboard",
    page: {
      slug: "dashboard-charts",
      title: "Building Charts and Dashboards",
      description: "How the Dashboard works in practice: pages, the field list and shelves, the 40-plus chart types, marks and formatting, filters, slicers, cross-filtering, drill-through, dataset versions and exports.",
      readTime: "8 min read",
      content: `## The workspace
The Dashboard has a **field list** (the dataset's columns, split into dimensions and measures), a **chart type palette**, **shelves** where you drop fields, and a canvas of chart widgets. A dashboard can have several **pages**: use **Add dashboard** to create one, and double-click a tab to rename it, or use the tab's controls to duplicate or delete it. Duplicated pages contain independent widgets.

Choose the dataset a chart reads from the dataset selector. A calculated field belongs to the dataset it was written for.

## Building a chart
1. Drag a **chart type** from the palette onto the canvas, or drop a field and let the Dashboard pick one.
2. Drag fields onto the shelves described below.
3. Click a measure to choose its aggregation: **sum**, **average**, **count**, **min**, **max** or **median**.
4. Move and resize the widget on the canvas. Each widget has edit and delete buttons.

### The shelves
- **Columns** and **Rows:** the axes (category on one, measure on the other)
- **Color:** a dimension that splits each category into its own series, with a legend
- **Size:** a measure that drives bubble or point size (scatter, packed bubble)
- **Shape:** a dimension that drives marker shape (scatter)
- **Detail:** dimensions that add granularity or labels without visual encoding
- **Tooltip:** extra fields that appear only in the tooltip
- **Play axis (scatter):** a dimension, such as year, whose values become animation frames with a Play button and scrubber

## Chart types
- **Tables:** Table, Matrix, Highlight Table
- **Comparison:** Column, Bar, Line, Clustered Column, Clustered Bar, Dual Line (two measures on independent axes), Combo (a line over columns), Bullet
- **Distribution and relationship:** Scatter (with optional bubble size), Histogram, Box Plot, Violin Plot, Packed Bubble, Word Cloud, Heatmap
- **Composition:** Donut, Stacked Column, 100% Stacked Bar and Column, Area, Treemap, Funnel, Waterfall, Decomposition Tree, Ribbon
- **Flow and time:** Network Diagram, Gantt
- **Maps:** Symbol Map, Choropleth (World countries or US states), Density Map, Azure Map
- **Single values:** Card, Multi-row Card, KPI, Gauge, Smart Narrative (a written summary of the data)
- **Controls:** Slicer and Button

Charts are drawn as sandboxed D3 visualisations, so a chart cannot reach the rest of the page.

## Marks and formatting
Each chart has a settings area with sections including General, Color and Style, Axis and Legend, Tooltip, Labels, Actions and Filters, and Analytics.
- **Sorting:** by value (high to low, low to high), by the axis itself (A to Z, 1 to 9, and reversed), or in data order.
- **Labels and totals:** show values, show the second measure in the label, show totals, show or hide the legend.
- **Number format:** a plain number or currency, with a display unit of auto (K, M, B), none, thousands, millions or billions.
- **Axes:** titles, minimum and maximum, logarithmic scale, and label colours.
- **Colour:** a palette, a gradient scale, or fixed thresholds, plus **Conditional formatting**. A **Color Vision Preview** shows the chart as people with deuteranomaly, protanomaly, tritanomaly or no colour vision would see it, so you can check it stays readable.
- **Backgrounds:** a colour or an image, and a title colour.

## Filters, slicers and interactions
- **Filters** have three scopes: this visual, this page and all pages. Drop a field in the zone you want, then click its chip to choose the operator and values. To change scope, remove the chip and drop it in another zone.
- **Slicers** are controls (shown as a list or as tiles) that filter the other charts on the page.
- **Cross-filtering:** click a bar, slice or point to filter the other charts on the page; click the same one again to clear the filter.
- **Drill-down:** with more than one dimension on Columns, clicking a mark descends to the next level of the hierarchy; the widget remembers the path so you can step back up.
- **Drill-through:** right-click a page tab to make it a drill-through target and list the field names it accepts (for example \`region, product\`). Then right-click a mark on another page and choose the target: the target page opens filtered to that value, with a **Back** pill to return.
- **URL actions** open a link built from a field, such as \`https://example.com/{field}\`.
- **Bookmarks** save the current filter, cross-filter and slicer state. Stories replay them; see [Calculations, parameters and stories](/docs/dashboard-calculations).

## Data versions and refreshing
A line under the toolbar says which **version** of each dataset the dashboard draws from. By default it follows the newest. **Pin** a version to hold the charts steady, or follow again to catch up. A [pipeline](/docs/pipeline-steps) can refresh the dashboard with new data using **Refresh Dashboard**, which checks that the dashboard's fields still exist first. If you edited the layout since the last refresh, a banner says so.

## Exporting
**Export data and chart settings** downloads the chart's data and its settings as JSON, so a figure can be reproduced or inspected. **Export PNG** captures the whole dashboard as \`dashboard.png\`, using the current light or dark theme. Wait for the charts to finish rendering first, or the export reports that a chart did not respond. Research figures include the provenance of the run that produced them.

## Training metrics and the Research module
Loss, accuracy and resource usage from a training run appear on the Dashboard while it runs. The [Research](/docs/research) module also publishes measured figures here as ordinary editable widgets, with frozen provenance for the run behind each one.

## Tips
- Keep one dataset per page where you can; it makes filters predictable.
- Put the dimension on Columns and measures on Rows for most comparison charts.
- Use **Detail** instead of Color when you want more points but a single colour.`,
    },
  },
  {
    after: "dashboard-charts",
    page: {
      slug: "dashboard-calculations",
      title: "Calculations, Parameters and Stories",
      description: "Write calculated fields with IF logic and scalar functions, add parameters that readers can change, build reference lines, trend lines and forecasts, and tell a story with bookmarks.",
      readTime: "6 min read",
      content: `## Calculated fields
Choose **New calculated field** in the field list. Give the field a name and an expression. The expression is evaluated for each row of the dataset, and the result is saved as a new dimension or measure (the Dashboard infers which, and you can override it). A calculated field belongs to the dataset it was written against.

### Syntax
- **Fields** are written in square brackets: \`[Unit Price]\`. A name without spaces or keywords can be written bare.
- **Literals:** numbers (\`10\`, \`.5\`), strings in single or double quotes, \`true\` and \`false\`.
- **Arithmetic:** \`+ - * / %\` and parentheses.
- **Comparison and logic:** \`=\` or \`==\`, \`!=\` or \`<>\`, \`<\`, \`<=\`, \`>\`, \`>=\`, and \`and\`, \`or\`, \`not\` (or \`&&\` and \`||\`).
- **Conditions:** \`IF ... THEN ... ELSEIF ... THEN ... ELSE ... END\`.

### Functions
\`ABS(x)\`, \`ROUND(x, digits)\`, \`SQRT(x)\`, \`LEN(text)\`, \`UPPER(text)\`, \`LOWER(text)\`, \`CONTAINS(text, part)\` (not case-sensitive), \`ISNULL(x)\`, \`IFNULL(x, fallback)\`, \`MIN(a, b, ...)\` and \`MAX(a, b, ...)\`.

### Examples
\`\`\`
[Revenue] - [Cost]
\`\`\`

\`\`\`
IF [Score] >= 90 THEN "High" ELSEIF [Score] >= 60 THEN "Medium" ELSE "Low" END
\`\`\`

\`\`\`
ROUND([Profit] / [Revenue] * 100, 1)
\`\`\`

The editor reports problems such as a missing bracket as you type. Because the expression runs per row, aggregate afterwards: put the calculated measure on a shelf and pick sum, average or another aggregation.

## Parameters
A **parameter** is a named value a reader can change without editing the chart. Create one from the Parameters pane as either:
- **Number range:** a minimum, maximum and step, with a slider.
- **List:** a fixed set of values, chosen from a dropdown.

Use a parameter in two ways:
- **In text:** write \`{name}\` in a chart title or axis title, such as \`Sales above {threshold}\`; it is replaced with the current value.
- **To swap a field:** bind a list parameter to a shelf slot so the reader chooses which column drives the chart. A parameter called Measure that lists Sales, Profit and Quantity lets one chart show any of the three.

## Reference lines and bands
Add a line at a **fixed value**, or at the **average**, **median**, **minimum** or **maximum** of a measure, with a label template where \`{value}\` is replaced by the resolved number. A **band** shades the region between two such values, for example between the average and a target. Reference marks are available on cartesian charts.

## Trend lines and forecasts
Under **Trend / Forecast** a chart can show:
- A **trend line**: linear, polynomial (degree 2 or 3), exponential or logarithmic
- A **moving average**
- A **forecast**: linear, exponential smoothing or moving average, drawn with a confidence band

These are simple fits computed from the aggregated data on the chart. Treat a forecast as an illustration, not a prediction you can rely on. Histograms can overlay a normal (Gaussian) curve, and scatter charts can show cluster centroids.

## Annotations
An **annotation** pins a marker and a short callout to one data point, such as "highest sales month". It points at a category value and a measure, and can take a colour.

## Bookmarks and stories
A **bookmark** saves the dashboard's current filters, cross-filter and slicer state under a name. A **story** is an ordered list of bookmarks, each with a caption. Add steps from your bookmarks, reorder them, write a caption for each, and press **Play story** to walk a viewer through the result one step at a time. Stories are replays of bookmarks, not separate copies, so editing the dashboard later does not leave the story behind.

## Putting it together
1. Build charts and add the filters and slicers a reader will need.
2. Save a bookmark for each view worth showing.
3. Make a story from those bookmarks and caption each step.
4. Pin the dataset version, or let a [pipeline](/docs/pipeline-steps) refresh the data on a schedule.

See [Building charts and dashboards](/docs/dashboard-charts) for the chart types and filters.`,
    },
  },
  {
    after: "deployment",
    page: {
      slug: "deployment-packages",
      title: "Deploying and Publishing Models",
      description: "Deploy a model you trained, or a Hugging Face model with a page for its task, shape the page and check it, download it or publish it to a Hugging Face Space, a model repository, GitHub Pages or your project folder, roll back, and use packages built by pipelines.",
      readTime: "9 min read",
      content: `## Where a deployment starts
Open **Deployment** and press **+ New**, or press **Deploy** on a model in the Model Builder, on a Fine-Tune result or on a model a pipeline run made. The start screen has two tabs:
- **Models you trained:** the models kept in the open project. A model that lives in the project folder is copied into this browser when you deploy it. If the list is empty, train one in the [Model Builder](/docs/model-builder) or save one from code with \`dlway.saveModel(...)\`.
- **A model file:** bring in a model made somewhere else: an **ONNX** file, a TensorFlow.js model (its \`model.json\` with the \`.bin\` files beside it), or the zip a **Teachable Machine** project downloads, with its labels. The files are read in this browser and go nowhere else. What a file says becomes the model's signature; what it cannot say (what the columns and the classes are called, how pictures were scaled, whether scores are probabilities) is asked for in **Inputs and outputs**. See "How the model runs" below.
- **A Hugging Face model:** put a public model in front of people without training anything. Search the Hub for a model that transformers.js can run, paste a model's ID or address, or start from a small one for each task. Before you choose, the card says whether it runs in a browser, the precisions it comes in and their sizes, its licence and whether it is gated. See "A Hugging Face model as a page" below.

Models that are not neural networks (trees, forests, support vector machines and the rest) are listed with a note on what each can be saved as: PMML, or ONNX for the ones that can be written in it. They cannot be deployed as a page yet.

Each deployment is listed on the left with its state (draft, ready, published or failing), what it builds and when. Packages built by a pipeline are listed below it. The line at the foot says what this project's deployments hold in the browser and links to **Manage storage**.

## The model and the page
DLWAY reads the model and the table it was trained on and writes down what goes in and what comes out: the fields with their types, ranges and categories, an image's size, the class labels, each output of a model with several. That is the model's **signature**, and everything below is made from it, so the page, the module and the checks cannot disagree about what the model takes.

Under **Inputs and outputs** you can correct it. (A Hugging Face model has **Model** here instead.) A fact that could not be found (the labels of a model saved from code, a field's range) is listed as a finding with one control to answer it. A blank required field is an error on the page, never a 0.

## Visitors enter their own values
A model trained on prepared data reads numbers a visitor does not have: a standardised income, a column of 0 and 1 for each plan. When the project knows how the data was prepared, Deployment can ask for the values as they are in your data (the income in money, the plan from a list, a date from a date control) and do the preparation itself, with the numbers it learned.

It finds the preparation in two places: a pipeline's **Fit preprocessing** step (it is found by following what the model was made from: the training run, the prepared data, the preparation fitted on the data before it), or the preparation a model was saved with. If it finds one, the **Inputs and outputs** section has **What visitors enter**, with the values in your data as the choice when they can be used, and the numbers the model reads as the other. The page, the Python apps and the CSV scorer all follow it.

- **What goes with the model:** filling missing values (mean, median, mode, a constant), standardising, min-max scaling, clipping and capping outliers, one-hot, ordinal and frequency encoding, grouping rare categories, case and spaces, the parts of a date, TF-IDF over a fitted vocabulary, and renaming. Steps that choose rows (filters, sorting, resampling) and training-only steps are left out, since there is one row to answer.
- **A blank** is allowed where the preparation fills it, and the model is given what it was trained with: the same answer as typing the average.
- **A scaled target** is given back in the units of your data.
- **A step that cannot go** (casting a type, binning, target encoding, a formula column, PCA, and others) is named, and visitors then enter the numbers the model reads.
- **Checked:** the Checks section runs the preparation beside the real fitted pipeline on made-up rows (each category, both ends of every range, a blank where one is allowed) and the numbers must match. Dates are read year first (2021-03-05) or month first (3/5/2021).
- **Scored on rows the model did not learn from:** when the model was evaluated (an **Evaluate** step, or a run in Model Builder) on the test rows of data that has a \`split\` column, the Checks section gives the page up to a thousand of those rows, as your data has them, and compares the score with the one the Evaluate step recorded. Two points apart is fine (more when only a sample of a large set is scored); further apart is a warning, because it usually means the page prepares its input differently from how the model was trained. It never stops a build. It is skipped, with the reason, when nothing recorded an evaluation, the data has no split, or the preparation changed the target for good (a log, an encoding). A page that takes the prepared numbers is scored on the prepared test rows. If the page runs from weights stored at 16 or 8 bits, the score is the smaller model's.

A text model whose text was tokenised in the preparation reads typed text the same way: the scheme and the vocabulary come from the preparation, not from DLWAY's own hashing.

## Make the page yours
**App** edits the page beside a live preview. The preview is the bundle itself, running in a sandboxed frame that cannot reach the Studio, so what you see is what ships.
- **Page:** the title, a tagline, the accent colour, the shape of the corners, light, dark or the visitor's own setting.
- **Blocks:** which parts appear and in what order: a header and a description, the form and the answer (always shown), examples, a batch tab that scores a CSV and offers the results as a download, the model's details and a disclaimer.
- **Inputs:** a number box or a slider, a drop-down, a switch, a text box, or a picture that can be dropped, chosen or taken with the camera. The Studio takes the photo and hands it to the page, because the sandbox has no camera of its own.
- **Examples:** type values in the preview and press **Add the current values** to make an example a visitor can click.
- **Words:** every visible string can be changed.
- **Works offline and can be installed:** the page keeps itself in the visitor's browser after the first visit.

## Targets
Each target is made from the same bundle.

| Target | What it is |
| --- | --- |
| Web app | A folder: \`index.html\`, \`app.json\`, the model as standard TensorFlow.js files, the runtime, sample inputs, a README. Host it anywhere. |
| Single HTML file | The same page as one file that opens from disk or an email. Best for small models. |
| Widget | \`<dlway-model src="…">\`, a web component that keeps its styles to itself, and an iframe that sizes itself. An example page is included. |
| JavaScript module | \`predict()\` with types written from the model, and snippets for plain JavaScript, React, Vue and Svelte. |
| Model files | The TensorFlow.js files and a model card, and the model as an ONNX file where it can be written as one. \`tf.loadLayersModel("model/model.json")\` loads the first with no DLWAY code. |

### Python targets
The same bundle as an app that runs in Python. The model runs on **ONNX Runtime** wherever it can be written as an ONNX file and that file has been held to TensorFlow.js's numbers (see "How the model runs"): a small install, with no TensorFlow. Otherwise it runs on Keras (tf-keras with TensorFlow), rebuilt from the layers and weights TensorFlow.js saved. Either way it gives the same numbers: each family of layers the Model Builder draws was compared with TensorFlow.js, on both.

| Target | What it is |
| --- | --- |
| Streamlit app | \`streamlit_app.py\`: a form with a control for each field as on the web page, examples, the answer with bars, a tab that scores a CSV, and a Dockerfile. |
| Gradio app | \`app.py\`: an interface with the same inputs and examples, and a CSV tab. |
| REST API | FastAPI: \`POST /predict\`, \`POST /predict/batch\`, \`GET /signature\`, \`GET /healthz\`, request types written from what the model takes, an optional \`X-API-Key\` (set \`DLWAY_API_KEY\`), and a Dockerfile. The documentation is at \`/docs\`. |
| Notebook | \`model.ipynb\`: loads the model, predicts, self-tests. It unzips the download itself on Colab or Kaggle. |

Each folder holds the model, \`dlway.json\`, \`tests.json\`, the page's description (\`app.json\`, which the apps read, so editing it changes the app), \`dlway_runtime.py\`, \`selftest.py\`, a pinned \`requirements.txt\` and a README. When an app starts it runs the bundle's test cases and shows a failure in place of the form, and the model's own files are checked against their hashes, so a damaged download is said, not answered with. A model that reads through a Hugging Face encoder, or takes audio, cannot be made into a Python app yet, and the card says why. An app on Keras needs TensorFlow, a large install (a few hundred megabytes), so a free host can take a minute to start one; an app on ONNX Runtime does not.

Keras 3 cannot read the layers TensorFlow.js writes, which is why an app on Keras pins tf-keras.

## How the model runs
The **Targets** section starts with a card, **How the model runs**:

- **In the browser** the page runs the model on TensorFlow.js, or, once the ONNX file is offered, on **ONNX Runtime Web**. ONNX Runtime Web is a 50 KB script and a 13 MB engine from jsDelivr (pinned, the script under an integrity hash, kept by the browser); TensorFlow.js is 1.5 MB. The answers are the same.
- **In Python** the apps run on ONNX Runtime wherever they can, and on Keras otherwise or when you ask for it.
- **Weights** can be stored as 32-bit numbers (as trained), 16-bit floats (half the size) or 8-bit integers (a quarter), in the standard TensorFlow.js way, which TensorFlow.js and the Python runtime both read. The card shows the size each saves and how far the answers move before you choose, measured on inputs made from the shape of what the model reads (not on your data's held-out rows, which a deployment does not keep: score a smaller model on your own data before relying on it). The ONNX file is written from the same numbers as 32-bit values, so it stays the same size.

An ONNX file is offered only after a check. DLWAY writes the model as ONNX (every layer the Model Builder draws is covered: dense, merge, normalisation, convolution and pooling in one to three dimensions, separable and transposed, embeddings, simple, LSTM and GRU layers, bidirectional wrappers), TensorFlow.js answers some inputs made from the shape of the model's input, and ONNX Runtime Web, running in a sandboxed frame like the preview, answers them again from the ONNX file, together with the bundle's own sample inputs. Every number has to agree. A layer the exporter does not know is named, and the model carries on as TensorFlow.js and Keras. Nothing under a page you published changes until you publish again.

### Bringing in a model file
**A model file** on the start screen takes an ONNX file or a TensorFlow.js model. The file is read here, and what it says becomes the signature: the shape of the input says whether it is a row of numbers, a picture (channels first, as PyTorch writes it, or last) or raw numbers; the operator that ends the model says whether its scores are probabilities. A file with several inputs, a size that is not fixed, a batch fixed above 1, weights kept in other files, or an output that is a list of maps cannot be made into a page, and the card says which and how to export it again (for PyTorch, \`external_data=False\`; for scikit-learn's skl2onnx, \`options={id(model): {'zipmap': False}}\`). A scikit-learn classifier's probabilities are read as probabilities, and its label is shown beside them. For an ONNX file there is no TensorFlow.js model to say what the sample inputs should answer, so ONNX Runtime does, when the file is brought in: they hold every copy of the page and every Python app to those answers, and they do not show that the model is right. A Teachable Machine download is opened, its labels become the classes, and its pixel values are set to the range -1 to 1.

## Checks
**Checks** runs when the page is built and says what passed:
- the inputs and outputs are known;
- the bundle loads in the runtime that ships with it;
- every output has the right form;
- sample inputs, made from the signature and never from your training rows, give the answers the Studio gave;
- the page runs in the preview.

It measures the download size, the load time and the time for one prediction on each back end the browser offers, and it warns about what looks like personal data in the examples, the page's words, the model card or the sample inputs; a model card with no licence or no limits; a design edited after training; and a large download. A failing check blocks publishing and says what to do.

## Download
**Download** gives each ticked target as a zip (the single file as the file itself). Each is a release too, kept in this browser.

## Publish
Publishing opens when the checks pass and the build matches the page as it is now.

### Hugging Face
**Sign in with Hugging Face** opens a popup, you agree on huggingface.co, and the Studio is signed in for a few hours; the section says when it ends and offers **Sign in again**. DLWAY asks only to make repositories in your account and reach the ones it made. Or **Use a token instead**: paste a token with write access, which is checked and the permission it lacks is named. The token stays in this browser and is sent only to huggingface.co. One connection serves the whole Studio, including the [Data Hub's](/docs/data-hub) Hugging Face step.
- **Static Space:** free for everyone. DLWAY makes a public Space in your account, fills it, and shows its address. Publishing again updates it so that it holds exactly the new release. A Space made with a token can only be updated with that token.
- **Model repository:** the model's files and card as a repository, for people who want the model rather than the page. Hugging Face keeps every earlier version in its history.

### GitHub Pages
A repository in your account with Pages switched on, made with the token in **Settings → Source Control**. A fine-grained token needs Contents (write), Pages (write) and Administration (write); a classic one needs the \`repo\` scope. The repository is public, which a free account needs for Pages.

### A Python Space on Hugging Face
The Gradio app runs as a Gradio Space; the Streamlit app and the API run as Docker Spaces. Hugging Face sells the compute these Spaces run on: **creating a Gradio or Docker Space needs a paid plan** (PRO, or Team or Enterprise for an organisation), which the card says before you start. A static Space is free. The Space takes a few minutes to build the first time, since it installs TensorFlow.

### GitHub, then Streamlit Community Cloud
The Streamlit app is pushed to a public repository in your account, with the token in Settings. Streamlit has no way to make an app from outside its own page, so you finish there: open share.streamlit.io, choose *Create app*, then *Paste GitHub URL* and paste the address the card gives you (the repository's \`streamlit_app.py\`). Nothing here is hosted by DLWAY.

### Project folder
The files are written to \`deploy/<name>/\` in the open project folder, replacing that folder as a whole, so your own source control and CI pick them up.

### Releases, roll back, newer models
Each publish is a release. The live release and the one before it are kept for each place, with the latest build, and older ones are let go when a new one is made. **Roll back to this** sends a kept release again. When the model is trained again from the same design, or fine-tuned, a banner offers the newer model with its accuracy beside the current one, and **Update to it** points the deployment at it; what is live stays as it is until you publish. The list marks such a deployment **Out of date**.

**Share it** shows the live address, a QR code, the iframe and web-component code with the address in it, and a picture for link previews (the social card) to download and put next to the page.

### Taking it down
**Unpublish** deletes the Space or repository, or switches Pages off (the GitHub repository stays). If Hugging Face does not let a sign-in delete, the screen links to the Space's settings page and does not ask for a wider permission.

DLWAY hosts nothing. The page lives in your account until you take it down, and anyone who can open it can also download the model.

## A Hugging Face model as a page
A model from the Hub is deployed as a page with the form its task needs, and is published, downloaded and rolled back like any other deployment. The model runs in a web worker in the visitor's browser, on the graphics chip (WebGPU) where that suits and on the processor (WebAssembly) otherwise. What a visitor enters stays on their device; the model's files come from Hugging Face the first time, and the browser keeps them.

| Task | The page asks for | And shows |
| --- | --- | --- |
| Text classification, fill in the blank, audio classification | a text, or a sound | the likeliest answers with bars |
| Zero-shot text and picture classification | a text or a picture, and the labels to sort it into | the labels, scored |
| Entity recognition | a text | the names marked in the text, one colour to a kind |
| Question answering | a question and a passage | the answer, marked in the passage |
| Summarisation, translation, captioning | a text or a picture (and, for a model that translates between many languages, the two languages) | the text |
| Chat and text generation | a message, in a conversation that goes on | the answer, written as it comes, with a Stop button |
| Speech to text | a sound file, or the microphone (the visitor presses **Record**) | what was said, with when if asked |
| Object detection | a picture | a box drawn on it for each thing found |

The sections of such a deployment:
- **Model:** what the Hub says (runs in a browser, licence, gated, the commit the page is pinned to), how it runs (the processor, the graphics chip or automatic, and the precision on each, with its size), the task's settings (a visitor can change the ones marked), and where the files come from. A first visit costs what the card says; a page asks before it downloads more than 40 MB.
- **Copy the model into the page:** the model's files are published with the page, so it does not depend on the Hub. The page is then as large as the model. A gated or private model cannot be copied, since its owner has not said everyone may have it, and GitHub does not take a file over 100 MB.
- **App** and **Publish:** as for a trained model: the title, look, words, examples and model card, then a Hugging Face static Space, GitHub Pages, the project folder, or a download. There is no model repository to make (the model is on the Hub already), and the web component is for trained models; an iframe embeds the page, and asks for the microphone or camera only when the page uses it.
- **Checks:** whether transformers.js can run it, that the precisions chosen are in the repository, that a visitor is allowed to download it, the licence, what a first visit downloads, and that the bundle is whole. **Run the model in the preview** loads it and asks it a question of its own, on this device.

The page is pinned to the commit of the model it was set up with, so it does not change when the model's owner changes the model; **Use the latest** moves it. If the owner deletes the model, a page that loads from the Hub stops working, which is what copying the files in prevents.

### The Python apps of a Hugging Face model
**Targets** can also hand the model on as a Streamlit app, a Gradio app or a REST API that runs it with transformers and PyTorch on a machine you run it on. They cover every task the page serves, and ask for what the task needs: a text, a picture or a recording, and besides it the labels to sort into (zero-shot text and picture classification), the question and the passage it is about, the languages of a translation by a model that knows many, or how sure a box must be (object detection, which draws the boxes on the picture). The settings you chose for the page (the labels it starts with, how many answers are listed, how long an answer may be, the instructions to a chat model) are the app's starting values. Audio needs ffmpeg. Summarising, translating, answering questions and captioning use transformers 4.57.6, the last version that still has those pipelines (transformers 5 removed them), and their Gradio apps the newest Gradio that works with it; the app's requirements say so. They are downloads: DLWAY does not publish them to a Space.

## Packages built by pipelines
A pipeline's **Build Package** step turns a trained model into a package: a browser demo page, the model file, or both, plus a \`manifest.json\` that lists every file with its hash. Before packaging it checks the model with one input in a worker (unless you turn the check off). Rebuilding the same model the same way gives the same package hash. Put a **Quality Gate** in front of it: with a gate's decision connected, the model is packaged only if the decision approves that very model, and a rejection ends the run as "gated". Packages are listed on the left of Deployment with a **Download .zip**, and can open the packaged model as a deployment.

## Keeping a live page up to date
A deployment you published once can be kept current by a pipeline. The **Retrain a model and keep a live page up to date** template (in **Templates**) reads a dataset, trains a model graph, evaluates it, passes it through a **Quality Gate** and ends in **Publish Deployment**, which builds the deployment you pick with the new model and sends it to the place you chose. Schedule the pipeline and the page follows the data.

- **Nothing is sent unless everything passes:** the gate must approve this very model, and the build must pass the same checks as the Deployment section's. A refusal or a failure ends the run with the reason and leaves what is live exactly as it was.
- **What is sent is what you set up.** The page, the corrections to what the model takes and gives, how the model runs and how its weights are stored are read from the deployment, so editing them there changes what the next run publishes. Once the new model has been published, the deployment follows it, and the banner that offers a newer model clears.
- **Hugging Face needs a connection that is still good.** A token you pasted in **Deployment → Publish** does not run out, which is what a run with no one there needs. A sign-in lasts a few hours: when a run you started by hand finds it has run out, the step asks for one click to sign in again and goes on; a scheduled run cannot ask, so it stops and says to paste a token or sign in and run again. GitHub uses the token in **Settings → Source Control**.
- **It is never retried by itself and never reused:** running it again publishes again. Each publish is a release, so an earlier one can be sent again from the Deployment section.

A package is a ready-to-use file set, not a running endpoint. Packages are kept in this browser's storage; **Manage storage** opens the Projects **Storage** tab, where each is listed with its size and can be deleted. Deleting one does not affect files you downloaded or published, and the model it was built from stays.

## Gate conditions
A quality gate compares an evaluation with thresholds you set, or with a baseline evaluation. For classification you can use accuracy, macro and weighted precision, recall and F1; for regression, the error and fit metrics the evaluator reports. A missing or undefined metric fails its condition, and a baseline comparison is only made when both evaluations used the same task, partition, classes and dataset version. See [Pipeline step reference](/docs/pipeline-steps).

## Data and privacy
Building, checking and previewing run in your browser; nothing is uploaded until you publish, and then it goes from your browser to your own Hugging Face or GitHub account. A model that reads text or pictures through a Hugging Face encoder downloads that encoder the first time. A Hugging Face model's page is the same: what a visitor enters stays on their device, and the model's files come from the Hub (or from the page, if you copied them in). Asking the Hub about a model sends only its name, and your token if you have connected one, straight to Hugging Face. See [Privacy and storage](/docs/privacy-and-storage).`,
    },
  },
  {
    after: "ai-copilot",
    page: {
      slug: "copilot-agent",
      title: "AI Copilot Reference",
      description: "Providers and keys, chat and agent mode, the tools the agent can use and which ones ask first, slash commands, DLWAY.md memory, hooks, custom agents and commands, MCP servers, undo and spending limits.",
      readTime: "8 min read",
      content: `## Open the Copilot
Open the Explorer and choose **AI Copilot** in the sidebar, or press Ctrl+Shift+A. It has two modes, **Chat** and **Agent**, a message box with slash commands, a transcript that shows each tool call as a card, and a cost footer.

## Connect a provider
Under **Settings → AI → Provider and model**, create a connection:
- **Anthropic**, **Google Gemini**, **OpenAI** and **DeepSeek**, each with its own endpoint and key
- **Anthropic-compatible** or **custom OpenAI-compatible** services, where you enter the base URL yourself. For a service that speaks Anthropic's Messages API (for example Kimi Code), enter its base URL and the model name and key that service issued. Agent mode works with these.

Choose the model and use **Test connection**. The key stays in session memory unless you enable **Remember key on this device**. Model calls pass through the DLWAY backend, and the agent's tools (reading and editing files, running code) run in your browser.

## Ollama and other model servers
Select **Custom OpenAI-compatible** and enter the server's API base URL, model ID and key:

| Server | Example base URL | Model and key |
| --- | --- | --- |
| Ollama | \`http://localhost:11434/v1\` | A model you have pulled; use \`ollama\` as the key for local Ollama, which ignores it. |
| LM Studio | \`http://localhost:1234/v1\` | A model served by LM Studio; use its configured credential, or a nonempty placeholder if authentication is disabled. |
| vLLM or another compatible server | \`https://models.example.com/v1\` | The model ID and credential configured by its operator. |

Use **Refresh models**, select an available model ID, then **Test connection**. DLWAY calls the server's chat-completions endpoint; it does not download or start models. Chat, structured JSON, images and tool use depend on the server and model. The connection test checks structured JSON; test the features you need with your chosen model.

These URLs are reached from the DLWAY backend. \`localhost\` refers to that backend's machine or container, and cannot reach a hosted user's laptop. Run DLWAY alongside your local server, configure an address reachable from your backend, or use an approved company gateway. Production blocks private AI hosts by default; the installation operator can explicitly enable \`AI_PROVIDER_ALLOW_PRIVATE_HOST=true\` for an installation that needs them. Development permits them automatically. Industry deployments require approved HTTPS origins, approved models and server-managed internal credentials, even when the underlying model server is Ollama.

See the server documentation for [Ollama](https://docs.ollama.com/api/openai-compatibility), [LM Studio](https://lmstudio.ai/docs/developer/openai-compat), or [vLLM](https://docs.vllm.ai/en/latest/serving/online_serving/openai_compatible_server/).

The built-in model list names Claude Opus 4.8 (most capable), Claude Sonnet 5 (recommended) and Claude Haiku 4.5 (fastest); you can switch model mid-conversation with \`/model\`.

## Chat and Agent
- **Chat** answers questions about your code and data in the context of the open files.
- **Agent** runs a loop in your browser: it plans, calls tools, reads the results and continues until the task is done or it reaches the maximum iterations per turn. The server route only relays model calls.

## What the agent can use
Tools are grouped by how much they can change:
- **Read only (no prompt):** read file, list files, glob, grep, git status and diff, diagnostics, open in editor, web fetch, web search, read notebook, read the todo list, the pipelines tools that list, inspect, summarise runs, and show operations and assets, and the deployment tools that **list** and **show** deployments and **check** one (a check builds the page in memory and sends nothing anywhere).
- **Edits (asks, unless you auto-approve edits):** write file, edit file, multi-edit, edit notebook, **save a pipeline draft** (a draft is saved, never published or run) and **make a deployment** for a trained model (a record: nothing is built or published).
- **Execution (asks):** run Python (in the browser, or on an [attached kernel](/docs/remote-compute)), **run a pipeline**, which starts real work, and **publish a deployment**, which builds it, runs every check and sends it to a Hugging Face, GitHub or project-folder place you name, using the connection kept in this browser. The agent cannot sign in or paste a token for you.
- **Spawning (asks):** start a **subagent** (the task tool) to work on a side task with its own context.
- **Planning:** the agent can present a plan with \`exit_plan\` and wait for your approval before changing anything. In plan mode only read-only tools are available.

The todo list keeps multi-step work visible while it runs.

## Permission modes
Under **Settings → AI Copilot → Agent mode**, choose how far the agent acts alone:
- **Ask before every mutation**
- **Auto-approve edits, ask for execution**
- **Auto-approve everything**

Read-only tools never ask. When a card asks, you can allow once, deny with a reason or "always allow" that tool for the session. Denying a call tells the agent so, and it adapts.

## Undo, checkpoints and context
- **Checkpoints and diffs:** before the first change to a file in a turn, the original is captured. \`/undo\` reverts the last turn's changes, and each edit shows a diff.
- **Compaction:** when the conversation grows large, \`/compact\` (or automatic compaction) summarises it to free context.
- **Images:** you can attach images for models that read them.
- **Resume:** \`/resume\` returns to a previous session.

## Slash commands
Type \`/\` to open the list. The built-ins are:
- \`/help\`, \`/clear\`, \`/new\`, \`/compact\`, \`/cost\`, \`/model\`, \`/status\`, \`/memory\`, \`/permissions\`, \`/resume\`, \`/todo\`, \`/undo\`, \`/settings\`, \`/export\`
- \`/init\`: generate a \`DLWAY.md\` project memory file
- \`/review\`: review the changes against git HEAD
- \`/fix\`, \`/explain\`, \`/test\`, \`/doc\`: act on the active file

## Project memory: DLWAY.md
A \`DLWAY.md\` file at the project root is read at the start of every conversation, so the agent knows your conventions. A \`DLWAY.md\` inside a folder is picked up when the agent touches files there. Memory files can include other files with \`@path/to/file\`. **User memory** in the Agent mode settings applies across every project.

## Hooks
Hooks run automatically around the agent's actions. Declare them in a \`## Hooks\` section of \`DLWAY.md\`, with a subsection per trigger and a bullet per action:

\`\`\`
## Hooks

### After write_file
- Run \`print("file written")\`
- Check types

### Before run_python
- Block if the input contains \`os.remove\`

### On SessionStart
- Remind me to check the data version
\`\`\`

Events are PreToolUse, PostToolUse, UserPromptSubmit, Stop, SubagentStop, PreCompact, SessionStart, SessionEnd and Notification. A hook can run Python, run diagnostics, block a call that contains a keyword, or show a message. A browser has no shell, so a hook that names a command-line tool such as a linter can only show its text; it does not pretend to run it. Hooks time out after ten seconds.

## Custom agents and commands
- **Custom agents** are Markdown files in \`.dlway/agents/\`. The front matter sets a \`name\`, \`description\`, the \`tools\` the agent may use and an optional \`model\`; the body is its system prompt.
- **Custom commands** are Markdown files in \`.dlway/commands/\`. The file name becomes the slash command, an \`argument-hint\` can be given, and \`$ARGUMENTS\` in the body is replaced by what you type after the command.

## MCP servers
**Settings → AI Copilot → MCP servers** adds extra tools over the Model Context Protocol. The browser can use servers that speak SSE over HTTP; stdio servers need a subprocess, which a browser does not have. The server must send CORS headers that allow the Studio's origin, and many servers built for command-line clients do not do that out of the box. MCP tools are not offered in plan mode.

## Costs
**Settings → AI Copilot → Spending limits** shows what Copilot has cost so far and lets you set a **daily** and a **monthly** budget in US dollars. \`/cost\` prints the token and cost breakdown of the current session.

## Privacy
Only the text of your messages and the tool results you allow are sent to the provider you chose. Nothing is sent until you send a message. See [Privacy and storage](/docs/privacy-and-storage).`,
    },
  },
  {
    after: "privacy-and-storage",
    page: {
      slug: "settings-and-account",
      title: "Settings and Account",
      description: "Every Settings section explained: account and security, appearance, editor, shortcuts, data and pipelines, notifications, compute, source control and the AI Copilot options.",
      readTime: "5 min read",
      content: `## Opening Settings
Press Ctrl+, or choose the gear at the bottom of the sidebar. Sections are grouped as **Account**, **Workspace** and **AI**. Many places in the Studio link straight to the section that explains a setting.

## Account
- **Profile:** who is signed in to DLWAY in this browser.
- **Security:** two-factor sign-in with an authenticator app (TOTP) and your password.
- **Connected accounts:** outside accounts linked to this one, such as GitHub and Google sign-in.

Sign-in uses short-lived access tokens with refresh rotation, and password reset is by email.

## Workspace
- **Appearance:** light, dark, or follow your system.
- **Editor:** font family (Fira Code, Cascadia Code, JetBrains Mono, Consolas or the system monospace), font size, word wrap, line numbers, cursor style, line highlight, format on paste and format on save.
- **Keyboard shortcuts:** rebind any Studio shortcut, or **Reset All**. See [Keyboard shortcuts](/docs/keyboard-shortcuts).
- **Data and pipelines:** how much automatic analysis the Data Hub shows (Off, Quick or Complete), how many pipeline runs are kept, how stubbornly failed steps retry, and what a new schedule does about missed runs. See [Running pipelines](/docs/pipeline-runs-and-schedules).
- **Notifications:** alerts for jobs that finish while you work elsewhere. See [Jobs and notifications](/docs/jobs-and-notifications).
- **Compute:** where Python runs, in this browser or on a Jupyter or Kaggle kernel you attach. See [Remote compute](/docs/remote-compute).
- **Source control:** the identity, token and remote used by the git client: remote URL, GitHub username, personal access token, commit author and email, and the **CORS proxy** that remote operations go through. See [Source Control](/docs/source-control).

## AI
- **AI controls:** enable or disable each AI feature globally or for the current project.
- **Provider and model:** the provider, endpoint, model and key, including local or remote compatible model servers. The connection is shared by Copilot, Studio Agent and Research.
- **Studio Agent:** task limits, shared usage, data sharing, history and project memory.
- **Agent mode:** enable the tool-use loop, the permission mode, the default model, the maximum iterations per turn, and user memory applied across projects, plus hooks.
- **Spending limits:** daily and monthly budgets.
- **MCP servers:** extra tools over the Model Context Protocol.

See [AI Copilot reference](/docs/copilot-agent).

## Company accounts
Personal accounts do not see **Industry policy** in desktop or mobile settings, global search, or direct settings links. Company accounts use server-managed organization membership; a personal account cannot grant itself industry access in Settings. An installation operator creates the organization, and its owner or administrators add existing accounts as members or administrators.

Company members can view their applied boundary and connect an approved company gateway. Owners and administrators can edit organization policy and manage membership; only owners can manage administrator membership. Company installations also show the industry section when installation policy applies without organization membership. Installation restrictions always take precedence, and policy and membership changes are authorized on the server.

## Where settings are stored
Editor, pipeline and notification preferences are stored in this browser. They do not follow you to another browser, but your account does. Credentials you ask to be remembered are held in this browser's storage; the Hugging Face token never goes to the DLWAY server, and Kaggle and database credentials are encrypted on the server. See [Privacy and storage](/docs/privacy-and-storage).`,
    },
  },
  {
    after: "research",
    page: {
      slug: "research-guide",
      title: "Research Guide",
      description: "Step through the Research module from sources to results: adding papers, review, configuration, generating and running code, figures, exporting a ZIP, supported models, limits and recovery.",
      readTime: "9 min read",
      content: `## What Research does
Research turns a paper into an editable project: it reads the PDFs, shows you what it found and where, lets you settle conflicts and override settings, writes concrete code, runs it and produces measured figures on the Dashboard. It is a reproduction workflow. A generated project, a successful run and a reproduced published result are three different claims, and the module labels each separately.

Research appears in the sidebar and in **New Project → From research papers**. To explore it without a paper or an AI key, choose **Load original tutorial**, a complete public-domain specification you can generate, train and chart.

## The workspace
One research session is open at a time. The header holds the session switcher, **Import** and **New research**. A **stage rail** runs Sources, Review, Configuration, Generate and run, Results. Each stage shows what is saved ("1 decision needed", "Generated, not run", "Smoke results only"), and only a completed check or run earns a success mark. Experiment and target selectors in the rail apply to every stage. Any **Evidence** link opens a reader beside the stage showing the cited quote, the line in the extracted text and, when the PDF is stored, the rendered page.

## 1. Sources
Drop PDFs, or fetch from an arXiv identifier, abstract page or PDF address, or paste text that has no PDF. Scanned pages are read on this device with OCR; **Inspect text** lets you read a page again, correct it by hand, or (when allowed in Settings → Research) have your AI provider read it from a picture. Mark exactly one included document **primary**, its **supplements**, and background papers **reference**. Reference papers cannot supply this experiment's hyperparameters. A source can be excluded or removed; either detaches the current specification until the next analysis.

Before anything is sent, the stage names the provider and shows the session's request and token budget. Set up the provider under Settings; the key stays in memory unless you choose **Remember key**.

## 2. Analyze and review
Choose **Analyze sources**. Each stage is saved as it validates, so a retry reuses finished work. In **Review**, settle competing values under **Decisions**, check each experiment's operations and inferred shapes, and read what had to be assumed. Evidence opens the exact preserved span. Quotes must match the supplied text exactly, and one repair attempt is allowed before a failure is reported.

## 3. Configuration
Every setting is listed with where its value came from (the paper, a default, or your override). Filter by name or origin, and open a setting's **audit** for its rule, reported candidates, override history and the code that consumes it. Edits form a draft: **Apply configuration and regenerate** creates a new specification revision, and **Discard changes** drops the draft. An unresolved conflict blocks generation.

## 4. Generate and run
**Generate** writes the project files. For files you edited, choose **Keep** or **Replace**. Open Code to read them; the Model Builder shows the pinned architecture, and Research code stays authoritative. The reproduction ladder beside the stage states separately whether the project is generated, smoke-checked, fully run and published.

- Run a synthetic **smoke** check first. It is labelled as smoke wherever it appears.
- For a **full** run, bind complete data, the feature order, labels, class order and split protocol. Complete Data Hub CSV, TSV, JSON or derived versions can be copied in; remote, Parquet and preview-only sources must first be materialised into a supported format.
- A run's measured history is drawn as it arrives.
- A project holds one generated project. After a newer specification revision, run actions wait until you generate again.

## 5. Results and figures
Results lists runs. Each shows its metrics, training history and confusion counts, which figure intents it could fill (with the reason for each one it could not), and its frozen configuration and hashes. Completed evaluations create Dashboard figures automatically, even when Research and the Dashboard are not on screen. Figures are normal editable widgets; your edits to titles, palettes and position are kept when figures are regenerated. Deleted figures stay deleted unless you choose **Restore deleted figures**.

Figure types are learning curves, complete confusion matrices, single-run method comparison bars, regression predictions and residuals, and ROC and precision-recall curves when the positive class is declared. Curves are never smoothed or invented, and numbers reported in the paper stay separate from your measurements.

## What it can generate
- **Tabular MLP** classifiers and regressors
- **Small image CNNs**
- **Residual or branched** classifiers with add and concat
- An explicit **logistic-regression** baseline

in **PyTorch**, **TensorFlow.js** (CPU) or **scikit-learn**, depending on the family. Supported neural operators are dense, conv2d, max and average pooling, flatten, global average pooling, ReLU, tanh, sigmoid, softmax, dropout, batch normalisation, add and concat. Anything else fails explicitly instead of producing a model that looks right and is not. Full tabular runs use numeric features with training-only standardisation; image full runs use train, validation and test class folders at the model's exact dimensions; browser full runs support tabular JSON rows.

## Running outside the browser
Generated PyTorch and scikit-learn projects run with Python 3.11 or newer:

\`\`\`
pip install -r requirements.txt
python train.py --config configs/smoke.json --run-id smoke
python evaluate.py --run-id smoke --split test
python plot_results.py --run-id smoke
python self_test.py
\`\`\`

TensorFlow.js projects use Node:

\`\`\`
npm install
node train.mjs --config configs/smoke.json --run-id smoke
node self_test.mjs
\`\`\`

For paper data, use \`configs/effective.json\` and a fresh run ID. Passing self-tests prove the template works on its fixture, not that it reproduces a published accuracy.

You can also submit a frozen snapshot to an attached Jupyter kernel. Training runs in two-epoch segments; **Resume next segment** continues from saved optimizer and random state, and **Reconcile remote run** checks artifacts after a disconnect without restarting. Snapshots are limited to 1 MiB of encoded text. See [Remote compute](/docs/remote-compute).

## Export and import
**Export a Research ZIP** to move code, configuration, specification revisions, runs and Dashboard formatting and data to another machine; including original PDFs is optional. **Import** needs no AI connection. ZIPs exclude credentials, and every path and checksum is validated before import.

## Limits
- Up to 10 sources per session, 25 MiB per PDF, 200 pages per document and 500 pages per session
- One primary reproduction experiment at a time
- Textless pages need supplied text or must be excluded
- Multi-paper comparison, generic attention, OCR extraction and arbitrary model families are not supported yet
- Local writes require the tab that owns the project; a second tab is blocked

## Recovery
Interrupted work is durable while the Studio is open. If a folder publication was interrupted, **Recover folder publication** restores the files safely and can be run repeatedly. Failed figure jobs show their diagnostic and a retry in the [Job Centre](/docs/jobs-and-notifications).

## Related
The shorter overview is [Research](/docs/research). Follow [Turn a Paper into a Running Experiment](/tutorials/research-paper-to-experiment) for a worked example.`,
    },
  },
  {
    after: "settings-and-account",
    page: {
      slug: "troubleshooting",
      title: "Troubleshooting",
      description: "Fixes for the most common problems in DLWAY: a project blocked by another tab, files that will not import, snapshots that look incomplete, remote kernel errors, pipelines that do not run, and slow or failing training.",
      readTime: "6 min read",
      content: `## Projects and storage
### "This project is open in another tab"
Only one tab may edit a project. Close the other tab, or press **Work here instead** in the blocked one. See [Projects](/docs/projects).

### I cannot save a project to a folder
Saving to a folder needs a Chromium browser (Chrome, Edge, Brave and similar). Firefox and Safari keep projects in the browser's own storage, which is fully supported but is not a folder you can open in a file manager.

### Storage is full or slow
Open the Data Hub's **Local Storage** view. Remove files no dataset references, delete data you no longer need, or run the project cleanup, which shows what it will remove first. See [Profiles, versions and lineage](/docs/profile-versions-lineage).

## Importing data
### A file imported but shows as binary or will not preview
Some formats are stored but not read: Python pickles (.pkl, .pt, .pth, .joblib) are never opened because loading them can run code, and ONNX models are previewed rather than loaded. Convert to SafeTensors, NumPy or Parquet.

### A large file fails or is cut off
Formats DuckDB cannot read natively are limited to 16 MB or 200,000 rows. Convert to Parquet or CSV. Large CSVs use a streaming parser that needs UTF-8, a header row and double quotes. See [Importing data](/docs/importing-data).

### The same file keeps being flagged as a duplicate
DLWAY compares file content. Choose **Keep copy** to import it again, or **Link it** to point a new dataset at the existing bytes.

### A database table looks incomplete
Live previews show only the first rows, and snapshots are capped at 25,000 rows and say when they were truncated. Transform refuses a live preview; import a snapshot first. See [Database connections](/docs/database-connections).

### A Kaggle or Hugging Face import fails
For Kaggle, reconnect your account (the last check's result is shown), and make sure you are signed in to DLWAY. For Hugging Face, a gated dataset needs its terms accepted on huggingface.co and a valid \`hf_\` token; the message says which of the two is missing.

## Remote compute
- **"The kernel is busy":** the kernel runs one request at a time. Wait for the current run, or press **Stop**.
- **A connection to a local server is refused:** the server must allow the DLWAY origin. Public servers go through the relay, which refuses private addresses.
- **A run stopped after about two minutes:** streams last up to 120 seconds (290 through the relay). Use the provider's own jobs for long training.
- **"Too many changes to sync":** a run uploads at most 300 files or 4 MB of changed text. Turn sync off, or reduce the number of changed files.
- **A PrepFlow run on the kernel is refused:** image steps that read browser-only media cannot run remotely. Run in the browser, or materialise the images first.

See [Remote compute](/docs/remote-compute).

## Training
### Training is slow
Training uses WebGPU where available and WebGL otherwise. Check [Browser requirements](/docs/browser-requirements), close other GPU-heavy tabs and lower the batch size. The Model Builder's **Resources** tab shows the memory the run needs.

### The Model Builder warns about memory before training
It compares the estimate with a budget. The browser cannot report GPU memory, so the budget starts as an assumption; set your GPU's real figure in **Resources**. **Apply & train** makes the suggested changes, **Train anyway** leaves the model alone.

### The browser runtime is unavailable for my graph
Graphs that use Hugging Face blocks produce a Python script instead of running in the browser. Open the **Code** tab to take the script and notebook. See [Visual Model Builder](/docs/model-builder).

## Pipelines
- **A scheduled pipeline did not run:** schedules run only while the Studio is open in a tab. A missed run either catches up once or is skipped, as set under **Settings → Data and pipelines**.
- **A step says "branch not taken" or was skipped:** a Branch, New Rows with nothing new, or an earlier stop left it with nothing to do. This is not a failure.
- **A run ended "gated":** the Quality Gate rejected the model, so packaging was withheld.
- **New Rows finds nothing on the second run:** a successful run moves its position forward, so running again straight away finds no new data. This also affects parameter sweeps.
- **A write to a database waits for approval:** that connection's write mode is Ask, Type to confirm or Dry run first. See [Database connections](/docs/database-connections).

See [Running pipelines](/docs/pipeline-runs-and-schedules).

## Dashboard
- **PNG export says a chart did not respond:** wait for every chart to finish drawing, then export again.
- **A chart is empty after a dataset changed:** check the dataset version under the toolbar, and whether a calculated field refers to a column that was renamed.

## AI Copilot
- **A tool call never appears:** in Ask mode the agent waits for your approval. Look for the approval card.
- **An MCP server cannot connect:** only HTTP servers that speak SSE work in a browser, and the server must allow the Studio's origin.
- **A hook did not run a linter:** hooks cannot run command-line tools in a browser; they show their text instead. Use a Python hook or the diagnostics hook.

## Still stuck?
Use the [contact page](/contact) and tell us the module, what you expected and what happened.`,
    },
  },
];
