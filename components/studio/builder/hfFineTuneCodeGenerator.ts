// Generates a downloadable Python fine-tuning script (transformers + PEFT LoRA + datasets) for a
// Hugging Face Hub model — the export half of the fine-tuning feature, for models that cannot run real
// backprop in the browser (see lib/fineTune/plan.ts). The person runs it elsewhere (Colab, a local
// GPU box, a cloud notebook); DLWAY does not.
//
// Scoped to the two most common fine-tuning targets: text classification
// (AutoModelForSequenceClassification) and causal-LM / instruction tuning (AutoModelForCausalLM).
// Other pipeline tasks still get a working script (classification template) with a comment flagging
// that the model / head setup may need hand adjustment, rather than no script at all.
//
// What the script does, so that its numbers can be trusted:
//   - validates on the data's own "split" column when it has one, otherwise on 10% held out — from
//     every class for a classifier, so a sorted file is not validated on its last class only;
//   - pads each batch to its longest text (not to a fixed length) and cuts texts at MAX_LENGTH;
//   - adapts the attention layers the model's architecture names (LoRA `target_modules`), and says
//     what it adapted when it does not know the architecture;
//   - reports accuracy and macro-F1 for a classifier, and loss for a language model, each epoch, and
//     keeps the best epoch.

import type { HFModelSelection } from "@/lib/ml/huggingFacePipeline";

export interface HFFineTuneOptions {
  epochs: number;
  batchSize: number;
  learningRate: number;
  loraR: number;
  loraAlpha: number;
  loraDropout: number;
  /** CSV file the script expects alongside itself — see ScriptGenPanel's zip bundling. */
  datasetFileName: string;
  textColumn: string;
  /** Present for classification tasks; absent for causal-LM/text-generation (next-token target is the text column itself). */
  labelColumn?: string;
  classNames?: string[];
  outputDir: string;
  /** The Hub's `model_type` for the model ("distilbert", "llama", …): which attention layers LoRA adapts. */
  modelType?: string | null;
  /** Longest text, in tokens; longer ones are cut. Defaults to 256 for classification and 512 for a language model. */
  maxLength?: number;
  /** A column of the CSV that says "train" or "val" for each row. Absent: the script holds out 10%. */
  splitColumn?: string;
  /** "auto" trains in half precision when a CUDA GPU is there; "off" never does. Default "auto". */
  mixedPrecision?: "auto" | "off";
  /** The layers LoRA adapts, when the person named them; otherwise the architecture's own attention layers. */
  targetModules?: string[];
}

const CAUSAL_LM_TASKS = new Set(["text-generation", "summarization", "translation", "fill-mask"]);

export function isCausalLM(task: string): boolean {
  return CAUSAL_LM_TASKS.has(task);
}

/** The projection layers LoRA adapts for a Hub `model_type`; null when the architecture is not one DLWAY knows
 *  (PEFT then falls back to its own default for the architecture, if it has one). */
const TARGET_MODULES: Record<string, string[]> = {
  distilbert: ["q_lin", "v_lin"],
  bert: ["query", "value"],
  roberta: ["query", "value"],
  xlm_roberta: ["query", "value"],
  electra: ["query", "value"],
  deberta: ["query_proj", "value_proj"],
  deberta_v2: ["query_proj", "value_proj"],
  albert: ["query", "value"],
  gpt2: ["c_attn"],
  gpt_neo: ["q_proj", "v_proj"],
  gptj: ["q_proj", "v_proj"],
  gpt_neox: ["query_key_value"],
  falcon: ["query_key_value"],
  bloom: ["query_key_value"],
  opt: ["q_proj", "v_proj"],
  llama: ["q_proj", "v_proj"],
  mistral: ["q_proj", "v_proj"],
  mixtral: ["q_proj", "v_proj"],
  qwen2: ["q_proj", "v_proj"],
  gemma: ["q_proj", "v_proj"],
  gemma2: ["q_proj", "v_proj"],
  phi: ["q_proj", "v_proj"],
  phi3: ["qkv_proj"],
  t5: ["q", "v"],
  mt5: ["q", "v"],
  bart: ["q_proj", "v_proj"],
  marian: ["q_proj", "v_proj"],
  pegasus: ["q_proj", "v_proj"],
};

