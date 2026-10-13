// The Hugging Face script and notebook DLWAY writes: what is in them, for each task.

import { describe, it, expect } from "vitest";
import { writeFileSync } from "node:fs";
import {
  generateHFFineTuneNotebook,
  generateHFFineTuneScript,
  generateHFRequirementsTxt,
  isCausalLM,
  loraTargetModules,
  suggestMaxLength,
  type HFFineTuneOptions,
} from "../../../components/studio/builder/hfFineTuneCodeGenerator";
import { fetchHubDetail, searchHubModels } from "../../../lib/fineTune/hubSearch";
import { csvText } from "../../../lib/fineTune/csv";

const options: HFFineTuneOptions = {
  epochs: 3, batchSize: 8, learningRate: 0.0002, loraR: 8, loraAlpha: 16, loraDropout: 0.05,
  datasetFileName: "dataset.csv", textColumn: "review", labelColumn: "sentiment", classNames: ["negative", "positive"], outputDir: "out",
};
const classify = { modelId: "distilbert/distilbert-base-uncased", task: "text-classification" };
const generate = { modelId: "gpt2", task: "text-generation" };

// A real Python parse, when one is on the machine, writes here; the checks below do not depend on it.
const dump = process.env.FINE_TUNE_SCRIPT_DIR;
if (dump) {
  writeFileSync(`${dump}/classify.py`, generateHFFineTuneScript(classify, { ...options, modelType: "distilbert", maxLength: 128, splitColumn: "split" }));
  writeFileSync(`${dump}/classify-plain.py`, generateHFFineTuneScript(classify, options));
  writeFileSync(`${dump}/generate.py`, generateHFFineTuneScript(generate, { ...options, labelColumn: undefined, classNames: undefined, modelType: "gpt2" }));
  writeFileSync(`${dump}/generate-unknown.py`, generateHFFineTuneScript(generate, { ...options, labelColumn: undefined, modelType: "somethingnew", mixedPrecision: "off" }));
  writeFileSync(`${dump}/notebook.json`, generateHFFineTuneNotebook(generateHFFineTuneScript(classify, options), { modelId: classify.modelId, task: classify.task, datasetFileName: "dataset.csv" }));
}

describe("hfFineTuneCodeGenerator, a classifier", () => {
  const script = generateHFFineTuneScript(classify, { ...options, modelType: "distilbert", maxLength: 128 });

  it("adapts the attention layers of the model's own architecture", () => {
    expect(script).toContain('target_modules=["q_lin","v_lin"]');
    expect(loraTargetModules("distilbert")).toEqual(["q_lin", "v_lin"]);
    expect(loraTargetModules("Qwen2")).toEqual(["q_proj", "v_proj"]);
    expect(loraTargetModules("gpt-neox")).toEqual(["query_key_value"]);
    expect(loraTargetModules("somethingnew")).toBeNull();
    expect(loraTargetModules(null)).toBeNull();
  });

  it("says what to do when it does not know the architecture, instead of guessing", () => {
    const unknown = generateHFFineTuneScript(classify, options);
    expect(unknown).not.toContain("target_modules=[");
    expect(unknown).toContain("name the model's attention projection layers as target_modules");
  });

  it("pads each batch to its longest text, and cuts at the length it was given", () => {
    expect(script).toContain("MAX_LENGTH = 128");
    expect(script).toContain("tokenizer(batch[TEXT_COLUMN], truncation=True, max_length=MAX_LENGTH)");
    expect(script).toContain("DataCollatorWithPadding(tokenizer=tokenizer)");
    expect(script).not.toContain('padding="max_length"');
  });

  it("reports accuracy and macro-F1 each epoch and keeps the best epoch", () => {
    expect(script).toContain("def compute_metrics(eval_pred):");
    expect(script).toContain('"macro_f1"');
    expect(script).toContain("load_best_model_at_end=True");
    expect(script).toContain('metric_for_best_model="macro_f1"');
    expect(script).toContain("compute_metrics=compute_metrics");
  });

  it("holds out from every class, or uses the data's own split column", () => {
    expect(script).toContain('SPLIT_COLUMN = None');
    expect(script).toContain('for _, group in df.groupby("label"):');
    const given = generateHFFineTuneScript(classify, { ...options, splitColumn: "split" });
    expect(given).toContain('SPLIT_COLUMN = "split"');
  });

  it("passes the class names through, so the labels mean the same on every run", () => {
    expect(script).toContain('CLASS_NAMES = ["negative","positive"]');
    expect(script).toContain("label_names = CLASS_NAMES or sorted(");
  });

  it("uses half precision only on a CUDA GPU, and never when switched off", () => {
    expect(script).toContain("fp16=torch.cuda.is_available()");
    expect(generateHFFineTuneScript(classify, { ...options, mixedPrecision: "off" })).not.toContain("fp16");
  });
});

describe("hfFineTuneCodeGenerator, language modelling", () => {
  const script = generateHFFineTuneScript(generate, { ...options, labelColumn: undefined, classNames: undefined, modelType: "gpt2" });

  it("is a causal-LM script with no labels, validated on loss", () => {
    expect(isCausalLM("text-generation")).toBe(true);
    expect(isCausalLM("text-classification")).toBe(false);
    expect(script).toContain("AutoModelForCausalLM");
    expect(script).toContain("DataCollatorForLanguageModeling(tokenizer=tokenizer, mlm=False)");
    expect(script).toContain('metric_for_best_model="eval_loss"');
    expect(script).toContain("greater_is_better=False");
    expect(script).not.toContain("LABEL_COLUMN");
    expect(script).not.toContain("compute_metrics");
    expect(script).toContain('target_modules=["c_attn"]');
    expect(script).toContain("MAX_LENGTH = 512");
  });
});

