import { describe, it, expect } from "vitest";
import {
  generatePandasLoader,
  generatePyTorchLoader,
  generateTfDataLoader,
  generateHuggingFaceLoader,
  type LoaderCodegenConfig,
} from "../../../lib/dataHub/structure/loaderCodegen";

const withSplit: LoaderCodegenConfig = {
  datasetName: "street scenes",
  manifestFileName: "manifest.csv",
  pathColumn: "path",
  labelColumn: "category_name",
  splitColumn: "split",
  splits: ["train", "val"],
};

const noSplit: LoaderCodegenConfig = {
  datasetName: "street scenes",
  manifestFileName: "manifest.csv",
  pathColumn: "path",
  labelColumn: null,
  splitColumn: null,
  splits: [],
};

describe("lib/dataHub/structure/loaderCodegen.ts", () => {
  describe("generatePandasLoader", () => {
    it("emits one filtered DataFrame per split when a split column is configured", () => {
      const code = generatePandasLoader(withSplit);
      expect(code).toContain('pd.read_csv("manifest.csv")');
      expect(code).toContain('train_df = manifest[manifest["split"] == "train"].reset_index(drop=True)');
      expect(code).toContain('val_df = manifest[manifest["split"] == "val"].reset_index(drop=True)');
    });

    it("emits just the raw manifest read with no split filtering when unconfigured", () => {
      const code = generatePandasLoader(noSplit);
      expect(code).not.toContain("_df = manifest[");
      expect(code).toContain('pd.read_csv("manifest.csv")');
    });
  });

  describe("generatePyTorchLoader", () => {
    it("derives a valid Python class name from a free-form dataset name", () => {
      const code = generatePyTorchLoader(withSplit);
      expect(code).toContain("class StreetScenesDataset(Dataset):");
    });

    it("builds one Dataset+DataLoader pair per split, only the first shuffled", () => {
      const code = generatePyTorchLoader(withSplit);
      expect(code).toContain('train_dataset = StreetScenesDataset("manifest.csv", "./data", split="train")');
      expect(code).toContain("train_loader = DataLoader(train_dataset, batch_size=32, shuffle=True)");
      expect(code).toContain('val_dataset = StreetScenesDataset("manifest.csv", "./data", split="val")');
      expect(code).toContain("val_loader = DataLoader(val_dataset, batch_size=32, shuffle=False)");
    });

    it("returns (image, label) from __getitem__ only when a label column is configured", () => {
      expect(generatePyTorchLoader(withSplit)).toContain("return image, label");
      expect(generatePyTorchLoader(noSplit)).not.toContain("return image, label");
      expect(generatePyTorchLoader(noSplit)).toContain("return image");
    });

    it("builds a single whole-dataset loader when no split is configured", () => {
      const code = generatePyTorchLoader(noSplit);
      expect(code).toContain('dataset = StreetScenesDataset("manifest.csv", "./data")');
      expect(code).toContain("loader = DataLoader(dataset, batch_size=32, shuffle=True)");
    });

    it("falls back to a generic class name for a dataset name that's all punctuation", () => {
      const code = generatePyTorchLoader({ ...noSplit, datasetName: "!!!" });
      expect(code).toContain("class CustomDatasetDataset(Dataset):");
    });

    it("prefixes a class name that would otherwise start with a digit", () => {
      const code = generatePyTorchLoader({ ...noSplit, datasetName: "3d scans" });
      expect(code).toContain("class Dataset3dScansDataset(Dataset):");
    });
  });

  describe("generateTfDataLoader", () => {
    it("builds a tf.data pipeline per split with correct shuffle flags", () => {
      const code = generateTfDataLoader(withSplit);
      expect(code).toContain('train_ds = make_dataset(split="train", shuffle=True)');
      expect(code).toContain('val_ds = make_dataset(split="val", shuffle=False)');
      expect(code).toContain("tf.data.Dataset.from_tensor_slices((paths, labels))");
    });

    it("omits labels entirely when no label column is configured", () => {
      const code = generateTfDataLoader(noSplit);
      expect(code).not.toContain("labels");
      expect(code).toContain("tf.data.Dataset.from_tensor_slices(paths)");
      expect(code).toContain("dataset = make_dataset()");
    });
  });

  describe("generateHuggingFaceLoader", () => {
    it("builds a DatasetDict keyed by split when configured", () => {
      const code = generateHuggingFaceLoader(withSplit);
      expect(code).toContain("dataset = DatasetDict({");
      expect(code).toContain('"train": to_hf_dataset(manifest[manifest["split"] == "train"]),');
      expect(code).toContain('"val": to_hf_dataset(manifest[manifest["split"] == "val"]),');
    });

    it("builds a single Dataset (not a DatasetDict) when no split is configured", () => {
      const code = generateHuggingFaceLoader(noSplit);
      expect(code).toContain("dataset = to_hf_dataset(manifest)");
      expect(code).not.toContain("dataset = DatasetDict({");
    });

    it("keeps only the image column when no label column is configured", () => {
      const code = generateHuggingFaceLoader(noSplit);
      expect(code).toContain('df[["image"]]');
    });

    it("keeps image and label columns when a label column is configured", () => {
      const code = generateHuggingFaceLoader(withSplit);
      expect(code).toContain('df[["image", "category_name"]]');
    });
  });
});
