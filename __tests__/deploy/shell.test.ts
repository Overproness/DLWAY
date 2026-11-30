// The page itself, drawn from an app description and run in a DOM: the starting page, every block, the controls a field can get, an
// example that fills the form, a redraw that keeps what was typed, and a description that says what it likes in places a visitor reads.

import { JSDOM } from "jsdom";
import * as tf from "@tensorflow/tfjs";
import { describe, expect, it } from "vitest";
import { buildBundle } from "@/lib/deploy/bundle/build";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import type { SignatureCorrections } from "@/lib/deploy/signature/types";
import { singleFileHtml } from "@/lib/deploy/targets/singleFile";
import { runtimeFromDisk, trainedArtifact, type Kind } from "./helpers";

interface Opened {
  dom: JSDOM;
  document: Document;
  app: { update(spec: unknown): void; spec: { page: { title: string } } };
}

/** The ranges and starting values a model's dataset profile would have given, so that the page has examples and a form that can be run as it opens. */
const PROFILE: SignatureCorrections = { fields: { x: { min: 0, max: 1, default: 0.5 }, y: { min: 0, max: 1, default: 0.5 } } };

async function page(kind: Kind, app?: unknown, corrections: SignatureCorrections = PROFILE): Promise<Opened> {
  const artifact = await trainedArtifact(kind);
  const { signature } = resolveSignature({ artifact, corrections });
  const bundle = await buildBundle({ artifact, signature, app, runtime: await runtimeFromDisk() }, tf);
  const dom = new JSDOM(singleFileHtml(bundle.name, bundle.files), {
    runScripts: "dangerously",
    beforeParse(window) {
      // jsdom is a second JavaScript realm and TF.js tests for its own arrays with `instanceof`: the page is given Node's (a browser has one realm).
      Object.assign(window, { tf, JSON, Array, ArrayBuffer, Uint8Array, Float32Array, Int32Array, TextEncoder, TextDecoder });
    },
  });
  for (let i = 0; i < 500 && !(dom.window as unknown as { dlwayApp?: unknown }).dlwayApp; i++) await new Promise((r) => setTimeout(r, 10));
  const win = dom.window as unknown as { dlwayApp: Opened["app"] };
  return { dom, document: dom.window.document, app: win.dlwayApp };
}

