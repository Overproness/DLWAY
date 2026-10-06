// The documentation's pages. Each one is served at its own URL (/docs/<slug>; the first page is
// /docs itself) so it can be linked, bookmarked and indexed. `content` is the small Markdown
// subset that components/marketing/content/Prose.tsx renders.

export interface DocPage {
  slug: string;
  title: string;
  /** One or two sentences: the page's meta description and its line in listings. */
  description: string;
  readTime: string;
  content: string;
}

export interface DocGroup {
  title: string;
  icon: "start" | "build" | "data" | "ship" | "assist";
  items: DocPage[];
}

export const DOC_GROUPS: DocGroup[] = [
  {
    title: "Getting Started",
    icon: "start",
    items: [
      {
        slug: "introduction",
        title: "Introduction",
        description:
          "What DLWAY (DLWΛY) is: a machine learning workspace in your browser, with a code editor, a visual model builder, a data hub, dashboards and model export.",
        readTime: "3 min read",
        content: `## What is DLWΛY?
DLWΛY (typed DLWAY, short for "Deep Learning, Your Way") is a browser-based development environment for machine learning and data work. It combines a Monaco-powered code editor, a visual model builder, a data hub, a preparation and pipeline engine, dashboards, and deployment tooling in a single tab. There is nothing to install.

## Key features
- **Code Editor:** Monaco-powered editor with Python and JavaScript runtimes, multi-file workspaces, and an integrated terminal
- **Visual Model Builder:** drag-and-drop neural network design that exports real TensorFlow.js or Keras code
- **Data Hub:** ingest CSV, Parquet, images, or entire folders, connect live databases, and pull datasets from Kaggle and Hugging Face
- **PrepFlow:** a visual data-preparation graph with more than seventy transforms
- **Pipelines:** repeatable, schedulable runs that chain data, preparation, training and reporting steps
- **Dashboard:** Tableau-style chart building plus live training metrics
- **AI Copilot:** an assistant that can read, write and run code inside your project

## Browser-based execution
Python uses Pyodide (a full CPython build compiled to WebAssembly) by default, and local models train using TensorFlow.js with WebGL or WebGPU acceleration. You can explicitly attach a trusted Kaggle or Jupyter server for remote Python compute; remote runs send code—and, when enabled, changed project text files—to that server. JavaScript and TensorFlow.js remain in the browser, while Model Builder lets you choose browser TF.js or native TensorFlow/scikit-learn on the attached kernel.

## Private by default
Datasets, code and trained models are stored on your own device. Nothing is uploaded unless you choose to import from a hub, connect a database, attach a remote kernel, or call an AI provider. See [Privacy and storage](/docs/privacy-and-storage).

## Next steps
Continue to [Quick Start](/docs/quick-start) to create your first project, or check the [browser requirements](/docs/browser-requirements).`,
      },
      {
        slug: "quick-start",
        title: "Quick Start",
        description: "Create a project in DLWAY Studio, write or design a model, train it in the browser and export the result.",
        readTime: "5 min read",
        content: `## Create a project
Open the Studio and choose **New Project**. Pick a starting template: TensorFlow.js + WebGPU, Python Data Science, React + TypeScript, or start from an empty project.

## Write or design
Use the Code Editor to write Python or JavaScript directly, or switch to the Model Builder to assemble a network visually by dragging layers onto the canvas and connecting them.

\`\`\`python
import torch
import torch.nn as nn

class NeuralNetwork(nn.Module):
    def __init__(self):
        super().__init__()
        self.layers = nn.Sequential(
            nn.Linear(784, 512),
            nn.ReLU(),
            nn.Linear(512, 10),
        )

    def forward(self, x):
        return self.layers(x)
\`\`\`

## Train
Run training from the Code Editor or the Model Builder's Train button. Browser runs use a dedicated worker; when Jupyter · Python is selected, generated native Python executes on the shared remote kernel and streams its output back to the terminal.

## Ship
Open the Deployment panel to export a quantized model, a browser bundle, or a server wrapper.

## Where to go next
- **Bring in data:** see [Data Hub](/docs/data-hub)
- **Clean it:** see [PrepFlow](/docs/prepflow)
- **Follow a worked example:** see the [tutorials](/tutorials)`,
      },
      {
        slug: "browser-requirements",
        title: "Browser Requirements",
        description: "Which browsers DLWAY runs best in, what WebGPU adds, and what happens on machines without a dedicated GPU.",
        readTime: "2 min read",
        content: `## Recommended browsers
DLWΛY works best on browsers with WebGPU support:
- Chrome 113+ (recommended)
- Edge 113+
- Firefox Nightly (WebGPU experimental)

## Without WebGPU
Training and inference automatically fall back to WebGL, which is supported everywhere. WebGPU is faster for larger models but not required.

## Hardware
No dedicated GPU is required. Training speed scales with whatever GPU your browser can access via WebGL/WebGPU; CPU-only devices work, just slower.`,
      },
    ],
  },
  {
    title: "Build",
    icon: "build",
    items: [
      {
        slug: "code-editor",
        title: "Code Editor",
        description: "The Explorer: a Monaco code editor in the browser with Python and JavaScript runtimes, a terminal, search and built-in git.",
        readTime: "4 min read",
        content: `## Monaco, in the browser
The Code Editor is built on Monaco (the same editor that powers VS Code): multi-file workspaces, split view, a command palette, and an integrated terminal.

## Runtimes
- **Python:** via Pyodide, a full CPython build compiled to WebAssembly
- **JavaScript:** sandboxed execution for TensorFlow.js and general scripting

## Working with files
Open a folder from disk, create new files from the explorer, and DLWΛY mirrors your project to a local \`.dlway/project.json\` manifest so state survives a refresh.

## Search, source control and Copilot
While the Explorer is open, the sidebar shows its own tools: search across files, [source control](/docs/source-control), and the [AI Copilot](/docs/ai-copilot).`,
      },
      {
        slug: "model-builder",
        title: "Visual Model Builder",
        description: "Design neural networks by dragging and connecting layers, with live shape inference and validation, train them in the browser, and export TensorFlow.js or Keras code.",
        readTime: "5 min read",
        content: `## Designing visually
Start from a template, or add layers one at a time (Dense, Conv2D, Embedding, Attention, and dozens more). Drag a layer from the layer rail onto the canvas, double-click it to attach it after the selected layer, or press **Ctrl K** (**⌘K** on a Mac) and type its name. The **+** on a connection puts a layer between two others. To connect layers yourself, drag from the port under one to the port above the next.

## The selected layer
Select a layer to open its inspector: every setting it has, and what follows from them, which is the shape coming in and going out, the parameter count and the memory those parameters take. An Output layer picks its target from the bound dataset's columns, and choosing one sets the task type and loss that column calls for.

## Selecting, copying and pasting
The canvas toolbar has two pointer tools. With **Select** (**V**), dragging on empty canvas draws a box and selects every layer it touches; hold **Space**, or use the middle mouse button, to move the canvas. With the **Hand** (**H**), dragging moves the canvas, and **Shift**-drag still draws a selection box. **Shift**-click adds a layer to the selection or takes it out, and **Ctrl A** selects everything. The tool you pick is remembered, and PrepFlow, Pipelines and the Data Hub's data model use the same one.

**Ctrl C** copies the selected layers, with the connections between them, as JSON, in the format **JSON** exports. **Ctrl V** pastes them where the pointer is, **Ctrl X** cuts, and **Ctrl D** duplicates in place. A copy is plain text, so it can be pasted into another project, kept in a file or sent to someone, and pasting an exported model onto an empty canvas builds that model.

## Live feedback
As you edit, DLWΛY infers tensor shapes, counts parameters and checks the graph. The status line at the bottom of the canvas says how many problems there are. The **Problems** tab lists them (a layer with no input, a final layer that does not match the target column, an Input that does not match the dataset's feature columns) and offers a one-click fix where there is one. **Resources** shows every layer's output shape, its parameters and its share of the total, so architecture mistakes surface before you train.

## Training
Choose a dataset and a runtime in the header and press **Train**. If the graph has a problem a run would trip over, the builder says so first and offers the repair. The run's output appears in the dock under the canvas, with loss and accuracy charted epoch by epoch, and **Stop** ends it. **Training** sets epochs, batch size, early stopping and checkpoints, and says in plain words what the generated code will do with them.

## Exporting code
The **Code** tab shows the training code as it is regenerated from the graph: TensorFlow.js for the browser runtime, Keras for an attached Jupyter kernel. Click **Generate Code** to record it as a project file you can open in the Code Editor. That file is rewritten whenever the graph changes, so save a copy before editing it by hand. **JSON** exports the graph itself, to keep, share or load back.`,
      },
      {
        slug: "source-control",
        title: "Source Control",
        description: "A git client that runs in the browser: stage, diff, commit and branch your DLWAY project without a server-side git process.",
        readTime: "2 min read",
        content: `## Git, client-side
Source Control is a real git client running in your browser. It reads and writes a repository in the project's own filesystem, so status, diffs, staging, commits and branches all work offline.

## Working with a remote
To push to or pull from GitHub, add your username, a personal access token and the remote URL under **Settings → Source control**. Browsers cannot speak the git protocol to another origin directly, so remote operations go through the CORS proxy configured there.

## Where it lives
Open the Explorer, then choose **Source Control** from the Explorer's tools in the sidebar.`,
      },
    ],
  },
  {
    title: "Data",
    icon: "data",
    items: [
      {
        slug: "data-hub",
        title: "Data Hub",
        description: "Load files and folders, connect live databases, and import datasets from Kaggle and Hugging Face into one versioned library.",
        readTime: "4 min read",
        content: `## Connecting data
Open individual files, an entire folder, or connect a live database (Postgres, MySQL, MongoDB, Snowflake, BigQuery, and more). Dozens of formats are supported, including CSV, Parquet, Arrow, COCO/YOLO annotations, and DICOM.

## Dataset hubs
Search Kaggle and Hugging Face from inside the Data Hub and pull a dataset straight into your project, without downloading and re-uploading files by hand.

## Preview and filter
Datasets render in a responsive, virtualized grid. Parsing happens in a dedicated Web Worker so large files don't block the interface, and SQL runs locally on DuckDB compiled to WebAssembly.

## Profiles, versions and lineage
Each dataset keeps a profile of its columns, a history of versions, and a lineage graph showing what it was derived from, so a change can be traced or undone.

## Using data elsewhere
Once a dataset is loaded, it becomes available to [PrepFlow](/docs/prepflow), to the Model Builder for training, and to the [Dashboard](/docs/dashboard) for chart building, with no re-uploading.`,
      },
      {
        slug: "prepflow",
        title: "PrepFlow",
        description: "PrepFlow is DLWAY's visual data-preparation engine: build a readable graph of cleaning, encoding, scaling and resampling steps without writing pandas.",
        readTime: "4 min read",
        content: `## What PrepFlow is
PrepFlow turns data cleaning into a graph you can read from left to right: a source, a chain of steps, and an output. It opens from the Data Hub's tools once a dataset is loaded.

On the canvas, the **Select** tool (**V**) draws a selection box when you drag on empty space, so several steps can be moved or deleted together. The **Hand** (**H**) moves the canvas instead, as does holding **Space**.

## What the steps cover
- **Cleaning:** dropping duplicates, imputing missing values, handling and winsorizing outliers
- **Encoding:** one-hot, ordinal, target, weight-of-evidence and hashing encoders
- **Scaling and reduction:** min-max and standard scaling, PCA
- **Class imbalance:** over- and under-sampling, SMOTE and its variants
- **Splitting:** train/test splits you can reproduce

## Seeing the effect of each step
Preview the data as it flows through the graph, so a mistake is caught while you are still preparing instead of after a wasted training run.

## Keeping the result
Materialize a flow's output as a new dataset in the [Data Hub](/docs/data-hub), or reuse the whole flow as a step in a [pipeline](/docs/pipelines).`,
      },
      {
        slug: "pipelines",
        title: "Pipelines",
        description: "Chain reading data, preparation, training, code and reporting into a pipeline you can rerun, schedule, or trigger when a dataset changes.",
        readTime: "4 min read",
        content: `## Repeatable work
A pipeline is a set of steps that run in order: read a dataset, apply a PrepFlow graph, train or evaluate a model, run code, write a report. Build it on the canvas or in the outline view, then run all of it or just a part. On the canvas, drag on empty space to select several steps at once (**V**), or switch to the hand (**H**) to move around.

## Schedules and triggers
A pipeline can run on a schedule or whenever one of its input datasets changes. Runs happen in your browser, so a scheduled pipeline runs while the Studio is open in a tab.

## Run history
Each run is recorded with its inputs, outputs and status, and two runs can be compared side by side. How many runs are kept, and how often a step that could not start is retried, are set under **Settings → Data and pipelines**.

## Writing to a database
A pipeline can write its results to a connected database. Before it does, it shows what it is about to change and asks for approval.

## Sharing a pipeline
Export a pipeline as a definition file and import it into another project.`,
      },
      {
        slug: "dashboard",
        title: "Dashboard",
        description: "Build charts by dragging fields onto rows, columns and marks, add calculated fields and parameters, and follow training metrics live.",
        readTime: "3 min read",
        content: `## Charts from your data
The Dashboard is a drag-and-drop chart builder in the style of Tableau or Power BI. Drop fields onto the Rows, Columns and Marks shelves and pick a chart type: line, column, bar, donut, scatter, KPI, table and more.

## Calculated fields and parameters
Define a calculated field once and use it in any chart. Parameters let a reader change a threshold or a category without editing the chart.

## Stories
Arrange charts into story points to walk someone through a result.

## Training metrics
Loss, accuracy and resource usage from a training run appear on the Dashboard as the run progresses.`,
      },
    ],
  },
  {
    title: "Train and Ship",
    icon: "ship",
    items: [
      {
        slug: "training-metrics",
        title: "Training & Metrics",
        description: "How training runs in DLWAY: in a Web Worker on your own GPU, with loss, accuracy and resource usage streaming to the Dashboard.",
        readTime: "3 min read",
        content: `## Live metrics
Training runs in a dedicated Web Worker. Loss, accuracy, and resource usage (CPU, memory, GPU context) stream live to the Dashboard as training progresses.

## Checkpoints
Save checkpoints during a run and resume later, or compare metrics across runs directly in the Dashboard.

## Where the compute comes from
In-browser training uses TensorFlow.js on your own GPU through WebGPU, falling back to WebGL. For native Python frameworks, attach a Jupyter kernel under **Settings → Compute**.`,
      },
      {
        slug: "fine-tuning",
        title: "Fine-Tuning",
        description: "Browse Hugging Face models from DLWAY, bind a dataset, and generate a fine-tuning script or train a small model in the browser.",
        readTime: "3 min read",
        content: `## Start from a pretrained model
Fine-Tune lets you search the Hugging Face Hub, inspect a model, and choose it as a starting point.

## Two ways to train
- **In the browser:** small models train on a live dashboard without leaving the tab
- **As a script:** DLWΛY generates a PyTorch training script for the chosen model and dataset, ready to run on a machine with a GPU or on an attached Jupyter kernel

## Bring your data
Fine-Tune uses the datasets already in your [Data Hub](/docs/data-hub).`,
      },
      {
        slug: "deployment",
        title: "Deployment",
        description: "Try a trained model in the built-in playground, then export it in the format that fits where inference will run.",
        readTime: "3 min read",
        content: `## Try it first
The Deployment panel includes a playground: enter feature values and run inference against a trained model before you export anything.

## Export formats
The Deployment panel exports a trained model as a quantized artifact, a static browser bundle, or a server-side wrapper, depending on where you plan to run inference.

## What happens to your data
Export is explicit and local: nothing leaves your machine until you choose to download or publish it.`,
      },
    ],
  },
  {
    title: "Assist",
    icon: "assist",
    items: [
      {
        slug: "ai-copilot",
        title: "AI Copilot",
        description: "DLWAY's AI Copilot works inside your project: chat about code, or let agent mode read files, edit them, run Python and use git with your approval.",
        readTime: "4 min read",
        content: `## Two modes
- **Chat:** ask questions about your code and data and get answers in context
- **Agent:** give it a task and it works through it, reading and editing files, running Python, searching the project and using git

## You stay in control
The agent asks before it runs a tool that changes something. Permissions, the default model and spending limits are set under **Settings → AI Copilot**.

## Bring your own key
Copilot calls the AI provider you configure, with your own API key. The key is stored in your browser.

## Project memory, hooks and MCP
A \`DLWAY.md\` file at the project root tells the agent about your conventions. Hooks run automatically around tool calls, and MCP servers add tools of your own.`,
      },
      {
        slug: "research",
        title: "Research",
        description: "Turn a research paper into a runnable project: DLWAY reads the PDF, lets you review what it found, and generates code, runs and figures.",
        readTime: "4 min read",
        content: `## From paper to project
Research takes one or more papers (PDFs, or an arXiv identifier) and works towards a project that reproduces the experiment they describe.

## The stages
- **Sources:** add the paper and any supplements
- **Review:** check what was extracted, and settle places where the sources disagree
- **Configuration:** every setting is listed with where its value came from, and can be overridden
- **Generate & run:** concrete project files are written, and a quick smoke run checks they work
- **Results:** metrics, training history and figures for each run

## What you need
Analysis uses the AI provider configured in Settings. Importing a finished Research export needs no AI connection.

## What it produces
Editable PyTorch, TensorFlow.js or scikit-learn code, the configuration behind it, and a record of each run that can be exported as a single archive.`,
      },
      {
        slug: "privacy-and-storage",
        title: "Privacy and Storage",
        description: "Where DLWAY keeps your projects and data, what stays on your device, and the specific actions that send anything elsewhere.",
        readTime: "3 min read",
        content: `## Where projects live
A project is stored either in your browser's own storage or in a folder you open from disk, where DLWΛY keeps a \`.dlway/project.json\` manifest alongside your files.

## What stays on your device
Parsing, SQL, data preparation, in-browser training and charting all run locally, in Web Workers and WebAssembly. Datasets you load are not uploaded.

## What leaves, and only when you ask
- **Hub imports:** searching or downloading from Kaggle or Hugging Face
- **Database connections:** queries to a database you connect; saved credentials are encrypted
- **Remote compute:** code sent to a Jupyter or Kaggle kernel you attach
- **AI features:** the text sent to the AI provider you configure

## Your account
Signing in stores your profile and plan. It does not store your datasets.`,
      },
    ],
  },
];

export const DOC_PAGES: DocPage[] = DOC_GROUPS.flatMap((group) => group.items);

/** The first page is the documentation's front page and lives at /docs. */
export const DOCS_HOME_SLUG = DOC_PAGES[0].slug;

export function docPath(slug: string): string {
  return slug === DOCS_HOME_SLUG ? "/docs" : `/docs/${slug}`;
}

export function findDoc(slug: string): { page: DocPage; group: DocGroup; previous: DocPage | null; next: DocPage | null } | null {
  const index = DOC_PAGES.findIndex((page) => page.slug === slug);
  if (index < 0) return null;
  const page = DOC_PAGES[index];
  return {
    page,
    group: DOC_GROUPS.find((group) => group.items.includes(page))!,
    previous: DOC_PAGES[index - 1] ?? null,
    next: DOC_PAGES[index + 1] ?? null,
  };
}
