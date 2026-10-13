// The projects the Explorer can start from. The first is also what the editor holds before any
// project is open. Projects (components/studio/Projects.tsx) lists the same templates.

import { Atom, FileText, Terminal, Zap } from "lucide-react";
import type { FileItem } from "./files";

// ─── JS/TS TensorFlow.js Default Project ─────────────────────────────────────
export const INITIAL_FILE_TREE: FileItem[] = [
  {
    name: "src",
    type: "folder",
    children: [
      { name: "src/model.js", type: "file", language: "javascript" },
      { name: "src/train.js", type: "file", language: "javascript" },
      { name: "src/data.js", type: "file", language: "javascript" },
    ],
  },
  { name: "index.js", type: "file", language: "javascript" },
  { name: "package.json", type: "file", language: "json" },
  { name: "README.md", type: "file", language: "markdown" },
];

export const defaultFileContents: Record<string, string> = {
  "index.js": `// Entry point, run this with: node index.js
// Make sure to run 'npm install' first

const { train } = require('./src/train');
await train();
`,

  "src/model.js": `const tf = require('@tensorflow/tfjs');

/**
 * Build a simple dense neural network for MNIST-like classification.
 * Input: 784 features (28x28 pixels flattened)
 * Output: 10 classes (digits 0-9)
 */
function createModel() {
  const model = tf.sequential({
    layers: [
      tf.layers.dense({ inputShape: [784], units: 128, activation: 'relu', name: 'hidden1' }),
      tf.layers.dropout({ rate: 0.2 }),
      tf.layers.dense({ units: 64, activation: 'relu', name: 'hidden2' }),
      tf.layers.dropout({ rate: 0.1 }),
      tf.layers.dense({ units: 10, activation: 'softmax', name: 'output' }),
    ]
  });

  model.compile({
    optimizer: tf.train.adam(0.001),
    loss: 'categoricalCrossentropy',
    metrics: ['accuracy'],
  });

  return model;
}

module.exports = { createModel };
`,

  "src/data.js": `const tf = require('@tensorflow/tfjs');

/**
 * Generate synthetic training data that mimics MNIST.
 * In a real project, you'd load actual MNIST data here.
 */
function generateData(numSamples = 1000) {
  // Random pixel values [0, 1] for each of 784 pixels
  const xs = tf.randomUniform([numSamples, 784]);

  // Random one-hot labels for 10 classes
  const labelIndices = tf.floor(tf.mul(tf.randomUniform([numSamples]), 10)).toInt();
  const ys = tf.oneHot(labelIndices, 10).toFloat();

  return { xs, ys };
}

module.exports = { generateData };
`,

  "src/train.js": `const tf = require('@tensorflow/tfjs');
const { createModel } = require('./model');
const { generateData } = require('./data');

async function setupBackend() {
  // Try WebGPU first (Chrome 113+), then WebGL, then CPU
  const backends = ['webgpu', 'webgl', 'cpu'];
  for (const backend of backends) {
    try {
      await tf.setBackend(backend);
      await tf.ready();
      console.log(\`✓ Backend: \${tf.getBackend()}\`);
      return;
    } catch (e) {
      console.warn(\`Backend \${backend} unavailable, trying next...\`);
    }
  }
}

async function train() {
  await setupBackend();
  console.log(\`TensorFlow.js v\${tf.version.tfjs}\`);

  const model = createModel();
  console.log('\\nModel architecture:');
  model.summary();

  const SAMPLES = 2000;
  const EPOCHS = 20;
  const BATCH_SIZE = 64;

  console.log(\`\\nGenerating \${SAMPLES} synthetic training samples...\`);
  const { xs, ys } = generateData(SAMPLES);

  console.log('Starting training...\\n');
  await model.fit(xs, ys, {
    epochs: EPOCHS,
    batchSize: BATCH_SIZE,
    validationSplit: 0.1,
    shuffle: true,
    callbacks: {
      onEpochEnd: async (epoch, logs) => {
        const loss = logs.loss.toFixed(4);
        const acc = (logs.acc * 100).toFixed(2);
        const valLoss = logs.val_loss?.toFixed(4) ?? 'N/A';
        const valAcc = logs.val_acc ? (logs.val_acc * 100).toFixed(2) + '%' : 'N/A';
        console.log(
          \`Epoch \${epoch + 1}/\${EPOCHS}  \` +
          \`loss: \${loss}  acc: \${acc}%  \` +
          \`val_loss: \${valLoss}  val_acc: \${valAcc}\`
        );

        // Keep the latest completed epoch on disk so this run can be resumed
        // if it is interrupted. DLWAY writes this to checkpoints/mnist-classifier/.
        await dlway.saveCheckpoint(model, 'mnist-classifier', epoch + 1, EPOCHS, {
          loss: logs.loss,
          accuracy: logs.acc,
          valLoss: logs.val_loss,
          valAccuracy: logs.val_acc,
        });
      },
    },
  });

  console.log('\\n✓ Training complete!');

  // Save the completed model as a self-contained artifact in models/. The
  // Deployment module discovers these artifacts automatically.
  await dlway.saveModel(model, 'mnist-classifier');

  // Quick inference test
  const testInput = tf.randomUniform([1, 784]);
  const prediction = model.predict(testInput);
  const classIndex = (await prediction.argMax(-1).data())[0];
  console.log(\`Test prediction: class \${classIndex}\`);

  // Clean up tensors
  xs.dispose();
  ys.dispose();
  testInput.dispose();
  prediction.dispose();

  console.log(\`\\nMemory: \${JSON.stringify(tf.memory())}\`);
}

module.exports = { train };

// Train when this file is the one being run (node src/train.js), but not when another file
// requires it, index.js requires it and starts training itself. A file that is only required
// can't use top-level await, which is why this returns the promise instead of awaiting it.
if (require.main === module) {
  return train();
}
`,

  "package.json": `{
  "name": "tensorflow-js-starter",
  "version": "1.0.0",
  "description": "TensorFlow.js neural network with WebGPU acceleration",
  "main": "index.js",
  "scripts": {
    "start": "node index.js",
    "train": "node src/train.js",
    "dev": "node --watch index.js"
  },
  "dependencies": {
    "@tensorflow/tfjs": "^4.22.0"
  },
  "engines": {
    "node": ">=18.0.0"
  }
}
`,

  "README.md": `# TensorFlow.js Starter

A neural network trained in your browser using TensorFlow.js with **WebGPU acceleration**.

## Quick Start

\`\`\`bash
# Install dependencies (simulated. TF.js is loaded from CDN at runtime)
npm install

# Run the training script
node src/train.js

# Or run via entry point
node index.js
\`\`\`

## Architecture

- **Input**: 784 features (28×28 flattened pixels)
- **Hidden layers**: 128 → 64 units (ReLU + Dropout)
- **Output**: 10 classes (Softmax)
- **Optimizer**: Adam (lr=0.001)
- **Backend**: WebGPU > WebGL > CPU (auto-detected)

## GPU Acceleration

This project uses the **WebGPU** backend when available (Chrome 113+).
WebGPU provides near-native GPU performance directly in the browser,
with the same GPU used for gaming and professional workloads.

## Files

| File | Purpose |
|---|---|
| \`src/model.js\` | Model architecture definition |
| \`src/train.js\` | Training loop with backend setup |
| \`src/data.js\` | Data generation / loading |
| \`index.js\` | Entry point |

## Saved artifacts

When run from DLWAY with a project folder open, the training script saves the
completed model to \`models/mnist-classifier.json\` and a rolling recovery
checkpoint to \`checkpoints/mnist-classifier/latest.json\`. The completed model
will then appear in the Deployment module.
`,
};

