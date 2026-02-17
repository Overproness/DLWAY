

# Two Major Upgrades: VS Code Editor + N8N-style Model Builder

## Overview

Two transformative changes: (1) Make the Code Editor a proper VS Code replica with syntax highlighting, command palette, minimap, and split editors, and (2) Rebuild the Model Builder into a free-form, node-graph canvas (like N8N/ComfyUI) supporting every layer type needed to build any model from CNNs to complete LLMs.

---

## Part 1: VS Code Replica

### 1.1 Syntax Highlighting

The current editor is a plain `<textarea>` with no coloring. Replace it with a layered approach:
- Keep the textarea for input/cursor but make it transparent
- Overlay a `<pre>` element behind it with tokenized, colored code
- Build a simple tokenizer that highlights Python keywords (`import`, `def`, `class`, `for`, `if`, `return`, etc.), strings, comments, numbers, and decorators
- Support JSON highlighting (keys, strings, numbers, booleans)
- The overlay and textarea scroll together in sync

### 1.2 Minimap

- Add a narrow (~60px) right-side column showing a scaled-down view of the entire file
- Render as tiny colored lines representing code density
- Show a viewport indicator rectangle that moves as you scroll
- Clicking the minimap jumps to that position

### 1.3 Command Palette (Cmd+K)

- Global keyboard listener for Cmd+K / Ctrl+K
- Opens a centered modal using the existing `CommandDialog` component
- Searchable list of commands: Open File, Toggle Terminal, Change Theme, Run Code, Zoom In/Out
- Fuzzy matching on command names
- Execute command on selection

### 1.4 Better File Icons

- Use distinct colored icons per file type: Python (yellow), JSON (amber), CSV (green), Markdown (blue), Text (gray)
- Folder icons with open/closed state already exist, keep them

### 1.5 Tab Improvements

- Modified indicator (dot) on tabs with unsaved changes
- Right-click context menu on tabs (Close, Close Others, Close All)
- Tab reordering via drag-and-drop

### 1.6 Split Editor

- Add a "Split Right" button in the tab bar
- Creates a second editor pane side-by-side using ResizablePanelGroup
- Each pane has its own active file and cursor position
- Status bar shows info from the focused pane

### 1.7 Better Terminal

- Add a command input at the bottom of the terminal for typing commands
- Typing `python train_model.py` triggers the run simulation
- Typing `clear` clears the terminal
- Typing `ls` shows file listing
- Typing `cat <file>` shows file content

### 1.8 Keyboard Shortcuts

