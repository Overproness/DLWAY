
# Plan: Python REPL in Terminal + Build All Missing Pages

## Overview

Two distinct workstreams:

1. **Python REPL in Terminal** — When user types `python` (no args) in the terminal, enter an interactive REPL mode powered by Pyodide. Each line typed is executed, output shown inline, with `>>>` prompt styling exactly like a real Python shell.

2. **Build all missing pages** — The navbar shows Features (anchor on `/`), Documentation (`/docs`), About (`/about`). The footer has links to: Tutorials, Blog, Careers, Contact, Privacy. API Reference is removed per the user's request. Each broken `#` link becomes a real route with a full page.

---

## Part 1: Python REPL in Terminal

### Current State

`handleTerminalCommand` in `CodeEditor.tsx` (lines 553–575):
- `python` — just calls `runCode()` (the simulated training animation)
- `python <file>` — also calls `runCode()` 
- There is no REPL mode at all

### Implementation

**New state variables in `CodeEditorView`:**
```typescript
const [replMode, setReplMode] = useState(false);
const [replHistory, setReplHistory] = useState<string[]>([]);
const [replHistoryIndex, setReplHistoryIndex] = useState(-1);
```

**When user types `python` (no arguments):**
1. Set `replMode = true`
2. Print REPL header to terminal:
   ```
   Python 3.11.3 (Pyodide 0.26.4)
   Type "help", "copyright", "credits" or "license" for more information.
   >>>
   ```
3. Change terminal prompt from `$` to `>>>` 
4. Each `Enter` in REPL mode calls `runReplLine(input)` instead of `handleTerminalCommand`

**`runReplLine(input)` function:**
```typescript
const runReplLine = useCallback((line: string) => {
  if (line.trim() === "exit()" || line.trim() === "quit()") {
    setReplMode(false);
    setTerminalLines(prev => [...prev.slice(0, -1), `>>> ${line}`, "$ _"]);
    setTerminalInput("");
    return;
  }
  
  // Append the input line with >>> prompt
  setTerminalLines(prev => [...prev.slice(0, -1), `>>> ${line}`]);
  setTerminalInput("");
  setReplHistory(prev => [line, ...prev]);
  setReplHistoryIndex(-1);
  
  if (!line.trim()) {
    setTerminalLines(prev => [...prev, ">>>"]);
    return;
  }
  
  // Run via Pyodide worker
  runCode(line, {
    onOutput: (text) => setTerminalLines(prev => [...prev.slice(0, -1), text, ">>>"]),
    onError: (text) => setTerminalLines(prev => [...prev.slice(0, -1), text, ">>>"]),
    onDone: () => {},
  });
}, [runCode]);
```

**Terminal input `onKeyDown` handler upgrades:**
- `ArrowUp` — navigate REPL history (show previous commands)
- `ArrowDown` — navigate REPL history forward
- `Enter` — route to `runReplLine()` when `replMode === true`, else `handleTerminalCommand()`

**Terminal prompt display:**
```tsx
<span className="text-primary text-xs font-mono">
  {replMode ? ">>>" : "$"}
</span>
```

**Exit REPL:**
- `exit()` or `quit()` — exit REPL mode, restore `$` prompt
- `Ctrl+D` — exit REPL mode

**Multi-line support (stretch):** If the input ends with `:` (e.g., `def foo():`), switch to continuation mode showing `...` prompt until a blank line is submitted, then run the whole block. This matches real Python REPL behavior.

**REPL history persistence:** The `replHistory` array stores past commands in this session; `ArrowUp`/`ArrowDown` cycles through them, exactly like a real shell.

**File to modify:** `src/components/studio/CodeEditor.tsx` — add REPL state, modify `handleTerminalCommand`, modify terminal input rendering section (two places, lines ~1325 and ~1400).

---

## Part 2: Build All Missing Pages

### Inventory of links that need real pages

**Navbar:**
- `Features` → `/#features` (already works — anchor on Index page, no new page needed)
- `Documentation` → `/docs` (already exists and is complete)
- `About` → `/about` (already exists and is complete)

**Footer — Resources section:**
- `Documentation` → `/docs` ✓ exists
- `API Reference` → REMOVE (user requested no API reference)
- `Tutorials` → `/tutorials` ❌ needs building
- `Blog` → `/blog` ❌ needs building

**Footer — Company section:**
- `About` → `/about` ✓ exists
- `Careers` → `/careers` ❌ needs building
- `Contact` → `/contact` ❌ needs building
- `Privacy` → `/privacy` ❌ needs building

**Footer — Platform section:**
- All 4 links go to `/studio` ✓ already works

### Pages to Build

#### 1. `/tutorials` — Tutorials Page
A curated library of step-by-step ML tutorials. Uses the same sidebar-driven layout as `/docs`.

