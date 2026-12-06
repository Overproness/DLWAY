// What Research and the Agent panel call the connection in use: a name somebody gave it (the desktop calls its local one "Ollama (this computer)"), else its provider.
import { describe, expect, it } from "vitest";
import { connectionLabel, type ProviderProfile } from "../../lib/ai/settings";

const profile = (name: string): ProviderProfile => ({ id: "x", name, provider: "openai", endpoint: "", model: "", credentialRef: "x", rememberKey: false, testedAt: null });

describe("connectionLabel", () => {
  it("shows a name somebody gave the connection", () => {
    expect(connectionLabel(profile("Ollama (this computer)"), "Custom OpenAI-compatible")).toBe("Ollama (this computer)");
    expect(connectionLabel(profile("  Work OpenAI "), "OpenAI")).toBe("Work OpenAI");
    expect(connectionLabel(profile("Connections"), "OpenAI")).toBe("Connections");
  });

  it("shows the provider where the connection still has the name made for it", () => {
    for (const name of ["OpenAI connection", "OpenAI connection 2", "Default connection", "Previous Copilot connection", "Custom OpenAI-compatible connection 12", "openai Connection"]) expect(connectionLabel(profile(name), "OpenAI")).toBe("OpenAI");
  });

  it("shows the provider when there is no connection or no name", () => {
    expect(connectionLabel(undefined, "OpenAI")).toBe("OpenAI");
    expect(connectionLabel(profile("   "), "OpenAI")).toBe("OpenAI");
  });
});
