import { describe, it, expect } from "vitest";
import { buildTrainedStandaloneHtml, escapeHtml, safeFileName } from "@/lib/ml/standaloneExport";
import type { ModelArtifactFile } from "@/lib/ml/modelArtifact";

function artifact(overrides: Partial<ModelArtifactFile> = {}): ModelArtifactFile {
  return {
    formatVersion: 1,
    kind: "model",
    modelName: "iris",
    savedAt: "2026-01-01T00:00:00.000Z",
    framework: "tfjs",
    modality: { input: "tabular", output: "classification" },
    inputShape: [4],
    classNames: ["setosa", "versicolor", "virginica"],
    featureNames: ["sepal_length", "sepal_width", "petal_length", "petal_width"],
    topology: { modelTopology: {} },
    weightSpecs: [],
    weightDataBase64: "AAAA",
    ...overrides,
  } as ModelArtifactFile;
}

/** The artifact the page embeds, read back the way the browser would: the script's JSON literal. */
function embedded(html: string): unknown {
  const line = html.split("\n").find((l) => l.startsWith("const ARTIFACT = "))!;
  return JSON.parse(line.slice("const ARTIFACT = ".length, -1));
}

describe("buildTrainedStandaloneHtml", () => {
  it("embeds the artifact so the page can load the model", () => {
    const a = artifact();
    const html = buildTrainedStandaloneHtml(a);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("tf.loadLayersModel");
    expect(embedded(html)).toEqual(a);
  });

  it("escapes a model name that contains markup", () => {
    const html = buildTrainedStandaloneHtml(artifact({ modelName: '<img src=x onerror="alert(1)">' }));
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });

  it("keeps a class name containing </script> from ending the script, and still round-trips it", () => {
    const evil = "</script><script>alert(1)</script>";
    const a = artifact({ classNames: ["ok", evil] });
    const html = buildTrainedStandaloneHtml(a);
    // Only the page's own closing tags may appear.
    expect(html.split("</script>").length - 1).toBe(2);
    expect(html).not.toContain(evil);
    expect((embedded(html) as ModelArtifactFile).classNames).toEqual(["ok", evil]);
  });

  it("round-trips text containing line and paragraph separators", () => {
    const tricky = "a" + String.fromCharCode(0x2028) + "b" + String.fromCharCode(0x2029) + "c";
    const html = buildTrainedStandaloneHtml(artifact({ classNames: [tricky, "x"] }));
    expect(html).not.toContain(String.fromCharCode(0x2028));
    expect(html).not.toContain(String.fromCharCode(0x2029));
    expect((embedded(html) as ModelArtifactFile).classNames).toEqual([tricky, "x"]);
  });
});

describe("helpers", () => {
  it("escapeHtml handles the five special characters", () => {
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
  });

  it("safeFileName keeps a usable name", () => {
    expect(safeFileName("My model (v2)!")).toBe("My-model-v2");
    expect(safeFileName("")).toBe("dlway-model");
  });
});

describe("a model with several outputs", () => {
  const heads = [
    { name: "species", targetColumn: "species", taskType: "classification" as const, classNames: ["a", "b", "c"] },
    { name: "width", targetColumn: "sepal_width", taskType: "regression" as const },
    { name: "big", targetColumn: "big", taskType: "binary" as const, classNames: ["no", "yes"] },
  ];
  const multi = () => artifact({ modality: { input: "tabular", output: "unknown" }, classNames: undefined, heads });

  /** The page's own formatHead, pulled out of the script with the helpers it calls, and run here. */
  function formatHeadOf(html: string): (head: unknown, data: number[]) => string {
    const lines = html.split("\n");
    const functionSource = (name: string) => {
      const start = lines.findIndex((l) => l.startsWith(`function ${name}(`));
      const end = lines.findIndex((l, i) => i > start && l === "}");
      return lines.slice(start, end + 1).join("\n");
    };
    const source = ["decodeScores", "rankedLines", "formatHead"].map(functionSource).join("\n");
    return new Function(`${source}\nreturn formatHead;`)() as (head: unknown, data: number[]) => string;
  }

  it("names every output in the header and embeds the heads for the page to read", () => {
    const html = buildTrainedStandaloneHtml(multi());
    expect(html).toContain("Output: 3 outputs (species, width, big)");
    expect((embedded(html) as ModelArtifactFile).heads).toEqual(heads);
    expect(() => new Function(html.split("<script>")[1].split("</script>")[0].replace(/^const ARTIFACT[^\n]*\n/, ""))).not.toThrow();
  });

  it("formats a class output as ranked percentages, a number output as a value, and a single-probability output as two classes", () => {
    const format = formatHeadOf(buildTrainedStandaloneHtml(multi()));
    expect(format(heads[0], [0.1, 0.7, 0.2])).toBe("b: 70.0%\nc: 20.0%\na: 10.0%");
    expect(format(heads[1], [3.25])).toBe("Predicted value: 3.25");
    expect(format(heads[2], [0.25])).toBe("no: 75.0%\nyes: 25.0%");
  });

  it("leaves a single-output model's page and header as they were", () => {
    const html = buildTrainedStandaloneHtml(artifact());
    expect(html).toContain("Output: classification");
    expect(html).not.toContain("outputs (");
  });
});