- Cmd+S: Save (flash a "Saved" indicator)
- Cmd+Shift+P / Cmd+K: Command palette
- Cmd+B: Toggle sidebar
- Cmd+J: Toggle terminal
- Cmd+Tab: Next tab
- Ctrl+`: Toggle terminal

---

## Part 2: N8N for Deep Learning - Complete Model Builder Rebuild

### 2.1 Free-Form Canvas (not a vertical list)

The current builder arranges nodes in a fixed vertical column. Replace with:
- Absolute-positioned nodes that can be placed anywhere on a 2D canvas
- Canvas panning via middle-click-drag or scroll
- Canvas zooming with mouse wheel + Ctrl
- Grid snapping (optional, toggle-able)
- Infinite canvas with dotted grid background

### 2.2 Connection System

Instead of auto-connecting nodes vertically:
- Each node has input port(s) at the top and output port(s) at the bottom (small circles)
- Click-and-drag from an output port to an input port to create a connection
- Connections render as smooth SVG bezier curves
- Connections can be deleted by clicking them
- Support multiple inputs (e.g., Add, Concatenate layers)
- Support multiple outputs (e.g., split paths in ResNet)
- Validate connections: show red highlight for incompatible connections

### 2.3 Comprehensive Layer Library

Organize into categories with 40+ layer types:

**Input/Output:**
- Input (shape config), Output, Lambda

**Core Layers:**
- Dense, Embedding, Flatten, Reshape, Permute, RepeatVector

**Convolutional:**
- Conv1D, Conv2D, Conv3D, DepthwiseConv2D, SeparableConv2D, Conv2DTranspose, Conv1DTranspose

**Recurrent:**
- LSTM, GRU, SimpleRNN, Bidirectional, TimeDistributed

**Attention / Transformer:**
- MultiHeadAttention, SelfAttention, CrossAttention, PositionalEncoding, TransformerEncoderBlock, TransformerDecoderBlock, FeedForward

**Normalization:**
- BatchNorm, LayerNorm, GroupNorm, InstanceNorm, RMSNorm

**Regularization:**
- Dropout, SpatialDropout1D, SpatialDropout2D, AlphaDropout

**Pooling:**
- MaxPool1D, MaxPool2D, AvgPool1D, AvgPool2D, GlobalAvgPool2D, GlobalMaxPool2D, AdaptiveAvgPool2D

**Activation:**
- ReLU, LeakyReLU, GELU, SiLU/Swish, Softmax, Sigmoid, Tanh, Mish

**Merge/Split:**
- Add, Concatenate, Multiply, Average, Subtract, Split

**Loss Functions (as nodes):**
- CrossEntropy, MSE, BCE, CTC, Contrastive, Triplet

**Optimizers (as nodes):**
- Adam, AdamW, SGD, RMSProp, LAMB, Adafactor

**Utility:**
- Comment/Note (text annotation), Group (visual grouping box)

### 2.4 Layer Palette Redesign

- Sidebar organized into collapsible category sections
- Search bar at top to filter layers
- Each layer shows a small icon and name
- Drag from palette to canvas to add
- Double-click to add at center of viewport

### 2.5 Properties Panel Upgrade

- Shows full config for selected node with appropriate input types
- Dropdowns for activation functions, optimizers
- Number inputs with proper constraints per field
- Shape preview: show computed output shape based on inputs
- "Documentation" link that shows a tooltip with layer description

### 2.6 Canvas Interactions

- Select node: click
- Multi-select: Shift+click or drag selection box
- Delete: Backspace/Delete key
- Copy/Paste: Cmd+C / Cmd+V
- Undo/Redo: Cmd+Z / Cmd+Shift+Z (maintain an action history stack)
- Duplicate: Cmd+D
- Right-click context menu on nodes: Duplicate, Delete, Disconnect All

### 2.7 Toolbar Enhancements

- Zoom controls (existing)
- Fit to screen button
- Auto-layout button (arranges nodes in a clean top-to-bottom flow)
- Lock/unlock canvas
- Toggle grid snap
- "Validate" button: checks all connections are valid and shows errors
- "Generate Code" button: produces Python/PyTorch code from the graph

### 2.8 Code Generation

- "Generate Code" button in toolbar
- Traverses the node graph in topological order
- Produces a PyTorch `nn.Module` class definition
- Opens the generated code in the Code Editor view
- Handles sequential paths as `nn.Sequential` and branching as custom forward()

### 2.9 Templates / Presets

- Quick-start templates in the palette:
  - Simple CNN (MNIST)
  - ResNet-18 block
  - LSTM Text Classifier
  - Transformer Encoder
  - Autoencoder
  - GAN (Generator + Discriminator)
  - GPT-style Decoder
- Loading a template populates the canvas with pre-connected nodes

---

## Technical Details

### New files:
- `src/components/studio/editor/SyntaxHighlighter.tsx` - tokenizer + overlay renderer
- `src/components/studio/editor/Minimap.tsx` - scaled code preview
- `src/components/studio/editor/CommandPalette.tsx` - Cmd+K dialog
- `src/components/studio/builder/BuilderCanvas.tsx` - free-form node canvas
- `src/components/studio/builder/BuilderNode.tsx` - individual node component with ports
- `src/components/studio/builder/ConnectionLine.tsx` - SVG bezier curve connections
- `src/components/studio/builder/LayerPalette.tsx` - categorized layer sidebar
- `src/components/studio/builder/PropertiesPanel.tsx` - enhanced config panel
- `src/components/studio/builder/layerRegistry.ts` - all 40+ layer definitions, configs, constraints
- `src/components/studio/builder/codeGenerator.ts` - graph-to-PyTorch code
- `src/components/studio/builder/templates.ts` - preset model templates

### Files to modify:
- `src/components/studio/CodeEditor.tsx` - major rewrite for syntax highlighting, minimap, command palette, split editor, keyboard shortcuts
- `src/components/studio/ModelBuilder.tsx` - complete rewrite to use new canvas system
- `src/pages/Studio.tsx` - wire up command palette globally, pass model state between builder and editor for code generation
- `src/components/studio/StatusBar.tsx` - minor updates for split editor focus tracking

### Implementation order:
1. Layer registry + templates (data foundation for the builder)
2. Canvas + Node + Connection system (core builder engine)
3. Layer palette + properties panel (builder UI)
4. Code generation
5. Syntax highlighter + minimap (editor visuals)
6. Command palette + keyboard shortcuts
7. Split editor + tab improvements
8. Terminal input

