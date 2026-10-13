// What the home page says below its 3D journey, as data: the same entries feed the visible
// sections (components/marketing/landing/LandingOverview.tsx) and the page's structured data, so
// what a search engine is told always matches what a visitor can read.

export interface LandingModule {
  name: string;
  /** Where to read more. */
  href: string;
  summary: string;
  icon: "code" | "boxes" | "database" | "workflow" | "waypoints" | "book" | "chart" | "rocket" | "tune" | "sparkles";
}

export const LANDING_MODULES: LandingModule[] = [
  {
    name: "Explorer",
    href: "/docs/code-editor",
    icon: "code",
    summary:
      "A full code editor built on Monaco, the engine behind VS Code. Run Python and JavaScript in the tab, with a terminal, project-wide search and a git client beside your files.",
  },
  {
    name: "Model Builder",
    href: "/docs/model-builder",
    icon: "boxes",
    summary:
      "Design neural networks by dragging layers onto a canvas. Tensor shapes and parameter counts update as you connect them, and the result exports as TensorFlow.js, Keras or PyTorch code.",
  },
  {
    name: "Data Hub",
    href: "/docs/data-hub",
    icon: "database",
    summary:
      "Load files and folders, connect PostgreSQL, MySQL, MongoDB, Snowflake, BigQuery and other databases, or pull datasets from Kaggle and Hugging Face. Every dataset is profiled and versioned.",
  },
  {
    name: "PrepFlow",
    href: "/docs/prepflow",
    icon: "workflow",
    summary:
      "Clean and reshape data as a graph you can read: imputation, encoding, scaling, outlier handling and resampling, chosen from more than seventy transforms instead of hand-written pandas.",
  },
  {
    name: "Pipelines",
    href: "/docs/pipelines",
    icon: "waypoints",
    summary:
      "Chain data, preparation, training and reporting steps into a run you can repeat, schedule, or trigger when a dataset changes, with a history of every run.",
  },
  {
    name: "Dashboard",
    href: "/docs/dashboard",
    icon: "chart",
    summary:
      "Build charts by dropping fields onto rows, columns and marks, add calculated fields and parameters, and watch training metrics arrive live.",
  },
  {
    name: "Research",
    href: "/docs/research",
    icon: "book",
    summary:
      "Start from a research paper. DLWAY reads the PDF, shows you what it found, and generates an editable project with code, runs and figures.",
  },
  {
    name: "Fine-Tune",
    href: "/docs/fine-tuning",
    icon: "tune",
    summary: "Browse Hugging Face models, bind one of your datasets, and train in the browser or generate a fine-tuning script to run elsewhere.",
  },
  {
    name: "Deployment",
    href: "/docs/deployment",
    icon: "rocket",
    summary: "Try a trained model in the playground, then export it as a quantized artifact, a browser bundle or a server wrapper.",
  },
  {
    name: "AI Copilot",
    href: "/docs/ai-copilot",
    icon: "sparkles",
    summary:
      "An assistant that works inside your project. Ask it about your code, or let agent mode read files, edit them and run Python, asking before it changes anything.",
  },
];

export const LANDING_PRINCIPLES: { title: string; body: string }[] = [
  {
    title: "Your data stays on your device",
    body: "Parsing, SQL, data preparation, training and charting all run in your browser, in Web Workers and WebAssembly. A dataset is only sent anywhere when you connect a database, import from a hub, attach a remote kernel or call an AI provider.",
  },
  {
    title: "Nothing to install",
    body: "Open the Studio and start. There is no Python environment to set up, no GPU driver to match, and no installer to get approved on a managed or shared machine.",
  },
  {
    title: "Your hardware, no meter running",
    body: "Models train on the GPU you already have, through WebGPU with WebGL as the fallback. There is no cloud session to time out halfway through a run.",
  },
];

export const LANDING_AUDIENCES: { title: string; body: string }[] = [
  {
    title: "Students and educators",
    body: "A complete machine learning workflow on any lab machine or laptop, without cloud credits or software installs.",
  },
  {
    title: "Researchers",
    body: "Reproduce a paper as an editable project, keep every run and its configuration, and export the lot as one archive.",
  },
  {
    title: "Teams with sensitive data",
    body: "Work on financial, medical or otherwise regulated data that is not allowed to leave your own machines.",
  },
  {
    title: "Practitioners on a budget",
    body: "Code, visual pipelines, dashboards and dataset hubs in one tab, instead of a subscription for each.",
  },
];

export const LANDING_FAQ: { question: string; answer: string }[] = [
  {
    question: "What is DLWAY?",
    answer:
      "DLWAY (the logo draws the A as a Λ, short for Deep Learning, Your Way) is a machine learning and data workspace that runs in your web browser. It brings a code editor, a visual neural network builder, a data hub, data preparation, pipelines, dashboards and model export together in one tab.",
  },
  {
    question: "Do I need to install anything?",
    answer:
      "No. DLWAY runs in a current desktop browser. Python runs through Pyodide, which is CPython compiled to WebAssembly, and models train with TensorFlow.js, so there is no environment, driver or package to install.",
  },
  // Switched off with the rest of pricing, until it is decided what to say:
  // {
  //   question: "Is DLWAY free?",
  //   answer: "Yes. Everything in DLWAY is free to use, with no paid plans and no credit card. That may change in the future; if it does, the pricing page will say so. Services you connect, such as an AI provider with your own API key, set their own prices.",
  // },
  {
    question: "Is my data uploaded to your servers?",
    answer:
      "No. Datasets are parsed, queried, prepared and trained on inside your own browser, and projects are stored on your device. Data leaves it only when you choose to: connecting a database, importing from Kaggle or Hugging Face, attaching a remote kernel, or using an AI provider.",
  },
  {
    question: "Do I need a GPU?",
    answer:
      "No. Training uses whatever GPU your browser can reach through WebGPU, falls back to WebGL, and still works on a machine with no dedicated GPU, only more slowly.",
  },
  {
    question: "Which browsers does DLWAY support?",
    answer: "Chrome and Edge 113 or later are recommended because they support WebGPU. Other current browsers work with WebGL acceleration.",
  },
  {
    question: "Can I use Python and PyTorch?",
    answer:
      "Python runs in the browser with libraries such as NumPy, pandas and scikit-learn. The Model Builder exports PyTorch, Keras and TensorFlow.js code, and you can attach a Jupyter or Kaggle kernel to run native PyTorch or TensorFlow.",
  },
  {
    question: "How is DLWAY different from a cloud notebook?",
    answer:
      "A cloud notebook runs your code on someone else's machine. DLWAY runs it on yours, so there is no session limit and nothing to upload, and it adds visual tools for building models, preparing data and charting results alongside the code.",
  },
];
