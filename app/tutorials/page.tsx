"use client";

import { useState } from "react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Badge } from "@/components/ui/badge";
import { Clock, ChevronRight, ArrowLeft, BookOpen, Search } from "lucide-react";

interface Tutorial {
  id: string;
  title: string;
  category: string;
  difficulty: "Beginner" | "Intermediate" | "Advanced";
  time: string;
  description: string;
  content: string;
}

const tutorials: Tutorial[] = [
  {
    id: "first-neural-network",
    title: "Build Your First Neural Network",
    category: "Getting Started",
    difficulty: "Beginner",
    time: "30 min",
    description: "Learn to build, train, and evaluate a simple feedforward neural network from scratch using PyTorch in DLWΛY.",
    content: `## Build Your First Neural Network

In this tutorial, you'll build a neural network that classifies handwritten digits from the MNIST dataset.

### Prerequisites
- Basic Python knowledge
- DLWΛY account

### Step 1: Open DLWΛY
Navigate to the Code Editor. You'll see the default MNIST classifier project is already set up for you.

### Step 2: Define the Model

\`\`\`python
import torch
import torch.nn as nn

class NeuralNet(nn.Module):
    def __init__(self):
        super(NeuralNet, self).__init__()
        self.flatten = nn.Flatten()
        self.layers = nn.Sequential(
            nn.Linear(784, 512),
            nn.ReLU(),
            nn.Dropout(0.2),
            nn.Linear(512, 256),
            nn.ReLU(),
            nn.Dropout(0.2),
            nn.Linear(256, 10)
        )

    def forward(self, x):
        x = self.flatten(x)
        return self.layers(x)

model = NeuralNet()
print(model)
\`\`\`

### Step 3: Train the Model

\`\`\`python
criterion = nn.CrossEntropyLoss()
optimizer = torch.optim.Adam(model.parameters(), lr=0.001)

for epoch in range(10):
    for images, labels in train_loader:
        outputs = model(images)
        loss = criterion(outputs, labels)
        optimizer.zero_grad()
        loss.backward()
        optimizer.step()
    print(f'Epoch {epoch+1}/10, Loss: {loss.item():.4f}')
\`\`\`

### Step 4: Evaluate
Run the model on the test set and see your accuracy, typically 98%+ after 10 epochs.

### Next Steps
- Try changing the hidden layer sizes
- Add batch normalization
- Experiment with different optimizers`,
  },
  {
    id: "pytorch-intro",
    title: "Intro to PyTorch in DLWΛY",
    category: "Getting Started",
    difficulty: "Beginner",
    time: "20 min",
    description: "Get familiar with the PyTorch API within the browser-based DLWΛY environment powered by Pyodide.",
    content: `## Intro to PyTorch in DLWΛY

DLWΛY runs PyTorch via Pyodide, a full Python runtime in the browser. This tutorial walks you through the basics.

### Tensors

\`\`\`python
import torch

# Create tensors
x = torch.tensor([1.0, 2.0, 3.0])
y = torch.zeros(3, 4)
z = torch.randn(2, 3)

print(x, y.shape, z)
\`\`\`

### Autograd

\`\`\`python
x = torch.tensor(2.0, requires_grad=True)
y = x ** 2 + 3 * x + 1
y.backward()
print(x.grad)  # dy/dx = 2x + 3 = 7
\`\`\`

### Building Layers

\`\`\`python
import torch.nn as nn

layer = nn.Linear(10, 5)
inp = torch.randn(32, 10)
out = layer(inp)
print(out.shape)  # [32, 5]
\`\`\``,
  },
  {
    id: "data-loading",
    title: "Data Loading & Preprocessing",
    category: "Getting Started",
    difficulty: "Beginner",
    time: "25 min",
    description: "Learn to load, transform, and batch datasets using PyTorch DataLoader and torchvision transforms.",
    content: `## Data Loading & Preprocessing

### Using DataLoader

\`\`\`python
from torch.utils.data import DataLoader, TensorDataset
import torch

X = torch.randn(1000, 10)
y = torch.randint(0, 3, (1000,))

dataset = TensorDataset(X, y)
loader = DataLoader(dataset, batch_size=32, shuffle=True)

for batch_X, batch_y in loader:
    print(batch_X.shape, batch_y.shape)
    break
\`\`\`

### Transforms

\`\`\`python
from torchvision import transforms

transform = transforms.Compose([
    transforms.ToTensor(),
    transforms.Normalize(mean=[0.5], std=[0.5]),
    transforms.RandomHorizontalFlip(),
])
\`\`\``,
  },
  {
    id: "resnet-classification",
    title: "Image Classification with ResNet",
    category: "Computer Vision",
    difficulty: "Intermediate",
    time: "45 min",
    description: "Fine-tune a pretrained ResNet-50 model on a custom image classification dataset using transfer learning.",
    content: `## Image Classification with ResNet

### Load Pretrained ResNet

\`\`\`python
import torchvision.models as models
import torch.nn as nn

model = models.resnet50(pretrained=True)

# Freeze all layers
for param in model.parameters():
    param.requires_grad = False

# Replace classifier
model.fc = nn.Linear(model.fc.in_features, num_classes)
\`\`\`

### Fine-tune

Only train the final layer for fast convergence on small datasets.`,
  },
  {
    id: "yolo-detection",
    title: "Object Detection with YOLO",
    category: "Computer Vision",
    difficulty: "Advanced",
    time: "60 min",
    description: "Implement real-time object detection using YOLOv8 and visualize bounding boxes on images and video.",
    content: `## Object Detection with YOLO

### Install YOLOv8

\`\`\`python
# In the Packages tab, install:
# ultralytics
from ultralytics import YOLO

model = YOLO('yolov8n.pt')
results = model('image.jpg')
results[0].show()
\`\`\``,
  },
  {
    id: "style-transfer",
    title: "Neural Style Transfer",
    category: "Computer Vision",
    difficulty: "Intermediate",
    time: "40 min",
    description: "Apply artistic styles from famous paintings to your photos using convolutional neural networks.",
    content: `## Neural Style Transfer

### Extract Features

\`\`\`python
import torch
import torchvision.models as models

vgg = models.vgg19(pretrained=True).features.eval()

def get_features(image, model, layers=None):
    if layers is None:
        layers = {'0': 'conv1_1', '5': 'conv2_1',
                  '10': 'conv3_1', '19': 'conv4_1', '28': 'conv5_1'}
    features = {}
    x = image
    for name, layer in model._modules.items():
        x = layer(x)
        if name in layers:
            features[layers[name]] = x
    return features
\`\`\``,
  },
  {
    id: "bert-classification",
    title: "Text Classification with BERT",
    category: "NLP",
    difficulty: "Intermediate",
    time: "50 min",
    description: "Fine-tune BERT for sentiment analysis or topic classification using the Hugging Face Transformers library.",
    content: `## Text Classification with BERT

### Load BERT

\`\`\`python
from transformers import BertTokenizer, BertForSequenceClassification

tokenizer = BertTokenizer.from_pretrained('bert-base-uncased')
model = BertForSequenceClassification.from_pretrained('bert-base-uncased', num_labels=2)

text = "DLWΛY is amazing!"
inputs = tokenizer(text, return_tensors='pt', truncation=True, max_length=128)
outputs = model(**inputs)
logits = outputs.logits
\`\`\``,
  },
  {
    id: "gpt2-finetuning",
    title: "Fine-tuning GPT-2",
    category: "NLP",
    difficulty: "Advanced",
    time: "90 min",
    description: "Fine-tune GPT-2 on a custom text dataset to generate domain-specific text completions.",
    content: `## Fine-tuning GPT-2

### Load and Tokenize

\`\`\`python
from transformers import GPT2LMHeadModel, GPT2Tokenizer, TextDataset, DataCollatorForLanguageModeling

tokenizer = GPT2Tokenizer.from_pretrained('gpt2')
model = GPT2LMHeadModel.from_pretrained('gpt2')
\`\`\``,
  },
  {
    id: "sentiment-analysis",
    title: "Sentiment Analysis Pipeline",
    category: "NLP",
    difficulty: "Beginner",
    time: "20 min",
    description: "Build a sentiment classifier using pre-trained models and evaluate it on real-world review datasets.",
    content: `## Sentiment Analysis Pipeline

### Quick Sentiment with Pipeline

\`\`\`python
from transformers import pipeline

classifier = pipeline("sentiment-analysis")
result = classifier("I absolutely love this product!")
print(result)  # [{'label': 'POSITIVE', 'score': 0.9998}]
\`\`\``,
  },
];