export function loraTargetModules(modelType: string | null | undefined): string[] | null {
  return (modelType && TARGET_MODULES[modelType.toLowerCase().replace(/-/g, "_")]) || null;
}

/** A length, in tokens, that fits about 95% of the texts, for MAX_LENGTH: estimated from word counts
 *  (a token is about three-quarters of a word), rounded up to a multiple of 16, within 32 to 512. */
export function suggestMaxLength(texts: readonly unknown[]): number {
  const counts: number[] = [];
  const step = Math.max(1, Math.floor(texts.length / 2000));
  for (let i = 0; i < texts.length; i += step) {
    const text = String(texts[i] ?? "").trim();
    if (text) counts.push(Math.ceil(text.split(/\s+/).length / 0.75) + 2);
  }
  if (counts.length === 0) return 128;
  counts.sort((a, b) => a - b);
  const p95 = counts[Math.max(0, Math.ceil(counts.length * 0.95) - 1)];
  return Math.min(512, Math.max(32, Math.ceil(p95 / 16) * 16));
}

const py = (value: string) => JSON.stringify(value);

export function generateHFFineTuneScript(selection: HFModelSelection, options: HFFineTuneOptions): string {
  const causal = isCausalLM(selection.task);
  const classify = !causal;
  const named = options.targetModules && options.targetModules.length > 0 ? options.targetModules : null;
  const targets = named ?? loraTargetModules(options.modelType);
  const maxLength = options.maxLength ?? (causal ? 512 : 256);
  const lines: string[] = [];

  lines.push("#!/usr/bin/env python3");
  lines.push(`"""Fine-tunes ${selection.modelId} (task: ${selection.task}) with LoRA, generated by DLWAY."""`);
  if (classify && !options.labelColumn) {
    lines.push(`# NOTE: task "${selection.task}" isn't one of DLWAY's two built-in templates`);
    lines.push("# (text-classification / causal-LM) — this defaults to the classification");
    lines.push("# template. Check the model/head setup below before running.");
  }
  lines.push("");
  lines.push("import numpy as np");
  lines.push("import pandas as pd");
  lines.push("import torch");
  lines.push("from datasets import Dataset");
  if (causal) {
    lines.push("from transformers import AutoModelForCausalLM, AutoTokenizer, TrainingArguments, Trainer, DataCollatorForLanguageModeling");
  } else {
    lines.push("from transformers import AutoModelForSequenceClassification, AutoTokenizer, TrainingArguments, Trainer, DataCollatorWithPadding");
  }
  lines.push("from peft import LoraConfig, get_peft_model, TaskType");
  lines.push("");
  lines.push(`MODEL_ID = ${py(selection.modelId)}`);
  lines.push(`DATASET_PATH = ${py(options.datasetFileName)}`);
  lines.push(`TEXT_COLUMN = ${py(options.textColumn)}`);
  if (classify) {
    lines.push(`LABEL_COLUMN = ${py(options.labelColumn ?? "label")}`);
    lines.push(`CLASS_NAMES = ${JSON.stringify(options.classNames ?? [])}`);
  }
  lines.push(`SPLIT_COLUMN = ${options.splitColumn ? py(options.splitColumn) : "None"}  # a column of "train" / "val"; None holds out 10%`);
  lines.push(`MAX_LENGTH = ${maxLength}  # longer texts are cut here; each batch is padded only to its own longest text`);
  lines.push(`OUTPUT_DIR = ${py(options.outputDir)}`);
  lines.push("");
  lines.push("tokenizer = AutoTokenizer.from_pretrained(MODEL_ID)");
  lines.push("if tokenizer.pad_token is None:");
  lines.push("    tokenizer.pad_token = tokenizer.eos_token or tokenizer.unk_token");
  lines.push("");
  lines.push("df = pd.read_csv(DATASET_PATH)");
  lines.push("df = df.dropna(subset=[TEXT_COLUMN])");

  if (classify) {
    lines.push("label_names = CLASS_NAMES or sorted(df[LABEL_COLUMN].astype(str).unique().tolist())");
    lines.push("label2id = {name: i for i, name in enumerate(label_names)}");
    lines.push('df["label"] = df[LABEL_COLUMN].astype(str).map(label2id)');
    lines.push('df = df.dropna(subset=["label"])  # a label that is not one of the classes cannot be learned');
    lines.push('df["label"] = df["label"].astype(int)');
  }
  lines.push("");
  lines.push("if SPLIT_COLUMN:");
  lines.push('    train_df = df[df[SPLIT_COLUMN].astype(str) == "train"]');
  lines.push('    eval_df = df[df[SPLIT_COLUMN].astype(str) == "val"]');
  lines.push("else:");
  if (classify) {
    lines.push("    # Hold out 10% from every class, so a file sorted by class is not validated on its last class only.");
    lines.push("    eval_index = []");
    lines.push('    for _, group in df.groupby("label"):');
    lines.push("        if len(group) > 1:");
    lines.push("            eval_index.extend(group.sample(max(1, round(len(group) * 0.1)), random_state=42).index)");
    lines.push("    eval_df = df.loc[eval_index]");
    lines.push("    train_df = df.drop(eval_index)");
  } else {
    lines.push("    eval_df = df.sample(frac=0.1, random_state=42)");
    lines.push("    train_df = df.drop(eval_df.index)");
  }
  lines.push('print(f"{len(train_df)} rows to train on, {len(eval_df)} to validate on")');
  lines.push("");
  lines.push("def tokenize(batch):");
  lines.push("    return tokenizer(batch[TEXT_COLUMN], truncation=True, max_length=MAX_LENGTH)");
  lines.push("");
  const columns = classify ? "[TEXT_COLUMN, \"label\"]" : "[TEXT_COLUMN]";
  lines.push(`columns = ${columns}`);
  lines.push("train_ds = Dataset.from_pandas(train_df[columns], preserve_index=False).map(tokenize, batched=True, remove_columns=[TEXT_COLUMN])");
  lines.push("eval_ds = Dataset.from_pandas(eval_df[columns], preserve_index=False).map(tokenize, batched=True, remove_columns=[TEXT_COLUMN])");
  lines.push("");

  if (causal) {
    lines.push("model = AutoModelForCausalLM.from_pretrained(MODEL_ID)");
  } else {
    lines.push("model = AutoModelForSequenceClassification.from_pretrained(");
    lines.push("    MODEL_ID, num_labels=len(label_names), id2label={i: n for i, n in enumerate(label_names)}, label2id=label2id,");
    lines.push(")");
  }
  lines.push("lora_config = LoraConfig(");
  lines.push(`    r=${options.loraR}, lora_alpha=${options.loraAlpha}, lora_dropout=${options.loraDropout},`);
  lines.push(`    task_type=TaskType.${causal ? "CAUSAL_LM" : "SEQ_CLS"},`);
  if (targets) lines.push(`    target_modules=${JSON.stringify(targets)},  # ${named ? "the layers named in the model graph" : `the attention layers of a ${options.modelType} model`}`);
  else lines.push("    # target_modules is left to PEFT, which knows the common architectures. If it stops with an error naming it,");
  if (!targets) lines.push("    # name the model's attention projection layers as target_modules (many use q_proj and v_proj).");
  lines.push(")");
  lines.push("model = get_peft_model(model, lora_config)");
  lines.push("model.print_trainable_parameters()");
  lines.push("");

  if (classify) {
    lines.push("def compute_metrics(eval_pred):");
    lines.push("    logits, labels = eval_pred");
    lines.push("    predictions = np.argmax(logits, axis=-1)");
    lines.push("    f1s = []");
    lines.push("    for c in range(len(label_names)):");
    lines.push("        tp = int(((predictions == c) & (labels == c)).sum())");
    lines.push("        fp = int(((predictions == c) & (labels != c)).sum())");
    lines.push("        fn = int(((predictions != c) & (labels == c)).sum())");
    lines.push("        precision = tp / (tp + fp) if tp + fp else 0.0");
    lines.push("        recall = tp / (tp + fn) if tp + fn else 0.0");
    lines.push("        f1s.append(2 * precision * recall / (precision + recall) if precision + recall else 0.0)");
    lines.push('    return {"accuracy": float((predictions == labels).mean()), "macro_f1": float(np.mean(f1s))}');
    lines.push("");
  }

  lines.push("training_args = TrainingArguments(");
  lines.push("    output_dir=OUTPUT_DIR,");
  lines.push(`    num_train_epochs=${options.epochs},`);
  lines.push(`    per_device_train_batch_size=${options.batchSize},`);
  lines.push(`    per_device_eval_batch_size=${options.batchSize},`);
  lines.push(`    learning_rate=${options.learningRate},`);
  lines.push('    eval_strategy="epoch",');
  lines.push('    save_strategy="epoch",');
  lines.push("    load_best_model_at_end=True,  # the best epoch is the one kept");
  lines.push(`    metric_for_best_model=${classify ? '"macro_f1"' : '"eval_loss"'},`);
  lines.push(`    greater_is_better=${classify ? "True" : "False"},`);
  lines.push("    save_total_limit=2,");
  lines.push("    logging_steps=10,");
  if ((options.mixedPrecision ?? "auto") === "auto") lines.push("    fp16=torch.cuda.is_available(),  # half precision on a CUDA GPU; full precision elsewhere");
  lines.push("    report_to=[],");
  lines.push(")");
  lines.push("");
  lines.push("trainer = Trainer(");
  lines.push("    model=model,");
  lines.push("    args=training_args,");
  lines.push("    train_dataset=train_ds,");
  lines.push("    eval_dataset=eval_ds,");
  lines.push(causal ? "    data_collator=DataCollatorForLanguageModeling(tokenizer=tokenizer, mlm=False)," : "    data_collator=DataCollatorWithPadding(tokenizer=tokenizer),");
  if (classify) lines.push("    compute_metrics=compute_metrics,");
  lines.push(")");
  lines.push("");
  lines.push('if __name__ == "__main__":');
  lines.push("    trainer.train()");
  lines.push("    print(trainer.evaluate())");
  lines.push("    trainer.save_model(OUTPUT_DIR)");
  lines.push("    tokenizer.save_pretrained(OUTPUT_DIR)");
  lines.push('    print(f"Saved the fine-tuned adapter to {OUTPUT_DIR}")');

  return lines.join("\n");
}

