import { describe, it, expect } from "vitest";
import { elideOldToolResults } from "../../lib/copilot/compaction";

describe("elideOldToolResults", () => {
  it("elides tool_result content before the cutoff, keeps the rest intact", () => {
    const messages = [
      { role: "user", content: "turn 1" }, // index 0 (turn 1 start)
      { role: "assistant", content: [{ type: "text", text: "ok" }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "a", content: "big old result" }] },
      { role: "user", content: "turn 2" }, // index 3 (turn 2 start)
      { role: "user", content: [{ type: "tool_result", tool_use_id: "b", content: "recent result" }] },
      { role: "user", content: "turn 3" }, // index 5 (turn 3 start)
      { role: "user", content: [{ type: "tool_result", tool_use_id: "c", content: "newest result" }] },
    ];
    const turnStartIndices = [0, 3, 5];
    const result = elideOldToolResults(messages, turnStartIndices, 2);

    // Before cutoff (index < 3): elided
    expect(result[2].content[0].content).toBe("[result elided to save context]");
    // At/after cutoff (index >= 3): untouched
    expect(result[4].content[0].content).toBe("recent result");
    expect(result[6].content[0].content).toBe("newest result");
  });

  it("is a no-op when there are fewer turns than keepLastNTurns", () => {
    const messages = [{ role: "user", content: "only turn" }];
    const result = elideOldToolResults(messages, [0], 2);
    expect(result).toEqual(messages);
  });

  it("leaves non-tool_result user messages untouched", () => {
    const messages = [
      { role: "user", content: "turn 1" },
      { role: "user", content: "turn 2" },
      { role: "user", content: "turn 3" },
    ];
    const result = elideOldToolResults(messages, [0, 1, 2], 2);
    expect(result).toEqual(messages);
  });
});