const categories = ["All", "Getting Started", "Computer Vision", "NLP", "Reinforcement Learning", "Time Series"];

const difficultyColor = {
  Beginner: "bg-green-500/15 text-green-600 border-green-500/20",
  Intermediate: "bg-yellow-500/15 text-yellow-600 border-yellow-500/20",
  Advanced: "bg-red-500/15 text-red-600 border-red-500/20",
};

export default function Tutorials() {
  const [activeCategory, setActiveCategory] = useState("All");
  const [selectedTutorial, setSelectedTutorial] = useState<Tutorial | null>(null);
  const [search, setSearch] = useState("");

  const filtered = tutorials.filter(t => {
    const matchCat = activeCategory === "All" || t.category === activeCategory;
    const matchSearch = !search || t.title.toLowerCase().includes(search.toLowerCase()) || t.description.toLowerCase().includes(search.toLowerCase());
    return matchCat && matchSearch;
  });

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar />
      <div className="flex flex-1 pt-16">
        {/* Sidebar */}
        <aside className="w-64 shrink-0 border-r border-border bg-background sticky top-16 h-[calc(100vh-4rem)] overflow-y-auto">
          <div className="p-4">
            <div className="relative mb-4">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search tutorials..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-muted/50 border border-border rounded-md outline-none focus:border-primary"
              />
            </div>
            <p className="text-xs font-semibold uppercase text-muted-foreground tracking-wider mb-3">Categories</p>
            <nav className="space-y-0.5">
              {categories.map(cat => (
                <button
                  key={cat}
                  onClick={() => { setActiveCategory(cat); setSelectedTutorial(null); }}
                  className={`w-full text-left px-3 py-2 rounded-md text-sm transition-colors ${activeCategory === cat ? "bg-primary/10 text-primary font-medium" : "text-muted-foreground hover:text-foreground hover:bg-muted/50"}`}
                >
                  {cat}
                </button>
              ))}
            </nav>
          </div>
        </aside>

        {/* Main content */}
        <main className="flex-1 overflow-y-auto">
          {selectedTutorial ? (
            <div className="max-w-3xl mx-auto px-8 py-10">
              <button
                onClick={() => setSelectedTutorial(null)}
                className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-6 transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back to tutorials
              </button>
              <div className="flex items-center gap-3 mb-2">
                <span className="text-xs text-muted-foreground">{selectedTutorial.category}</span>
                <ChevronRight className="h-3 w-3 text-muted-foreground" />
                <Badge className={`text-[10px] border ${difficultyColor[selectedTutorial.difficulty]}`}>
                  {selectedTutorial.difficulty}
                </Badge>
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Clock className="h-3 w-3" /> {selectedTutorial.time}
                </span>
              </div>
              <h1 className="font-display text-3xl font-bold tracking-tight mb-6">{selectedTutorial.title}</h1>
              <div className="prose prose-sm dark:prose-invert max-w-none">
                {selectedTutorial.content.split("\n").map((line, i) => {
                  if (line.startsWith("## ")) return <h2 key={i} className="text-xl font-bold mt-8 mb-3">{line.slice(3)}</h2>;
                  if (line.startsWith("### ")) return <h3 key={i} className="text-base font-semibold mt-5 mb-2">{line.slice(4)}</h3>;
                  if (line.startsWith("```")) return null;
                  if (line.startsWith("- ")) return <li key={i} className="text-sm text-muted-foreground ml-4">{line.slice(2)}</li>;
                  if (line.trim() === "") return <div key={i} className="h-2" />;
                  return <p key={i} className="text-sm text-muted-foreground leading-relaxed">{line}</p>;
                })}
              </div>
              <div className="mt-10 p-4 rounded-lg border border-border bg-muted/30">
                <p className="text-sm font-medium mb-1">Try it in DLWΛY</p>
                <p className="text-xs text-muted-foreground mb-3">Open the Code Editor and paste the snippets above to run them with real Python.</p>
                <a href="/studio" className="inline-flex items-center gap-2 text-sm bg-primary text-primary-foreground px-4 py-2 rounded-md hover:bg-primary/90 transition-colors">
                  Open Studio <ChevronRight className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          ) : (
            <div className="px-8 py-10">
              <div className="mb-8">
                <h1 className="font-display text-3xl font-bold tracking-tight mb-2">Tutorials</h1>
                <p className="text-muted-foreground">Step-by-step guides to build real ML projects in DLWΛY.</p>
              </div>
              {filtered.length === 0 ? (
                <div className="text-center py-20 text-muted-foreground">No tutorials match your search.</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filtered.map(tut => (
                    <button
                      key={tut.id}
                      onClick={() => setSelectedTutorial(tut)}
                      className="text-left border border-border rounded-xl p-5 hover:border-primary/50 hover:bg-primary/5 transition-all group"
                    >
                      <div className="flex items-start justify-between mb-3">
                        <div className="h-9 w-9 rounded-lg bg-primary/10 flex items-center justify-center">
                          <BookOpen className="h-4 w-4 text-primary" />
                        </div>
                        <Badge className={`text-[10px] border ${difficultyColor[tut.difficulty]}`}>
                          {tut.difficulty}
                        </Badge>
                      </div>
                      <h3 className="font-semibold text-sm mb-1.5 group-hover:text-primary transition-colors">{tut.title}</h3>
                      <p className="text-xs text-muted-foreground leading-relaxed mb-3">{tut.description}</p>
                      <div className="flex items-center gap-3 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{tut.time}</span>
                        <span className="text-primary/60">{tut.category}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </main>
      </div>
      <Footer />
    </div>
  );
}