export function generateHFRequirementsTxt(): string {
  return ["transformers>=4.44", "peft>=0.12", "datasets>=2.20", "accelerate>=0.33", "pandas>=2.0", "numpy", "torch>=2.2", ""].join("\n");
}

/** The script as a Jupyter notebook, which Colab opens: install the requirements, make sure the dataset is
 *  there, then the script. DLWAY cannot open Colab for the person; this is the file to upload to it. */
export function generateHFFineTuneNotebook(script: string, options: { modelId: string; task: string; datasetFileName: string }): string {
  const source = (text: string): string[] => text.split("\n").map((line, index, all) => (index < all.length - 1 ? `${line}\n` : line));
  const markdown = (text: string) => ({ cell_type: "markdown", metadata: {}, source: source(text) });
  const code = (text: string) => ({ cell_type: "code", metadata: {}, execution_count: null, outputs: [], source: source(text) });
  const notebook = {
    cells: [
      markdown(
        [
          `# Fine-tune ${options.modelId}`,
          "",
          `Written by DLWAY for the task *${options.task}*. DLWAY did not run it. Use a GPU runtime (in Colab: Runtime → Change runtime type).`,
          "",
          `1. Run the first cell to install the requirements.`,
          `2. Run the second to bring in \`${options.datasetFileName}\` — the dataset, from the zip DLWAY made.`,
          "3. Run the third to fine-tune. The adapter is saved to the output folder named in it.",
        ].join("\n"),
      ),
      code("%pip install -q transformers peft datasets accelerate pandas numpy torch"),
      code(
        [
          "import os",
          `if not os.path.exists(${py(options.datasetFileName)}):`,
          "    try:",
          "        from google.colab import files",
          `        print("Choose ${options.datasetFileName} from the zip DLWAY made.")`,
          "        files.upload()",
          "    except ImportError:",
          `        raise SystemExit("Put ${options.datasetFileName} next to this notebook.")`,
        ].join("\n"),
      ),
      code(script),
    ],
    metadata: { kernelspec: { display_name: "Python 3", language: "python", name: "python3" }, language_info: { name: "python" }, accelerator: "GPU" },
    nbformat: 4,
    nbformat_minor: 4,
  };
  return JSON.stringify(notebook, null, 1);
}
