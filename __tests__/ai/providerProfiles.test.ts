import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { getCredential, setCredential } from "@/lib/ai/credentials";
import {
  createProviderProfile,
  readProviderSettings,
  removeProviderProfile,
  renameProviderProfile,
  resetProviderProfile,
  uniqueConnectionName,
  writeProviderSettings,
  type AISettingsV2,
} from "@/lib/ai/settings";

function seed(): AISettingsV2 {
  const settings: AISettingsV2 = {
    version: 2,
    profiles: [{ id: "first", name: "Default connection", provider: "anthropic", endpoint: "https://api.anthropic.com", model: "some-model", credentialRef: "first", rememberKey: true, testedAt: 5 }],
    activeProfileId: "first",
    preferences: {},
    research: { inheritCopilot: true, maxRequests: 60, maxTokens: 250000, shareImages: false },
  };
  setCredential("first", "sk-first", true);
  writeProviderSettings(settings);
  return settings;
}

beforeEach(() => {
  installLocalStorageShim();
  seed();
});
afterEach(() => uninstallLocalStorageShim());

describe("Copilot provider connections", () => {
  it("names each new connection differently, so two are never told apart only by position", () => {
    createProviderProfile("anthropic");
    createProviderProfile("anthropic");
    const names = readProviderSettings()!.profiles.map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(["Default connection", "Anthropic connection", "Anthropic connection 2"]);
  });

  it("uniqueConnectionName leaves a free name alone and numbers a taken one", () => {
    expect(uniqueConnectionName("A", ["B"])).toBe("A");
    expect(uniqueConnectionName("A", ["A", "A 2"])).toBe("A 3");
  });

  it("removes a connection and its saved key, and moves to another if it was the one in use", () => {
    const added = createProviderProfile("openai");
    setCredential(added.credentialRef, "sk-added", true);
    expect(readProviderSettings()!.activeProfileId).toBe(added.id);

    removeProviderProfile(added.id);

    const after = readProviderSettings()!;
    expect(after.profiles.map((p) => p.id)).toEqual(["first"]);
    expect(after.activeProfileId).toBe("first");
    expect(getCredential(added.credentialRef)).toBe("");
    expect(getCredential("first")).toBe("sk-first");
  });

  it("refuses to remove the last connection. Copilot and Research always need one to read", () => {
    expect(() => removeProviderProfile("first")).toThrow(/at least one/i);
    expect(readProviderSettings()!.profiles).toHaveLength(1);
  });

  it("clears the last connection's key and model instead, keeping the connection", () => {
    resetProviderProfile("first");
    const [profile] = readProviderSettings()!.profiles;
    expect(profile).toMatchObject({ id: "first", model: "", rememberKey: false, testedAt: null });
    expect(getCredential("first")).toBe("");
  });

  it("renames a connection, ignores an empty name, and keeps names unique", () => {
    const added = createProviderProfile("openai");
    renameProviderProfile(added.id, "  Work account  ");
    expect(readProviderSettings()!.profiles.find((p) => p.id === added.id)!.name).toBe("Work account");

    renameProviderProfile(added.id, "   ");
    expect(readProviderSettings()!.profiles.find((p) => p.id === added.id)!.name).toBe("Work account");

    renameProviderProfile("first", "Work account");
    expect(readProviderSettings()!.profiles.find((p) => p.id === "first")!.name).toBe("Work account 2");
  });
});
