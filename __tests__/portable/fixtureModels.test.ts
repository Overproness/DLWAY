import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalJson, sha256 } from "@/lib/portable/hash";
import { lowerToPyTorch } from "@/lib/portable/lower/pytorch";
import { irSchema } from "@/lib/portable/schema";

const FIXTURES = resolve(process.cwd(), "__tests__/fixtures/portable/v1");

describe.each(["iris-mlp", "digits-cnn"])("the %s fixture's model.py", (slug) => {
  const read = (rel: string) => readFileSync(join(FIXTURES, slug, rel), "utf8");
  const project = JSON.parse(read("dlway.json"));
  const design = project.designs[0];
  const ir = irSchema.parse(JSON.parse(read(`${design.path}/ir.json`)));
  const graph = JSON.parse(read(`${design.path}/graph.json`));

  it("is, byte for byte, what the generator writes from the fixture's ir.json", async () => {
    expect(`sha256:${await sha256(canonicalJson(ir))}`).toBe(design.irHash);
    expect(read(`${design.path}/pytorch/model.py`)).toBe(lowerToPyTorch(ir, { name: graph.training.modelName, irHash: design.irHash }));
  });
});
