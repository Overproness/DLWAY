<div align="center">

<br/>

<img src="app/icon.svg" alt="DLWΛY logo" width="64" height="64" />

# DLWΛY

**Deep learning, your way. A professional-grade AI/ML workspace - entirely in your browser.**

[![React](https://img.shields.io/badge/React-18.3-61DAFB?style=flat-square&logo=react)](https://reactjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-5.4-646CFF?style=flat-square&logo=vite)](https://vitejs.dev/)
[![TailwindCSS](https://img.shields.io/badge/Tailwind-3.4-06B6D4?style=flat-square&logo=tailwindcss)](https://tailwindcss.com/)
[![TensorFlow.js](https://img.shields.io/badge/TF.js-Latest-FF6F00?style=flat-square&logo=tensorflow)](https://www.tensorflow.org/js)
[![License: MIT](https://img.shields.io/badge/License-MIT-green?style=flat-square)](LICENSE)

[**Open the Studio**](http://localhost:8080/studio) · [Documentation](/docs) · [Tutorials](/tutorials) · [Blog](/blog)

</div>

---

## What is DLWΛY?

DLWΛY is a **browser-first deep learning workspace** — think VS Code meets Google Colab, with a zero-setup local mode and optional remote Jupyter compute. It combines a Monaco-powered code editor, a visual neural network builder, an interactive data hub, and real-time training dashboards in one application.

### Why browser-native?

- **No Docker, no conda, no pip** — environments spin up instantly
- **Local by default** — Python runs via Pyodide (WebAssembly) unless you explicitly attach a trusted Jupyter server; attached runs and optional project sync are sent to that server
- **GPU-accelerated training** — TensorFlow.js leverages WebGL/WebGPU for near-native speed
- **Universal access** — works on any OS with a modern browser

---

## Feature Overview

### Code Editor

A full-featured Monaco Editor (the same engine powering VS Code) with:

| Feature | Details |
|---|---|
| **Multi-file workspace** | Tree-based file explorer with open/close tabs, unsaved indicators, and recursive folder loading |
| **Split editor** | Side-by-side editing for two files simultaneously |
| **Multiple runtimes** | Python (Pyodide/WASM or attached Jupyter), JavaScript sandbox, and TensorFlow.js |
| **Integrated terminal** | In-browser terminal output with ANSI colour support |
| **Resource estimation** | Real-time parameter count & memory estimate for TF.js models |
| **Live templates** | Ready-to-run starter templates (Linear Regression, MNIST CNN, GAN, etc.) |
| **AI Copilot panel** | Streaming AI chat assistant contextualised to the open file |
| **Command palette** | VS Code-style `⌘⇧P` command palette with full keyboard shortcuts |
| **Customisable shortcuts** | Rebind any action from Settings |
| **Syntax highlighting** | Full TypeScript, Python, JSON, Markdown, and more |
| **IntelliSense** | Auto-complete, hover docs, and inline diagnostics |
| **Format on save/paste** | Configurable auto-formatting |

#### Keyboard Shortcuts (defaults)

| Action | Shortcut |
|---|---|
| Run Code | `⌘ + R` |
| Save File | `⌘ + S` |
| Toggle Terminal | `⌘ + J` |
| Command Palette | `⌘ ⇧ P` / `F1` |
| Toggle AI Copilot | `⌘ ⇧ A` |
| Split Editor | `⌘ + \` |
| Source Control | `⌘ ⇧ G` |
| Extensions | `⌘ ⇧ X` |
| Search in Files | `⌘ ⇧ F` |

---

### Visual Model Builder

A drag-and-drop neural network designer with live code generation:

- **Layer palette** — drag Dense, Conv2D, LSTM, GRU, Dropout, BatchNorm, Flatten, Pooling, Embedding, and more onto the canvas
- **Visual connection lines** — draw connections between layer nodes with automatic topology validation
- **Properties panel** — configure units, filters, kernel sizes, activations, regularisers, and input shapes per layer
- **Dual-target code generation** — export browser TF.js locally or native TensorFlow/scikit-learn Python for an attached Jupyter kernel
- **PyTorch / Keras code generation** — alternate codegen targets via the code generator module
- **Resource estimator** — real-time parameter count, memory footprint, and training-time estimate shown before running
- **Templates** — one-click scaffold for LeNet, VGG-style, ResNet-style, and LSTM architectures

---

### Data Hub

A complete in-browser data management layer:

- **Multi-source ingestion** — upload CSV, JSON, or TSV files; load from URLs; or paste raw data
- **Folder batch loading** — open an entire dataset folder with automatic format detection
- **Data table preview** — paginated, sortable, filterable grid with column type inference
- **Source registry** — maintain multiple loaded datasets, switch the *active* dataset instantly
- **Data worker** — heavy parsing happens in a Web Worker so the UI stays responsive
- **Active dataset indicator** — a live pill in the Studio header shows the active dataset name and row count
- **Cross-panel sharing** — the active dataset flows automatically to the Dashboard and Code Editor

---

### Dashboard

An interactive analytics and visualisation workspace:

- **Drag-and-drop shelf** — Tableau-style row/column shelf for configuring chart axes
- **Chart area** — Recharts-powered rendering with automatic chart-type selection
- **Marks panel** — control colour, size, shape, and tooltip fields
- **Training metrics** — live loss / accuracy charts updated during TF.js training runs
- **Resource monitor** — real-time CPU usage, memory consumption, WebGL context info, and inferred hardware tier
- **Model estimate card** — parameter count breakdown by layer from either the Model Builder or Code Editor

---

### Deployment Panel

Tools for packaging and publishing trained models:

- Deployment target selection (browser bundle, Node.js server, TFJS model export, REST API wrapper)
- Model artifact export with configurable quantisation options
- Shareable URL generation for model demos
- Environment variables and secrets management UI
- Deployment status and log view

---

### Extensions

A simulated extension marketplace:

- Browse community extensions by category (AI Tools, Data Sources, Themes, Utilities)
- Install / uninstall with one click
- Extension settings and configuration panel
- Featured and trending extension lists

---

### Source Control

A lightweight Git-style version control panel:

- Staged / unstaged file diff viewer
- Commit message composer
- Branch list and switcher
- Push / pull status indicators
- Remote repository link configuration

---

### Settings Panel

Fully customisable editor experience:

- Font family, size, tab size, word wrap
- Minimap, line numbers, cursor style, line highlight
- Format on paste / format on save
- Keyboard shortcut rebinder (view, reset, or remap every action)
- Theme cycling (System / Dark / Light)

---

## Architecture

```
DLWΛY/
+-- public/
|   +-- favicon.svg            # DLWΛY brand mark
|   +-- pyodide-worker.js      # Pyodide (Python/WASM) Web Worker
|   +-- tfjs-worker.js         # TensorFlow.js training Web Worker
|   +-- js-sandbox-worker.js   # Isolated JS execution sandbox Worker
|   +-- data-worker.js         # CSV/JSON parsing Web Worker
|
+-- src/
    +-- main.tsx               # React entry point
    +-- App.tsx                # Router + global providers
    |
    +-- pages/
    |   +-- Index.tsx          # Marketing landing page
    |   +-- Studio.tsx         # Main IDE shell & state orchestration
    |   +-- About.tsx
    |   +-- Docs.tsx
    |   +-- Tutorials.tsx
    |   +-- Blog.tsx
    |   +-- Careers.tsx
    |   +-- Contact.tsx
    |   +-- Login.tsx
    |   +-- SignUp.tsx
    |   +-- Privacy.tsx
    |   +-- NotFound.tsx
    |
    +-- components/
    |   +-- brand/
    |   |   +-- Logo.tsx              # DLWΛY logo mark + wordmark
    |   |
    |   +-- auth/
    |   |   +-- AuthShell.tsx         # Shared two-panel auth layout
    |   |
    |   +-- layout/
    |   |   +-- Navbar.tsx            # Top navigation bar (hidden in Studio)
    |   |   +-- Footer.tsx            # Site footer
    |   |
    |   +-- studio/
    |   |   +-- CodeEditor.tsx        # Monaco editor with multi-file FS, terminals, runtimes
    |   |   +-- ModelBuilder.tsx      # Model Builder view shell
    |   |   +-- DataHub.tsx           # Data ingestion & source registry
    |   |   +-- Dashboard.tsx         # Analytics workspace
    |   |   +-- Deployment.tsx        # Deploy targets & export
    |   |   +-- Extensions.tsx        # Extension marketplace
    |   |   +-- SourceControl.tsx     # Git-style source control
    |   |   +-- CopilotPanel.tsx      # AI chat copilot
    |   |   +-- ResourceMonitor.tsx   # CPU/memory/GPU monitor
    |   |   +-- SettingsPanel.tsx     # Editor settings & keybindings
    |   |   +-- AccountPanel.tsx      # User profile & account
    |   |   +-- StatusBar.tsx         # Bottom status bar (line, col, language)
    |   |   |
    |   |   +-- builder/              # Model Builder sub-components
    |   |   +-- dashboard/            # Dashboard sub-components
    |   |   +-- editor/               # Command palette
    |   |
    |   +-- ui/                       # shadcn/ui component library
    |       +-- (50+ Radix UI primitives)
    |
    +-- hooks/
    |   +-- use-pyodide.tsx     # Pyodide runtime lifecycle hook
    |   +-- use-tfjs.tsx        # TensorFlow.js training hook
    |   +-- use-js-sandbox.tsx  # JS sandbox execution hook
    |   +-- use-data-worker.tsx # Data parsing worker hook
    |   +-- use-theme.tsx       # Dark/light/system theme hook
    |   +-- use-mobile.tsx      # Responsive breakpoint hook
    |   +-- use-toast.ts        # Toast notification hook
    |
    +-- lib/
        +-- utils.ts            # Tailwind class merging utility
```

---

## Runtime Architecture

DLWΛY keeps local execution off the UI thread and can optionally route Python through a shared remote Jupyter provider:

```
Main Thread (React UI)
    |
    +--> Python runtime router
    |        +--> attached Jupyter kernel (REST + WebSocket, when configured)
    |        +--> pyodide-worker.js (local fallback)
    |
    +--> tfjs-worker.js       <- TensorFlow.js model training
    |        +-- epoch metrics streamed back for live charts
    |
    +--> js-sandbox-worker.js <- Untrusted JS code in isolated scope
    |        +-- console output captured and returned
    |
    +--> data-worker.js       <- CSV/JSON parsing for large datasets
             +-- typed arrays transferred back via Transferable
```

See [Remote compute architecture and operations](docs/remote-compute.md) for provider compatibility, the trust boundary, project sync semantics, and deployment requirements.

The **Copilot panel** streams AI responses using the Fetch API + ReadableStream SSE protocol, decoding server-sent events chunk-by-chunk for a fluid typing effect.

---

## Brand & Design System

DLWΛY ships with a token-driven design system defined in [`src/index.css`](src/index.css):

| Token | Role |
|---|---|
| **Primary — Iris violet** | Actions, focus rings, active states (`hsl(252 78% 56%)` light / `hsl(252 92% 70%)` dark) |
| **Accent — Orchid** | Gradients, highlights, code accents (`hsl(292 70% 52%)` light / `hsl(292 84% 70%)` dark) |
| **Neutrals** | Near-black zinc scale for dark mode, soft warm grays for light |
| **Type** | Inter (UI), Space Grotesk (display headings & wordmark), JetBrains Mono (code) |
| **Radius** | 0.75rem base for a soft, contemporary surface language |

The logo mark — a white "W" stroke reading as a gradient-descent trajectory on an iris→orchid tile — lives in [`src/components/brand/Logo.tsx`](src/components/brand/Logo.tsx) and [`public/favicon.svg`](public/favicon.svg).

---

## Technology Stack

| Layer | Technology |
|---|---|
| **Framework** | React 18 + TypeScript 5 |
| **Build Tool** | Vite 5 (SWC transform) |
| **Routing** | React Router DOM v6 |
| **Styling** | Tailwind CSS v3 |
| **Component Library** | shadcn/ui (Radix UI primitives) |
| **Animation** | Framer Motion |
| **Code Editor** | Monaco Editor (`@monaco-editor/react`) |
| **Charts** | Recharts |
| **Python Runtime** | Pyodide (WebAssembly) or attached Jupyter Server |
| **ML Framework** | TensorFlow.js |
| **State / Data Fetching** | TanStack React Query |
| **Forms** | React Hook Form + Zod |
| **Icons** | Lucide React |
| **Panels** | react-resizable-panels |
| **Notifications** | Sonner |
| **Testing** | Vitest + Testing Library |
| **Deployment** | Vercel |

---

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) 18+ (or [Bun](https://bun.sh/))
- npm, pnpm, or bun

### Installation

```bash
# Clone the repository
git clone https://github.com/Overproness/DLWΛY.git
cd DLWΛY

# Install dependencies
npm install
# or
bun install
```

### Development

```bash
npm run dev
```

The app will be available at **http://localhost:8080**

> The Studio (`/studio`) loads immediately. Python and TensorFlow.js runtimes initialise lazily in the background when first used.

### Build for Production

```bash
npm run build
```

Output is in the `dist/` directory — fully static, deployable to any CDN.

### Preview Production Build

```bash
npm run preview
```

### Run Tests

```bash
npm test             # run once
npm run test:watch   # watch mode
```

---

## Pages & Routes

| Route | Description |
|---|---|
| `/` | Landing page with feature highlights and CTA |
| `/studio` | The main AI development IDE |
| `/docs` | Documentation and API reference |
| `/tutorials` | Step-by-step guided tutorials |
| `/blog` | Articles, release notes, and ML tips |
| `/about` | Team and mission |
| `/careers` | Open positions |
| `/contact` | Support and contact form |
| `/login` | Sign-in page |
| `/signup` | Account creation |
| `/privacy` | Privacy policy |

---

## AI Copilot

The built-in AI Copilot panel (`⌘⇧A`) provides context-aware assistance:

- Reads the **currently open file** and injects it into the system prompt
- Aware of the **active dataset** and **current runtime**
- Streams responses token-by-token for a responsive feel
- Supports **code insertion** directly into the editor
- Conversation history is maintained per session

> **Configuration:** The Copilot expects an OpenAI-compatible streaming endpoint at `/api/v1/chat/completions`. Configure a reverse proxy or update `src/components/studio/CopilotPanel.tsx` to point to your preferred AI provider.

---

## Theme System

The app supports three themes:

- **System** — follows OS preference
- **Dark** — near-black UI optimised for long coding sessions
- **Light** — clean light mode

Toggle with the theme button in the navbar (marketing pages) or the top-right corner of the Studio. The preference is persisted to `localStorage` under the `DLWΛY-theme` key (legacy preferences are migrated automatically).

CSS custom properties for the full design token set are defined in `src/index.css`, with Studio-specific tokens (sidebar, panel, border colours) scoped under the `.dark` and `html` selectors.

---

## Configuration

### Vite

[`vite.config.ts`](vite.config.ts) configures:
- Dev server on port **8080** with `host: "::"` (IPv4 + IPv6)
- HMR overlay disabled for cleaner development
- Path alias `@` → `src/`

### TypeScript

Three tsconfig files for different compilation targets:
- `tsconfig.json` — root config with project references
- `tsconfig.app.json` — app source with strict mode and `bundler` module resolution
- `tsconfig.node.json` — Vite config files

### Tailwind

[`tailwind.config.ts`](tailwind.config.ts) extends the default theme with:
- Custom `studio-*` colour tokens for the IDE chrome
- `font-display` (Space Grotesk) for brand typography
- Extended animation keyframes (`blink`, `pulse-glow`, `float`)
- Typography plugin for prose content pages
- Dark mode via `class` strategy

---

## Testing

Tests live in `src/test/` and use **Vitest** with **@testing-library/react** and **jsdom**:

```bash
npm test
```

[`vitest.config.ts`](vitest.config.ts) configures jsdom as the test environment and sets up `@testing-library/jest-dom` matchers globally.

---

## Deployment

The project ships with a [`vercel.json`](vercel.json) for zero-config Vercel deployment. All routes are rewritten to `index.html` for client-side routing:

```json
{
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
}
```

For other platforms (Netlify, Cloudflare Pages, etc.), configure equivalent SPA redirect rules.

---

## Roadmap

- [ ] **Collaborative editing** — real-time multi-user sessions via WebRTC or WebSockets
- [ ] **Model registry** — save, version, and share trained models
- [ ] **Plugin SDK** — allow community-built panels and runtimes
- [ ] **ONNX runtime** — run ONNX models alongside TF.js
- [ ] **Jupyter import** — convert `.ipynb` notebooks to runnable Studio projects
- [ ] **WebGPU backend** — next-gen GPU acceleration as WebGPU lands in all major browsers
- [ ] **Offline PWA** — full offline support with service worker caching

---

## Contributing

Contributions are welcome! Please:

1. Fork the repo
2. Create a feature branch (`git checkout -b feat/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feat/amazing-feature`)
5. Open a Pull Request

Please follow the existing code style (ESLint + Prettier-compatible formatting) and add tests for new functionality.

---

## License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.

---

<div align="center">

Deep learning, your way.

**[Open the Studio →](http://localhost:8080/studio)**

</div>.
.
