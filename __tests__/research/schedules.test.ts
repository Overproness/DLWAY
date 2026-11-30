// The learning-rate schedules a paper uses (M9, §4.5): multistep and cosine, beside step. Held to: the configuration accepts and refuses what it should, both generated targets carry them, and the
// closed form the browser template uses is the schedule PyTorch's own scheduler gives (checked against PyTorch when Python with torch is available).

import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { fixtureSpec } from "./fixtures";
import { compileProject } from "@/lib/research/generation/compile";
import { applyParameter, milestonesOf, resolveConfig, validateConfig } from "@/lib/research/config/resolve";
import { parameterDefinitions } from "@/lib/research/config/definitions";

const python = process.env.DLWAY_PYTHON ?? process.env.RESEARCH_PYTHON;
const hasTorch = (() => {
  if (!python) return false;
  try {
    execFileSync(python, ["-c", "import torch"], { stdio: "ignore", timeout: 120000 });
    return true;
  } catch {
    return false;
  }
})();

const withSchedule = (target: "pytorch" | "tfjs", values: Record<string, string | number>) => {
  const spec = fixtureSpec("mlp", target);
  let experiment = spec.experiments[0];
  for (const [path, value] of Object.entries(values)) experiment = applyParameter(experiment, path, value);
  spec.experiments[0] = experiment;
  return { spec, experiment };
};

describe("milestones", () => {
  it("reads whole numbers, increasing, separated by commas", () => {
    expect(milestonesOf("82, 123")).toEqual([82, 123]);
    expect(milestonesOf("30")).toEqual([30]);
    expect(milestonesOf("")).toEqual([]);
    expect(milestonesOf("123, 82")).toBeNull();
    expect(milestonesOf("82, 82")).toBeNull();
    expect(milestonesOf("80;120")).toBeNull();
    expect(milestonesOf("0, 10")).toBeNull();
    expect(milestonesOf("1.5")).toBeNull();
  });
});

describe("the schedule settings", () => {
  it("offers step, multistep and cosine, each with only the settings it uses", () => {
    const ids = (scheduler: string, target: "pytorch" | "tfjs" = "pytorch") => {
      const { experiment } = withSchedule(target, { scheduler });
      return Object.keys(resolveConfig(experiment, target).config).filter((id) => id.startsWith("schedule") && id !== "scheduler").sort();
    };
    expect(ids("none")).toEqual([]);
    expect(ids("step")).toEqual(["scheduleGamma", "scheduleStep"]);
    expect(ids("multistep")).toEqual(["scheduleGamma", "scheduleMilestones"]);
    expect(ids("cosine")).toEqual(["scheduleMinimum"]);
    expect(parameterDefinitions(withSchedule("pytorch", {}).experiment, "pytorch").find((d) => d.id === "scheduler")!.options).toEqual(["none", "step", "multistep", "cosine"]);
  });

  it("refuses milestones that are not epochs before the last, and a cosine floor above the rate", () => {
    const config = (values: Record<string, string | number>) => {
      const { experiment } = withSchedule("pytorch", { scheduler: "multistep", epochs: 100, ...values });
      return validateConfig(experiment, "pytorch", resolveConfig(experiment, "pytorch").config);
    };
    expect(config({ scheduleMilestones: "50, 75" })).not.toHaveProperty("scheduleMilestones");
    expect(config({ scheduleMilestones: "" })).toHaveProperty("scheduleMilestones");
    expect(config({ scheduleMilestones: "75, 50" })).toHaveProperty("scheduleMilestones");
    expect(config({ scheduleMilestones: "50, 100" }).scheduleMilestones).toContain("before the last epoch");
    const cosine = withSchedule("pytorch", { scheduler: "cosine", scheduleMinimum: 0.5, learningRate: 0.01 }).experiment;
    expect(validateConfig(cosine, "pytorch", resolveConfig(cosine, "pytorch").config)).toHaveProperty("scheduleMinimum");
  });
});

describe("what is generated", () => {
  it("carries a multistep and a cosine schedule in the PyTorch project, from the configuration", async () => {
    const multistep = withSchedule("pytorch", { scheduler: "multistep", scheduleMilestones: "5, 8", epochs: 10 });
    const generated = await compileProject(multistep.spec, "experiment", "pytorch");
    const text = Object.values(generated.files).join("\n");
    expect(text).toContain("MultiStepLR");
    expect(JSON.parse(generated.files["configs/effective.json"]).values).toMatchObject({ scheduler: "multistep", scheduleMilestones: "5, 8" });
    const cosine = await compileProject(withSchedule("pytorch", { scheduler: "cosine", epochs: 10 }).spec, "experiment", "pytorch");
    expect(Object.values(cosine.files).join("\n")).toContain("CosineAnnealingLR");
  });

  it("carries them in the browser project too", async () => {
    const generated = await compileProject(withSchedule("tfjs", { scheduler: "multistep", scheduleMilestones: "5, 8", epochs: 10 }).spec, "experiment", "tfjs");
    const text = Object.values(generated.files).join("\n");
    expect(text).toContain('c.scheduler==="multistep"');
    expect(text).toContain('c.scheduler==="cosine"');
  });
});

describe.skipIf(!hasTorch)("the browser's closed form is PyTorch's schedule", () => {
  it("gives the same learning rate after each epoch for multistep, cosine and step", () => {
    const base = 0.1;
    const epochs = 12;
    // the expressions the browser template uses (lib/research/generation/templates/browser.ts), written the same way
    const browser = {
      multistep: (milestones: number[], gamma: number) => (e: number) => base * gamma ** milestones.filter((m) => m > 0 && m <= e).length,
      cosine: (floor: number) => (e: number) => floor + (base - floor) * (1 + Math.cos((Math.PI * e) / epochs)) / 2,
      step: (every: number, gamma: number) => (e: number) => base * gamma ** Math.floor(e / every),
    };
    const script = `
import json, torch
def run(make):
    model = torch.nn.Linear(2, 2)
    optimizer = torch.optim.SGD(model.parameters(), lr=${base})
    scheduler = make(optimizer)
    out = []
    for epoch in range(${epochs}):
        optimizer.step(); scheduler.step(); out.append(optimizer.param_groups[0]["lr"])
    return out
print(json.dumps({
  "multistep": run(lambda o: torch.optim.lr_scheduler.MultiStepLR(o, milestones=[4, 9], gamma=0.1)),
  "cosine": run(lambda o: torch.optim.lr_scheduler.CosineAnnealingLR(o, T_max=${epochs}, eta_min=0.001)),
  "step": run(lambda o: torch.optim.lr_scheduler.StepLR(o, step_size=5, gamma=0.5)),
}))`;
    const torch = JSON.parse(execFileSync(python!, ["-c", script], { encoding: "utf8", timeout: 120000 })) as Record<string, number[]>;
    const closed = { multistep: browser.multistep([4, 9], 0.1), cosine: browser.cosine(0.001), step: browser.step(5, 0.5) };
    for (const kind of ["multistep", "cosine", "step"] as const) {
      for (let epoch = 1; epoch <= epochs; epoch++) expect(closed[kind](epoch), `${kind} after epoch ${epoch}`).toBeCloseTo(torch[kind][epoch - 1], 9);
    }
  }, 120000);
});