const settle = async (done: () => boolean) => {
  for (let i = 0; i < 500 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
};
const run = async (o: Opened) => {
  o.document.querySelector<HTMLButtonElement>("[data-action=run]")!.click();
  await settle(() => !!o.document.querySelector(".result, .error"));
};
const text = (o: Opened, selector: string) => o.document.querySelector(selector)?.textContent ?? null;

describe("the starting page", () => {
  it("draws the title, the tagline, the notice about where it runs, the form and an empty answer", async () => {
    const o = await page("binary");
    expect(o.document.title).toBe("binary-model");
    expect(o.document.documentElement.lang).toBe("en");
    expect(text(o, "h1")).toBe("binary-model");
    expect(text(o, ".tagline")).toMatch(/^Enter the values below to see no or yes\./);
    expect(text(o, ".privacy")).toBe("Runs on your device. Nothing you enter is sent anywhere.");
    expect(Array.from(o.document.querySelectorAll("[data-field]"), (n) => n.getAttribute("data-field"))).toEqual(["x", "y"]);
    expect(text(o, ".empty")).toBe("Run the model to see its answer here.");
    expect(o.document.querySelector(".dlway-app")!.getAttribute("data-theme")).toBe("auto");
    // Labels point at their controls.
    for (const label of Array.from(o.document.querySelectorAll("label.field"))) expect(o.document.getElementById(label.getAttribute("for")!)).not.toBeNull();
  });

  it("offers the examples it can make, and a click fills the form and answers", async () => {
    const o = await page("binary");
    const chips = Array.from(o.document.querySelectorAll<HTMLButtonElement>("[data-example]"));
    expect(chips.map((c) => c.textContent)).toEqual(["Typical values", "Low end", "High end"]);
    chips[2].click();
    await settle(() => !!o.document.querySelector(".result"));
    const x = o.document.querySelector<HTMLInputElement>("[data-field=x]")!;
    expect(Number(x.value)).toBeGreaterThan(0);
    expect(o.document.querySelector(".result .big")).not.toBeNull();
    expect(text(o, ".result .meta")).toMatch(/\d+\.\d% sure/);
  });

  it("says what is missing instead of answering", async () => {
    // No profile, so no starting values: a blank field cannot be guessed.
    const o = await page("binary", undefined, {});
    await run(o);
    expect(text(o, ".error")).toBe("Enter a value for X.");
    expect(o.document.querySelector(".result .big")).toBeNull();
    // No ranges either, so there are no examples to offer.
    expect(o.document.querySelector("[data-example]")).toBeNull();
  });
});

describe("what the description changes", () => {
  it("takes the page's words, colour, corners and theme from it", async () => {
    const o = await page("binary", { page: { title: "Customer churn", tagline: "Will they stay?", language: "es" }, look: { theme: "dark", accent: "#e11d48", radius: "round" } });
    expect(o.document.title).toBe("Customer churn");
    expect(o.document.documentElement.lang).toBe("es");
    expect(text(o, "h1")).toBe("Customer churn");
    expect(text(o, ".tagline")).toBe("Will they stay?");
    expect(o.document.querySelector(".dlway-app")!.getAttribute("data-theme")).toBe("dark");
    const css = o.document.getElementById("dlway-app-styles")!.textContent!;
    expect(css).toContain("--accent:#e11d48");
    expect(css).toContain("--radius:16px");
    // The accent is dark enough that its text is white.
    expect(css).toContain("--accent-fg:#ffffff");
  });

  it("puts the person's own CSS last, so it wins", async () => {
    const o = await page("binary", { look: { customCss: ".dlway-app h1{color:rebeccapurple}" } });
    const css = o.document.getElementById("dlway-app-styles")!.textContent!;
    expect(css.trimEnd().endsWith(".dlway-app h1{color:rebeccapurple}")).toBe(true);
  });

  it("shows the blocks that are on, in the order given, and leaves out the ones that are off", async () => {
    const o = await page("binary", {
      blocks: [
        { id: "results", enabled: true },
        { id: "inputs", enabled: true },
        { id: "examples", enabled: false },
        { id: "details", enabled: true },
      ],
    });
    const sections = Array.from(o.document.querySelectorAll("section"), (s) => s.getAttribute("aria-label"));
    expect(sections.slice(0, 2)).toEqual(["Results", "Inputs"]);
    expect(sections).toContain("About this model");
    expect(o.document.querySelector("[data-example]")).toBeNull();
    const details = text(o, "section[aria-label='About this model']")!;
    expect(details).toMatch(/Takes2 values: x, y/);
    expect(details).toMatch(/Gives.*no or yes/);
    expect(details).toMatch(/Hardware.*Running on cpu/);
  });

  it("draws a description written in markdown, and never as markup", async () => {
    const o = await page("binary", {
      blocks: [{ id: "description", enabled: true }],
      page: { description: "A model for **churn**.\n\n- one\n- two\n\n<img src=x onerror=alert(1)>" },
      disclaimer: "Not advice.",
    });
    const prose = o.document.querySelector(".prose")!;
    expect(prose.querySelector("strong")!.textContent).toBe("churn");
    expect(prose.querySelectorAll("li")).toHaveLength(2);
    expect(prose.querySelector("img")).toBeNull();
    expect(prose.textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("is reworded string by string", async () => {
    const o = await page("binary", { strings: { run: "Calcular", examples: "Probar un ejemplo", noAnswer: "Aún sin respuesta." } });
    expect(text(o, "[data-action=run]")).toBe("Calcular");
    expect(text(o, ".empty")).toBe("Aún sin respuesta.");
    expect(text(o, "section[aria-label='Probar un ejemplo'] h2")).toBe("Probar un ejemplo");
  });

  it("asks for a field the way the description says, where that works", async () => {
    const o = await page(
      "binary",
      { fields: { x: { control: "slider" }, y: { control: "select" } } },
      { fields: { x: { min: 0, max: 1, default: 0.5 }, y: { options: ["0.1", "0.9"], default: "0.1" } } },
    );
    const x = o.document.querySelector<HTMLInputElement>("input[data-field=x]")!;
    expect(x.type).toBe("range");
    expect(x.min).toBe("0");
    expect(x.max).toBe("1");
    const y = o.document.querySelector<HTMLSelectElement>("select[data-field=y]")!;
    expect(Array.from(y.options, (opt) => opt.value)).toEqual(["0.1", "0.9"]);
    y.value = "0.9";
    await run(o);
    expect(o.document.querySelector(".result .big")).not.toBeNull();
  });

  it("warns when the answer is not sure, if the page says how sure is sure enough", async () => {
    const o = await page("binary", { lowConfidence: { below: 1, message: "Treat this with care." } });
    await run(o);
    expect(text(o, ".result .warn")).toBe("Treat this with care.");
  });

  it("shows batch scoring for a table model when the block is on", async () => {
    const o = await page("binary", { blocks: [{ id: "batch", enabled: true }] });
    expect(o.document.querySelector("input[data-input=csv]")).not.toBeNull();
    expect(text(o, "section[aria-label='Score a CSV']")).toMatch(/column for each of: x, y/);
  });
});

describe("what a person names things", () => {
  it("is never read as markup: a column, a class and the page's own words are text", async () => {
    const hostile = ['"><img src=x onerror=alert(1)>', "a<b>c", "</label><script>alert(2)</" + "script>"];
    const o = await page(
      "binary",
      { page: { title: hostile[2], tagline: hostile[1] }, footer: hostile[0], examples: [{ label: hostile[0], values: { x: 0.2, y: 0.3 } }], blocks: [{ id: "examples", enabled: true }] },
      { classNames: [hostile[0], hostile[1]], fields: { x: { ...PROFILE.fields!.x, label: hostile[0], help: hostile[1] }, y: { ...PROFILE.fields!.y, label: hostile[2], unit: hostile[1] } } },
    );
    await run(o);
    const document = o.document;
    expect(document.querySelectorAll("img, script:not([src])").length).toBe(document.querySelectorAll("script:not([src])").length);
    expect(document.querySelectorAll(".dlway-app img")).toHaveLength(0);
    expect(document.querySelectorAll(".dlway-app script")).toHaveLength(0);
    expect(Array.from(document.querySelectorAll("label.field > span:first-child"), (n) => n.textContent)).toEqual([hostile[0], hostile[2]]);
    expect(Array.from(document.querySelectorAll(".result .row .name"), (n) => n.textContent).sort()).toEqual([hostile[0], hostile[1]].sort());
    expect(text(o, "h1")).toBe(hostile[2]);
    expect(text(o, "footer")).toBe(hostile[0]);
    expect(document.querySelector("[data-example]")!.textContent).toBe(hostile[0]);
  });
});

describe("redrawing the page", () => {
  it("draws it again from a new description without loading the model again, and keeps what was typed and answered", async () => {
    const o = await page("binary");
    const model = (o.dom.window as unknown as { dlwayModel: unknown }).dlwayModel;
    o.document.querySelector<HTMLInputElement>("[data-field=x]")!.value = "0.9";
    o.document.querySelector<HTMLInputElement>("[data-field=y]")!.value = "0.2";
    await run(o);
    const answer = text(o, ".result .big");
    expect(answer).not.toBeNull();

    o.app.update({ page: { title: "Renamed", tagline: "New line" }, look: { theme: "light" } });
    expect(text(o, "h1")).toBe("Renamed");
    expect(o.document.title).toBe("Renamed");
    expect(o.document.querySelector("[data-field=x]")).toHaveProperty("value", "0.9");
    expect(o.document.querySelector("[data-field=y]")).toHaveProperty("value", "0.2");
    expect(text(o, ".result .big")).toBe(answer);
    expect((o.dom.window as unknown as { dlwayModel: unknown }).dlwayModel).toBe(model);
  });

  it("Clear takes the answer and the typed values away", async () => {
    const o = await page("binary");
    o.document.querySelector<HTMLInputElement>("[data-field=x]")!.value = "0.9";
    await run(o);
    o.document.querySelector<HTMLButtonElement>("[data-action=clear]")!.click();
    expect(o.document.querySelector(".result")).toBeNull();
    expect(text(o, ".empty")).toBe("Run the model to see its answer here.");
    // The field is back to its starting value, not to what was typed.
    expect(o.document.querySelector<HTMLInputElement>("[data-field=x]")!.value).not.toBe("0.9");
  });

  it("shows each output of a model with two, with its name", async () => {
    const o = await page("multi");
    await run(o);
    expect(Array.from(o.document.querySelectorAll(".result h3.name"), (h) => h.textContent)).toEqual(["species", "total"]);
  });
});

describe("speed on this device", () => {
  it("is not on the page unless the author turns it on, and nothing is timed or sent without a click", async () => {
    const o = await page("binary");
    expect(o.document.querySelector("[data-action=speed-check]")).toBeNull();
    const asked = await page("binary", { speedCheck: true });
    expect(asked.document.querySelector("[data-action=speed-check]")!.textContent).toBe("Speed on this device");
    expect(asked.document.querySelector("[data-role=speed-code]")).toBeNull();
  });

  it("times the model on a click, shows what ran, and gives a code the Studio reads back", async () => {
    const { decodeResultCode } = await import("@/lib/deploy/share/code");
    const o = await page("binary", { speedCheck: true });
    const button = o.document.querySelector<HTMLButtonElement>("[data-action=speed-check]")!;
    button.click();
    await settle(() => !!o.document.querySelector("[data-role=speed-code]"));
    const shown = o.document.querySelector("[data-role=speed-code]")!.textContent!;
    const decoded = decodeResultCode(shown);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.result.runs).toBe(10);
    expect(decoded.result.medianMs).toBeGreaterThanOrEqual(0);
    expect(decoded.result.firstMs).toBeGreaterThanOrEqual(0);
    // Under jsdom there is no real browser or device: the classes are the honest "other".
    expect(["desktop", "other"]).toContain(decoded.result.device);
    expect(text(o, ".speed-result")).toMatch(/Ran on .+ first answer .+ ms, typical answer .+ ms \(of 10 runs\)\. Nothing was sent anywhere\./);
    expect(o.document.querySelector("[data-action=speed-copy]")).not.toBeNull();
    // It can be run again.
    expect(button.disabled).toBe(false);
    expect(button.textContent).toBe("Measure again");
  });
});
