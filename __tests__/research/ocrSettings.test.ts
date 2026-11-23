// The OCR preferences shared by Sources and Settings, and what the settings record about a connection's image input.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import {
  DEFAULT_OCR_PREFERENCES, MAX_OCR_LANGUAGES, normalizeLanguages, OCR_LANGUAGES, OCR_PREFERENCES_CHANGED, OCR_PREFERENCES_KEY, ocrLanguageLabel, parseOcrPreferences,
  readOcrPreferences, subscribeOcrPreferences, writeOcrPreferences,
} from "@/lib/research/ocrPreferences";
import { activeProviderProfile, imageInputStatus, readProviderSettings, recordImageInputTest, setShareImages, writeProviderSettings, type AISettingsV2 } from "@/lib/ai/settings";
import { setCredential } from "@/lib/ai/credentials";

beforeEach(() => installLocalStorageShim());
afterEach(() => uninstallLocalStorageShim());

describe("OCR languages", () => {
  it("offers only well-formed, distinct codes, and English when none is left", () => {
    expect(normalizeLanguages(["deu", "deu", "fra"])).toEqual(["deu", "fra"]);
    expect(normalizeLanguages(["../x", "ENG", 7, null])).toEqual(["eng"]);
    expect(normalizeLanguages("eng")).toEqual(["eng"]);
    expect(normalizeLanguages(["eng", "deu", "fra", "spa", "ita"])).toHaveLength(MAX_OCR_LANGUAGES);
  });

  it("names the languages it offers, and shows any other code as it is", () => {
    expect(ocrLanguageLabel("deu")).toBe("German");
    expect(ocrLanguageLabel("chi_sim")).toBe("Chinese (Simplified)");
    expect(ocrLanguageLabel("xyz")).toBe("xyz");
    // Every code on offer is one the engine accepts.
    for (const { code } of OCR_LANGUAGES) expect(normalizeLanguages([code])).toEqual([code]);
  });

  it("parses what is stored, and falls back to the defaults for anything broken", () => {
    expect(parseOcrPreferences(null)).toEqual(DEFAULT_OCR_PREFERENCES);
    expect(parseOcrPreferences("nope")).toEqual(DEFAULT_OCR_PREFERENCES);
    expect(parseOcrPreferences(JSON.stringify({ auto: false, languages: ["deu"] }))).toEqual({ auto: false, languages: ["deu"] });
  });
});

describe("shared OCR preferences", () => {
  it("tells every listener when the preferences are written, and stops when unsubscribed", () => {
    let heard = 0;
    const stop = subscribeOcrPreferences(() => heard++);
    writeOcrPreferences({ auto: false, languages: ["fra"] });
    expect(heard).toBe(1);
    expect(readOcrPreferences()).toEqual({ auto: false, languages: ["fra"] });
    stop();
    writeOcrPreferences({ auto: true, languages: ["eng"] });
    expect(heard).toBe(1);
  });

  it("is told when another tab writes them, and only about its own key", () => {
    let heard = 0;
    const stop = subscribeOcrPreferences(() => heard++);
    window.dispatchEvent(Object.assign(new Event("storage"), { key: OCR_PREFERENCES_KEY }));
    window.dispatchEvent(Object.assign(new Event("storage"), { key: "something-else" }));
    expect(heard).toBe(1);
    stop();
    expect(OCR_PREFERENCES_CHANGED).toBe("dlway:ocrPreferencesChanged");
  });

  it("never stores a language list that is empty or has more than it should", () => {
    writeOcrPreferences({ auto: true, languages: [] });
    expect(readOcrPreferences().languages).toEqual(["eng"]);
    writeOcrPreferences({ auto: true, languages: ["eng", "deu", "fra", "spa", "ita", "por"] });
    expect(readOcrPreferences().languages).toHaveLength(MAX_OCR_LANGUAGES);
  });
});

describe("page images and the connection", () => {
  const seed = (over: Partial<AISettingsV2["profiles"][number]> = {}): void => {
    setCredential("p", "sk-test", true);
    writeProviderSettings({
      version: 2, activeProfileId: "p", preferences: {},
      profiles: [{ id: "p", name: "P", provider: "anthropic", endpoint: "https://api.anthropic.com", model: "model-a", credentialRef: "p", rememberKey: true, testedAt: null, ...over }],
      research: { inheritCopilot: true, maxRequests: 60, maxTokens: 250000, shareImages: false },
    });
  };

  it("is off until a person turns it on, and the setting is kept", () => {
    seed();
    expect(readProviderSettings()!.research.shareImages).toBe(false);
    setShareImages(true);
    expect(readProviderSettings()!.research.shareImages).toBe(true);
    setShareImages(false);
    expect(readProviderSettings()!.research.shareImages).toBe(false);
  });

  it("knows nothing about a connection's images until it was tested, and remembers the result", () => {
    seed();
    expect(imageInputStatus(activeProviderProfile())).toBe("untested");
    recordImageInputTest("p", { ok: true });
    expect(imageInputStatus(activeProviderProfile())).toBe("ok");
    recordImageInputTest("p", { ok: false, message: "The model did not read the test image." });
    expect(imageInputStatus(activeProviderProfile())).toBe("failed");
    expect(activeProviderProfile()!.imageInput!.message).toBe("The model did not read the test image.");
  });

  it("does not carry a result over to another model or address", () => {
    seed();
    recordImageInputTest("p", { ok: true });
    const settings = readProviderSettings()!;
    writeProviderSettings({ ...settings, profiles: settings.profiles.map((p) => ({ ...p, model: "model-b" })) });
    expect(imageInputStatus(activeProviderProfile())).toBe("untested");
    writeProviderSettings({ ...settings, profiles: settings.profiles.map((p) => ({ ...p, endpoint: "https://elsewhere.example" })) });
    expect(imageInputStatus(activeProviderProfile())).toBe("untested");
  });

  it("records a test of what was typed in the form before it was saved", () => {
    seed();
    recordImageInputTest("p", { ok: true, model: "model-typed", endpoint: "https://api.anthropic.com" });
    expect(imageInputStatus(activeProviderProfile())).toBe("untested"); // the saved model is still model-a
    const settings = readProviderSettings()!;
    writeProviderSettings({ ...settings, profiles: settings.profiles.map((p) => ({ ...p, model: "model-typed" })) });
    expect(imageInputStatus(activeProviderProfile())).toBe("ok"); // saving the tested model makes the result count
  });

  it("ignores a test for a connection that does not exist, and stored settings from before this existed", () => {
    seed();
    recordImageInputTest("missing", { ok: true });
    expect(activeProviderProfile()!.imageInput).toBeUndefined();
    expect(imageInputStatus(undefined)).toBe("untested");
  });
});