**Structure:**
- Left sidebar: categories (Getting Started, Computer Vision, NLP, Reinforcement Learning, Time Series)
- Main area: tutorial cards with title, difficulty badge, time estimate, description
- Featured tutorial with a full written tutorial for "Build Your First Neural Network"
- Each card is clickable and loads the tutorial content inline

**Content sections:**
- Getting Started: "Build Your First Neural Network", "Intro to PyTorch in AI Studio", "Data Loading & Preprocessing"  
- Computer Vision: "Image Classification with ResNet", "Object Detection with YOLO", "Style Transfer"
- NLP: "Text Classification with BERT", "Fine-tuning GPT-2", "Sentiment Analysis"
- Each has estimated time (15 min, 45 min, etc.) and difficulty (Beginner/Intermediate/Advanced)

#### 2. `/blog` — Blog Page
A tech blog with articles about AI Studio updates, ML tutorials, and research insights.

**Structure:**
- Hero section with featured post
- Grid of blog post cards (title, author, date, category badge, excerpt, read time)
- Category filter chips: All, Product, Research, Tutorial, Community
- No sidebar — clean two-column grid

**Sample posts (8 total):**
- "AI Studio v2.0: Visual Model Builder is here" — Product — Feb 15, 2025
- "Training LLMs in the Browser with WebGPU" — Research — Feb 8, 2025
- "How to Fine-tune BERT for Text Classification" — Tutorial — Jan 28, 2025
- "Building a Real-time Object Detection App" — Tutorial — Jan 15, 2025
- "The Future of Browser-Based ML" — Research — Jan 5, 2025
- etc.

Each card links to a `/blog/[slug]` detail view rendered inline (single-page — no separate routes needed, just state switching like the Docs page).

#### 3. `/careers` — Careers Page
A clean jobs listing page.

**Structure:**
- Hero: "Join the team building the future of AI development"
- Benefits section (4 cards: Remote-first, Competitive salary, Equity, Health & benefits)
- Open positions list grouped by department:
  - Engineering: Senior Frontend Engineer, ML Infrastructure Engineer, WebGPU Specialist
  - Product: Product Designer, Product Manager
  - Research: ML Researcher - Browser Runtimes
- Each position: title, location (Remote), type (Full-time), department badge, short description, "Apply" button
- Footer CTA: "Don't see a fit? Email us at careers@ai-studio.dev"

#### 4. `/contact` — Contact Page
A clean contact form + company info page.

**Structure:**
- Split layout (like Login page): left form, right info panel
- Left: contact form — Name, Email, Subject (dropdown: General, Support, Partnership, Press), Message textarea, Send button
- Right: contact info cards
  - Email: hello@ai-studio.dev
  - Response time: Within 24 hours
  - Support: support@ai-studio.dev
  - Social links
- Form submission shows a success toast

#### 5. `/privacy` — Privacy Policy Page
A clean legal document page.

**Structure:**
- Single-column centered layout
- Table of contents sidebar (like Docs)
- Sections: Information We Collect, How We Use Your Information, Data Sharing, Security, Cookies, Your Rights, Contact Us, Changes to This Policy
- Last updated date
- Clean typography — no fancy animations, just readable prose

---

### Footer & Navbar Updates

**Footer (`Footer.tsx`) changes:**
- Remove "API Reference" link from Resources section
- Update `Tutorials` href: `/docs` → `/tutorials`
- Update `Blog` href: `#` → `/blog`
- Update `Careers` href: `#` → `/careers`
- Update `Contact` href: `#` → `/contact`
- Update `Privacy` href: `#` → `/privacy`

**`App.tsx` changes:**
- Add 5 new routes:
  ```tsx
  <Route path="/tutorials" element={<Tutorials />} />
  <Route path="/blog" element={<Blog />} />
  <Route path="/careers" element={<Careers />} />
  <Route path="/contact" element={<Contact />} />
  <Route path="/privacy" element={<Privacy />} />
  ```

---

## Files to Create

| File | Page |
|---|---|
| `src/pages/Tutorials.tsx` | Full tutorials library with sidebar + content |
| `src/pages/Blog.tsx` | Blog post grid with categories + inline post view |
| `src/pages/Careers.tsx` | Jobs listing + benefits |
| `src/pages/Contact.tsx` | Contact form + info panel |
| `src/pages/Privacy.tsx` | Privacy policy document |

## Files to Modify

| File | Changes |
|---|---|
| `src/components/studio/CodeEditor.tsx` | Add REPL mode state + `runReplLine` + upgrade terminal input handler |
| `src/components/layout/Footer.tsx` | Update links, remove API Reference |
| `src/App.tsx` | Add 5 new routes |

## Implementation Order

1. Python REPL — CodeEditor.tsx modifications
2. Footer link updates — Footer.tsx + App.tsx routes
3. Build 5 new pages — Tutorials, Blog, Careers, Contact, Privacy
