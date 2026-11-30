// "Why?" in the Python apps (M22 §3.6): the shared app code explains a row, a text and a picture by asking the model again, and the generated apps still compile.
// Needs a Python with numpy and Pillow (DLWAY_PYTHON, or RESEARCH_PYTHON).

import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { gradioApp } from "../../lib/deploy/targets/python/gradio";
import { streamlitApp } from "../../lib/deploy/targets/python/streamlit";
import type { ModelSignature } from "../../lib/deploy/signature/types";

const python = process.env.DLWAY_PYTHON ?? process.env.RESEARCH_PYTHON;
const ready = (() => {
  if (!python) return false;
  try {
    execFileSync(python, ["-c", "import numpy, PIL"], { stdio: "ignore", timeout: 60000 });
    return true;
  } catch {
    return false;
  }
})();

const dirs: string[] = [];
afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "dlway-why-"));
  dirs.push(dir);
  return dir;
};

const PROBE = `import json, sys
sys.path.insert(0, ".")
from dlway_app import App
from PIL import Image

class Model:
    def __init__(self, read):
        self.read = read
    def predict(self, value):
        p = self.read(value)
        return {"y": {"kind": "binary", "name": "y", "label": "yes" if p >= 0.5 else "no", "confidence": max(p, 1 - p), "probability": p, "scores": {"no": 1 - p, "yes": p}}}

def app(input, explain=True):
    return App(__import__("pathlib").Path("."), {"signature": {"input": input, "outputs": [{"name": "y", "kind": "binary", "labels": ["no", "yes"], "threshold": 0.5}]}}, {"explain": explain})

fields = [{"name": "a", "label": "A", "type": "number", "default": 0}, {"name": "b", "label": "B", "type": "number", "default": 0}]
tab = app({"kind": "tabular", "fields": fields})
# p = 0.5 + 0.1*a + 0.2*b: each field's share is exactly its own term
why_t = tab.explain(Model(lambda r: 0.5 + 0.1 * float(r["a"]) + 0.2 * float(r["b"])), {"a": 1, "b": 1})
why_w = app({"kind": "text"}).explain(Model(lambda t: 0.9 if "good" in t else 0.6), "a good day")
picture = Image.new("RGB", (60, 60), (0, 0, 0))
picture.paste((255, 255, 255), (0, 0, 10, 10))
why_p = app({"kind": "image"}).explain(Model(lambda im: 0.9 if im.getpixel((2, 2))[0] > 200 else 0.6), picture)
print(json.dumps({"tab": why_t["items"], "about": why_t["about"], "words": why_w["items"], "cells": why_p["effects"], "offers": [tab.offers_why, app({"kind": "tensor", "shape": [2]}).offers_why, app({"kind": "text"}, False).offers_why]}))
`;

describe.skipIf(!ready)("the Python apps' Why?", () => {
  it("gives each field its share, each word and each square its fall", () => {
    const dir = temp();
    for (const name of ["dlway_app.py", "dlway_runtime.py", "dlway_prep.py", "dlway_classical.py"]) copyFileSync(join(process.cwd(), "lib", "deploy", "python", name), join(dir, name));
    writeFileSync(join(dir, "probe.py"), PROBE);
    const said = JSON.parse(execFileSync(python!, ["probe.py"], { cwd: dir, encoding: "utf8", timeout: 120000 })) as { tab: { name: string; effect: number }[]; about: string; words: { name: string; effect: number }[]; cells: number[]; offers: boolean[] };
    expect(said.about).toBe("yes");
    expect(said.tab.map((i) => i.name)).toEqual(["A", "B"]);
    expect(said.tab[0].effect).toBeCloseTo(0.1, 9);
    expect(said.tab[1].effect).toBeCloseTo(0.2, 9);
    expect(said.words.map((w) => Number(w.effect.toFixed(2)))).toEqual([0, 0.3, 0]);
    expect(said.cells[0]).toBeCloseTo(0.3, 9);
    expect(said.cells.slice(1).every((c) => Math.abs(c) < 1e-9)).toBe(true);
    expect(said.offers).toEqual([true, false, false]);
  });

  it.each(["tabular", "text", "image", "tensor"] as const)("the generated apps for a %s model compile", (kind) => {
    const signature = { input: kind === "tabular" ? { kind, fields: [] } : kind === "tensor" ? { kind, shape: [2] } : { kind }, outputs: [] } as unknown as ModelSignature;
    const dir = temp();
    writeFileSync(join(dir, "app.py"), gradioApp(signature));
    writeFileSync(join(dir, "streamlit_app.py"), streamlitApp(signature));
    expect(() => execFileSync(python!, ["-m", "py_compile", "app.py", "streamlit_app.py"], { cwd: dir, timeout: 60000 })).not.toThrow();
  });
});