describe("suggestMaxLength", () => {
  it("fits about 95% of the texts, in steps of 16, within 32 to 512", () => {
    const short = Array.from({ length: 100 }, () => "a few short words here");
    expect(suggestMaxLength(short)).toBe(32);
    const mixed = [...Array.from({ length: 95 }, () => Array(60).fill("word").join(" ")), ...Array.from({ length: 5 }, () => Array(2000).fill("word").join(" "))];
    expect(suggestMaxLength(mixed)).toBe(96);
    expect(suggestMaxLength([Array(5000).fill("word").join(" ")])).toBe(512);
    expect(suggestMaxLength([])).toBe(128);
    expect(suggestMaxLength([null, "", undefined])).toBe(128);
  });
});

describe("the notebook", () => {
  const script = generateHFFineTuneScript(classify, options);
  const notebook = JSON.parse(generateHFFineTuneNotebook(script, { modelId: classify.modelId, task: classify.task, datasetFileName: "dataset.csv" }));

  it("is a Jupyter notebook: an explanation, the installs, the dataset, then the script", () => {
    expect(notebook.nbformat).toBe(4);
    expect(notebook.cells.map((cell: { cell_type: string }) => cell.cell_type)).toEqual(["markdown", "code", "code", "code"]);
    expect(notebook.cells[1].source.join("")).toContain("%pip install");
    expect(notebook.cells[2].source.join("")).toContain("files.upload()");
    expect(notebook.cells[3].source.join("")).toBe(script);
    expect(notebook.cells[0].source.join("")).toContain("DLWAY did not run it");
  });

  it("lists what the script imports among its requirements", () => {
    const requirements = generateHFRequirementsTxt();
    for (const name of ["transformers", "peft", "datasets", "accelerate", "pandas", "numpy", "torch"]) expect(requirements).toContain(name);
  });
});

describe("csvText", () => {
  it("quotes what needs it", () => {
    expect(csvText(["a", "b"], [["x,y", 'say "hi"'], [1, null]])).toBe('a,b\n"x,y","say ""hi"""\n1,');
  });
});

describe("hubSearch, the Hub, asked directly", () => {
  const reply = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });

  it("reads a model's size, licence and architecture", async () => {
    const detail = await fetchHubDetail("distilbert/distilbert-base-uncased", reply({ id: "distilbert/distilbert-base-uncased", pipeline_tag: "fill-mask", tags: ["transformers", "license:apache-2.0"], safetensors: { total: 66985530 }, config: { model_type: "distilbert", architectures: ["DistilBertForMaskedLM"] }, gated: false, library_name: "transformers" }) as typeof fetch);
    expect(detail).toEqual({ modelId: "distilbert/distilbert-base-uncased", pipelineTag: "fill-mask", tags: ["transformers", "license:apache-2.0"], files: [], parameters: 66985530, license: "apache-2.0", gated: false, modelType: "distilbert", architectures: ["DistilBertForMaskedLM"], library: "transformers" });
    const bare = await fetchHubDetail("x/y", reply({ id: "x/y" }) as typeof fetch);
    expect(bare).toMatchObject({ parameters: null, license: null, modelType: null, files: [], tags: [] });
    const withFiles = await fetchHubDetail("x/z", reply({ id: "x/z", siblings: [{ rfilename: "onnx/model.onnx", size: 123 }, { rfilename: "config.json" }, { size: 5 }] }) as typeof fetch);
    expect(withFiles.files).toEqual([{ name: "onnx/model.onnx", size: 123 }, { name: "config.json", size: null }]);
    await expect(fetchHubDetail("x/missing", reply({}, 404) as typeof fetch)).rejects.toThrow("no model by that name");
  });

  it("asks the Hub itself when there is no session, and through DLWAY's route when there is one", async () => {
    const urls: string[] = [];
    const hub = (async (url: string) => {
      urls.push(String(url));
      return new Response(JSON.stringify([{ id: "a/b", pipeline_tag: "text-classification", downloads: 5, likes: 1, tags: [], gated: false }]));
    }) as unknown as typeof fetch;
    const signedOut = await searchHubModels("bert", { token: null, fetcher: hub });
    expect(signedOut).toMatchObject([{ modelId: "a/b", pipelineTag: "text-classification", downloads: 5 }]);
    expect(urls[0]).toContain("https://huggingface.co/api/models?search=bert");
    expect(urls[0]).toContain("sort=downloads");

    // Signed in: DLWAY's route; and when it is down, the Hub.
    const routed: string[] = [];
    const flaky = (async (url: string) => {
      routed.push(String(url));
      if (String(url).startsWith("/api/")) return new Response("{}", { status: 500 });
      return new Response(JSON.stringify([{ id: "c/d" }]));
    }) as unknown as typeof fetch;
    expect((await searchHubModels("bert", { token: "t", fetcher: flaky }))[0].modelId).toBe("c/d");
    expect(routed[0]).toBe("/api/studio/huggingface/models/search?q=bert");
    expect(routed).toHaveLength(2);

    // Over the rate limit it says so, instead of quietly going round it.
    const limited = (async () => new Response("{}", { status: 429 })) as unknown as typeof fetch;
    await expect(searchHubModels("bert", { token: "t", fetcher: limited })).rejects.toThrow("Too many searches");
  });
});