// ─── Templates ────────────────────────────────────────────────────────────────
export const TEMPLATES = {
  tensorflow: {
    name: "TensorFlow.js + WebGPU",
    icon: Zap,
    fileTree: INITIAL_FILE_TREE,
    contents: defaultFileContents,
    defaultFile: "src/train.js",
    openTabs: ["src/train.js", "src/model.js", "package.json"],
  },
  python: {
    name: "Python Data Science",
    icon: "PY",
    fileTree: [
      { name: "main.py", type: "file" as const, language: "python" },
      { name: "requirements.txt", type: "file" as const, language: "text" },
      { name: "README.md", type: "file" as const, language: "markdown" },
    ],
    contents: {
      "main.py": `import numpy as np
import pandas as pd
import matplotlib.pyplot as plt

values = np.array([12, 18, 25, 32, 46, 58], dtype=float)
growth = pd.Series(values).pct_change().fillna(0)

df = pd.DataFrame({
    "week": np.arange(1, len(values) + 1),
    "users": values,
    "growth": growth,
})

print(df)
print("\\nMean users:", round(df["users"].mean(), 2))
print("Best growth week:", int(df.loc[df["growth"].idxmax(), "week"]))

plt.plot(df["week"], df["users"], marker="o")
plt.title("Weekly users")
plt.xlabel("Week")
plt.ylabel("Users")
plt.show()
`,
      "requirements.txt": `numpy
pandas
matplotlib
scipy
scikit-learn
`,
      "README.md": `# Python Data Science

Run \`python main.py\` or press Run. Packages are loaded in the browser with Pyodide.

You can install pure-Python or Pyodide-supported packages with:

\`\`\`bash
pip install numpy pandas matplotlib scikit-learn
pip install -r requirements.txt
\`\`\`
`,
    },
    defaultFile: "main.py",
    openTabs: ["main.py", "requirements.txt"],
  },
  react: {
    name: "React + TypeScript",
    icon: Atom,
    fileTree: [
      {
        name: "src",
        type: "folder" as const,
        children: [
          {
            name: "src/App.tsx",
            type: "file" as const,
            language: "typescript",
          },
          {
            name: "src/main.tsx",
            type: "file" as const,
            language: "typescript",
          },
          { name: "src/index.css", type: "file" as const, language: "css" },
        ],
      },
      { name: "package.json", type: "file" as const, language: "json" },
      { name: "tsconfig.json", type: "file" as const, language: "json" },
      { name: "README.md", type: "file" as const, language: "markdown" },
    ],
    contents: {
      "src/App.tsx": `import React, { useState } from 'react';

export default function App() {
  const [count, setCount] = useState(0);

  return (
    <div className="app">
      <h1>React + TypeScript App</h1>
      <button onClick={() => setCount(c => c + 1)}>
        Count: {count}
      </button>
    </div>
  );
}
`,
      "src/main.tsx": `import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
`,
      "src/index.css": `body { margin: 0; font-family: sans-serif; }
.app { padding: 2rem; text-align: center; }
`,
      "package.json": `{
  "name": "react-typescript-app",
  "version": "1.0.0",
  "scripts": {
    "dev": "vite",
    "build": "tsc && vite build"
  },
  "dependencies": {
    "react": "^18.3.0",
    "react-dom": "^18.3.0"
  },
  "devDependencies": {
    "@types/react": "^18.3.0",
    "typescript": "^5.4.5",
    "vite": "^5.0.0"
  }
}
`,
      "tsconfig.json": `{
  "compilerOptions": {
    "target": "ES2020",
    "lib": ["ES2020", "DOM"],
    "jsx": "react-jsx",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true
  }
}
`,
      "README.md": `# React + TypeScript App\n\n\`\`\`bash\nnpm install\nnpm run dev\n\`\`\`\n`,
    },
    defaultFile: "src/App.tsx",
    openTabs: ["src/App.tsx", "src/main.tsx", "package.json"],
  },
  node: {
    name: "Node.js CLI Tool",
    icon: Terminal,
    fileTree: [
      { name: "index.js", type: "file" as const, language: "javascript" },
      { name: "package.json", type: "file" as const, language: "json" },
      { name: "README.md", type: "file" as const, language: "markdown" },
    ],
    contents: {
      "index.js": `#!/usr/bin/env node
// Node.js CLI Tool

const args = process.argv.slice(2);

function main() {
  console.log('Hello from Node.js CLI!');
  console.log('Arguments:', args);

  if (args[0] === 'greet') {
    const name = args[1] || 'World';
    console.log(\`Hello, \${name}!\`);
  } else {
    console.log('Usage: node index.js greet [name]');
  }
}

main();
`,
      "package.json": `{
  "name": "node-cli-tool",
  "version": "1.0.0",
  "description": "A Node.js CLI tool",
  "main": "index.js",
  "bin": { "cli": "./index.js" },
  "scripts": {
    "start": "node index.js"
  }
}
`,
      "README.md": `# Node.js CLI Tool\n\n\`\`\`bash\nnode index.js greet World\n\`\`\`\n`,
    },
    defaultFile: "index.js",
    openTabs: ["index.js", "package.json"],
  },
  empty: {
    name: "Empty Project",
    icon: FileText,
    fileTree: [
      { name: "index.js", type: "file" as const, language: "javascript" },
      { name: "package.json", type: "file" as const, language: "json" },
    ],
    contents: {
      "index.js": `// Start coding here\nconsole.log('Hello, World!');\n`,
      "package.json": `{\n  "name": "my-project",\n  "version": "1.0.0"\n}\n`,
    },
    defaultFile: "index.js",
    openTabs: ["index.js"],
  },
};

export type TemplateKey = keyof typeof TEMPLATES;
