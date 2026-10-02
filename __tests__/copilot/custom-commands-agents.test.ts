import { describe, it, expect } from "vitest";
import { parseFrontmatter } from "../../lib/copilot/frontmatter";
import { discoverCustomCommands, renderCustomCommand } from "../../lib/copilot/custom-commands";
import { discoverCustomAgents, findPersona } from "../../lib/copilot/custom-agents";

describe("parseFrontmatter", () => {
  it("splits YAML-ish frontmatter from the body", () => {
    const { attrs, body } = parseFrontmatter('---\ndescription: Does a thing\nargument-hint: "[path]"\n---\nBody text here.');
    expect(attrs.description).toBe("Does a thing");
    expect(attrs["argument-hint"]).toBe("[path]");
    expect(body).toBe("Body text here.");
  });

  it("treats content with no frontmatter as pure body", () => {
    const { attrs, body } = parseFrontmatter("Just a plain file.");
    expect(attrs).toEqual({});
    expect(body).toBe("Just a plain file.");
  });
});

describe("discoverCustomCommands", () => {
  it("finds commands under .dlway/commands/*.md", () => {
    const files = {
      ".dlway/commands/review-ml.md": '---\ndescription: Review against ML style guide\nargument-hint: "[path]"\n---\nReview $ARGUMENTS against docs/style.md.',
      "other/file.md": "not a command",
    };
    const commands = discoverCustomCommands(files);
    expect(commands).toHaveLength(1);
    expect(commands[0].name).toBe("review-ml");
    expect(commands[0].description).toBe("Review against ML style guide");
  });

  it("substitutes $ARGUMENTS in the rendered template", () => {
    const cmd = { name: "x", description: "", template: "Check $ARGUMENTS now.", path: ".dlway/commands/x.md" };
    expect(renderCustomCommand(cmd, "src/foo.py")).toBe("Check src/foo.py now.");
  });

  it("appends args when the template has no placeholder", () => {
    const cmd = { name: "x", description: "", template: "Do the thing.", path: ".dlway/commands/x.md" };
    expect(renderCustomCommand(cmd, "extra context")).toBe("Do the thing.\n\nextra context");
  });
});

describe("discoverCustomAgents", () => {
  it("parses personas including their tool subset", () => {
    const files = {
      ".dlway/agents/data-auditor.md":
        "---\nname: data-auditor\ndescription: Use for dataset audits\ntools: read_file, grep, glob\nmodel: claude-sonnet-5\n---\nYou are a data auditing specialist.",
    };
    const personas = discoverCustomAgents(files);
    expect(personas).toHaveLength(1);
    expect(personas[0].tools).toEqual(["read_file", "grep", "glob"]);
    expect(personas[0].model).toBe("claude-sonnet-5");
    expect(findPersona(personas, "data-auditor")).toBeDefined();
    expect(findPersona(personas, "nonexistent")).toBeUndefined();
  });

  it("defaults tools to an empty (unrestricted) list when omitted", () => {
    const files = { ".dlway/agents/generalist.md": "---\ndescription: General helper\n---\nBe helpful." };
    const personas = discoverCustomAgents(files);
    expect(personas[0].tools).toEqual([]);
    expect(personas[0].name).toBe("generalist");
  });
});
