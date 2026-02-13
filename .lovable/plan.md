

# AI Studio — Browser-based AI/ML Studio

## Overview
A massive, production-grade browser-based AI/ML development environment with a professional VS Code-like aesthetic. Features both light and dark modes (following system preference), with a cyan/teal accent color palette matching the reference designs. All data is mocked — no backend required.

---

## Phase 1: Foundation & Theme System

### Global Design System
- **Color palette**: Cyan/teal accent (`#00D4AA` / `#0EA5E9` range), dark navy backgrounds for dark mode, clean whites/grays for light mode — exactly matching the reference images
- **Typography**: Mono font for code, clean sans-serif for UI (Inter or similar)
- **Theme toggle**: Respects system preference by default, with manual override
- **Glassmorphism**: Subtle backdrop-blur effects on modals and floating panels

### Global Layout Shell
- Top navigation bar with AI Studio branding, navigation links, and user avatar
- Responsive design across all pages

---

## Phase 2: Public Pages

### Landing Page
- Top navbar: Logo, Features, Pricing, Documentation, Enterprise links, "Sign In" CTA button
- Hero section: "Develop AI at Depth." headline with animated code editor preview showing Python/PyTorch code
- Version badge ("v2.0 Now Available"), GPU status indicator
- Two CTAs: "Start Coding Free" (filled teal) and "View Demo" (outlined)
- Social proof: Avatar stack + "Used by 10,000+ developers"
- Tech logos bar: PyTorch, TensorFlow, JAX, Scikit, Keras, NVIDIA
- Features grid: "Zero-Config Environments," "Instant GPU Acceleration," "Real-time Collaboration" with icon cards
- Stats section: 99.9% Uptime, 50ms Latency, 10k+ Models Deployed, 24/7 Support
- CTA section: "Ready to dive deep?" with email input + "Get Early Access" button
- Footer: 4-column layout (Platform, Resources, Company) with system status indicator

### About Page
- Mission statement and team section
- Consistent with landing page styling

### Documentation Site
- Left sidebar navigation: Getting Started (Introduction, Quick Start, Installation), Core Concepts (Architecture, Training LLMs with sub-pages, Deployment), API Reference (REST API, Python SDK)
- Main content area with markdown-styled documentation
- Right sidebar: "On This Page" table of contents
- Code blocks with syntax highlighting and copy buttons
- Breadcrumb navigation, reading time, last updated date
- Previous/Next navigation at bottom
- Search bar in sidebar
- User profile badge (Jane Doe, Pro Plan)

---

## Phase 3: Authentication (Mocked)

### Login Page
- Split layout: Form on left, neural network visualization graphic on right
- "Access your neural workspace" heading
- Email and password fields with icons
- "Sign In →" teal button
- "Or continue with" divider + Google/GitHub OAuth buttons
- "Don't have an account? Sign up now" link
- System status card in bottom right ("OPERATIONAL")
- Technical metadata in top right (ID, Latency, Encryption, Zone)

### Sign Up Page
- Similar layout to login with additional fields
- Simulated auth state: clicking Sign In navigates directly to the Studio

---

## Phase 4: The Studio (Core IDE)

### Studio Shell
- VS Code-style layout with icon sidebar on the far left for switching views
- Icons for: Explorer/Code, Search, Model Builder, Data Hub, Dashboard, Deployment, User, Settings
- Command palette search bar at top
- Version badge and user avatar in top bar
- Resizable panes throughout using react-resizable-panels
- Status bar at bottom (git branch, errors/warnings, line/col, encoding, language)

### View 1: Code Editor
- **File Explorer sidebar**: Tree view with folders (src, data) and files (train_model.py, config.json, layers.py, utils.py, etc.)
- **Open Editors section** at top of explorer
- **Editor tabs**: Multiple file tabs with colored file-type icons
- **Breadcrumb path**: project > folder > file > class > method
- **Code area**: Syntax-highlighted code display (styled like Monaco) showing Python ML code with line numbers, active line highlighting
- **Action buttons**: Save icon, "▶ RUN" teal button
- **Bottom terminal pane**: Collapsible with tabs (Terminal, Output, Debug Console, Problems, GitLens)
- **Terminal content**: Simulated training output with epoch progress, loss curves, accuracy metrics
- **Language toggle**: Switch between Python and JavaScript contexts
- **Outline and Timeline** collapsible sections in sidebar

### View 2: Visual Model Builder
- Large canvas area for drag-and-drop neural network building
- Draggable layer blocks: Input Layer, Conv2D, Dense, Flatten, Output, MaxPooling, Dropout, BatchNorm
- Visual connections/edges between nodes
- Right-side properties panel for editing selected block settings (filters, kernel size, activation function, etc.)
- Toolbar for zoom, fit, add node
- Mini-map for navigation

### View 3: Data Hub & Preprocessing
- File explorer sidebar showing dataset folder structures
- Data grid/spreadsheet view to preview CSV/JSON data with column headers and row data
- Preprocessing controls panel: Normalize, Fill Missing Values, Tokenize, One-Hot Encode
- Dataset info panel showing shape, dtypes, memory usage
- Skeleton loaders for dataset previews

### View 4: Visualization Dashboard
- Tableau/PowerBI-style interface matching the reference image
- Left sidebar: Dimensions list (Order Date, Region, Category, etc.) and Measures list (Sales, Profit, Discount, etc.)
- Top shelf: COLUMNS and ROWS drop zones with pill-style field tags
- Main chart area: Bar charts, scatter plots with interactive data points
- Right panel: Marks card (Automatic, Size, Opacity sliders), Color/Label/Tooltip options
- Filters panel: Date range slider, categorical checkboxes
- AI Insight card: Smart suggestions like "Adding Segment to Color might reveal profit patterns"
- Chart title with filter/sort icons
- Publish button in top nav

### View 5: Deployment & Playground
- Export section: Options to export model as static website, ONNX, TensorFlow.js format
- Transformers.js playground: Text input area and image upload zone
- Live inference demo: Type text or upload image → see model results
- Deployment status indicators and configuration options
- Loading states with skeleton loaders during "inference"

---

## Key Interactions & Polish
- **Resizable panes** between sidebar, editor, terminal, and property panels
- **Glassmorphism** on modals, command palette, and floating panels
- **Skeleton loaders** for dataset previews, model training states, and chart loading
- **Smooth transitions** between Studio views
- **Hover states** and focus indicators throughout
- **Responsive behavior**: Sidebar collapses on smaller screens

