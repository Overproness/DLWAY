// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeEvent } from "../../lib/analytics/events";
import { buildIngestPlan } from "../../lib/analytics/ingest";
import { aiModelRows, aiSeries, aiToolRows } from "../../lib/analytics/reports/compute";
import { trackAiCall, trackAiTool } from "../../lib/analytics/aiUsage";
import { ANALYTICS_EVENT, type AnalyticsEventDetail } from "../../lib/analytics/track";
import type { TallyDoc } from "../../lib/analytics/models";

const ctx = { secret: "test-secret-0123456789abcdef", timeZone: "UTC", now: Date.UTC(2026, 10, 30, 12), signedIn: true };

afterEach(() => vi.restoreAllMocks());

describe("AI usage events", () => {
  it("keep numbers, a provider and a model name, and nothing else", () => {
    const event = normalizeEvent({
      name: "ai_call",
      props: { module: "ai-copilot", surface: "copilot", provider: "anthropic", model: "Claude-Sonnet-4-5", input_tokens: 1234.4, output_tokens: 56, seconds: 3.21, ok: true, prompt: "secret plan", answer: "text" },
    });
    expect(event?.properties).toEqual({ module: "ai-copilot", surface: "copilot", provider: "anthropic", model: "claude-sonnet-4-5", input_tokens: 1234, output_tokens: 56, seconds: 3.2, ok: true });
    // Model names keep the characters providers use, and lose anything else.
    expect(normalizeEvent({ name: "ai_call", props: { model: "qwen2.5:7b <script>" } })?.properties.model).toBe("qwen2.5:7bscript");
    // A token count must be a number; a string is left out rather than guessed.
    expect(normalizeEvent({ name: "ai_call", props: { input_tokens: "1000" } })?.properties.input_tokens).toBeUndefined();
  });

  it("drop a tool's input and result", () => {
    const event = normalizeEvent({ name: "ai_tool", props: { surface: "agent", tool: "data.profile", seconds: 0.4, ok: false, input: { path: "/secret.csv" }, result: "rows" } });
    expect(event?.properties).toEqual({ surface: "agent", tool: "data.profile", seconds: 0.4, ok: false });
  });

  it("are sent through the ordinary usage pipeline from the browser", () => {
    const seen: AnalyticsEventDetail[] = [];
    window.addEventListener(ANALYTICS_EVENT, (e) => seen.push((e as CustomEvent<AnalyticsEventDetail>).detail));
    vi.spyOn(performance, "now").mockReturnValue(2500);
    trackAiCall({ surface: "research", provider: "openai", model: "gpt-5", inputTokens: 900, outputTokens: null, startedAt: 500, ok: true });
    trackAiTool({ surface: "copilot", tool: "read_file", startedAt: 2000, ok: false });
    expect(seen).toEqual([
      { name: "ai_call", props: { surface: "research", provider: "openai", model: "gpt-5", input_tokens: 900, output_tokens: undefined, seconds: 2, ok: true } },
      { name: "ai_tool", props: { surface: "copilot", tool: "read_file", seconds: 0.5, ok: false } },
    ]);
  });
});

describe("AI usage counts", () => {
  it("add up tokens, seconds and failures per day, feature, provider and model", () => {
    const plan = buildIngestPlan(
      {
        anonId: "anon-0000-aaaa",
        sessionId: "sess-0000-aaaa",
        events: [
          { name: "ai_call", props: { module: "ai-copilot", surface: "copilot", provider: "anthropic", model: "claude-sonnet-4-5", input_tokens: 1000, output_tokens: 200, seconds: 2, ok: true } },
          { name: "ai_call", props: { module: "ai-copilot", surface: "copilot", provider: "anthropic", model: "claude-sonnet-4-5", input_tokens: 500, output_tokens: 100, seconds: 4, ok: false } },
          { name: "ai_tool", props: { module: "ai-copilot", surface: "copilot", tool: "read_file", seconds: 0.2, ok: true } },
        ],
      },
      ctx,
    )!;
    const call = plan.tallies.find((t) => t.filter.name === "ai_call")!;
    expect(call.filter).toMatchObject({ day: "2026-11-30", module: "ai-copilot", a: "copilot", b: "anthropic claude-sonnet-4-5" });
    expect(call.update.$inc).toEqual({ count: 2, inputTokens: 1500, outputTokens: 300, seconds: 6, failed: 1 });
    // Kept 13 months, like the counts of what people got done.
    expect(call.update.$setOnInsert.expireAt.getTime() - ctx.now).toBe(400 * 86_400_000);
    const tool = plan.tallies.find((t) => t.filter.name === "ai_tool")!;
    expect(tool.filter).toMatchObject({ a: "copilot", b: "read_file" });
    expect(tool.update.$inc).toEqual({ count: 1, seconds: 0.2 });
  });

  it("make the admin panel's rows", () => {
    const base = { module: "ai-copilot", expireAt: new Date() };
    const tallies: TallyDoc[] = [
      { ...base, day: "2026-11-29", name: "ai_call", a: "copilot", b: "anthropic claude-sonnet-4-5", count: 3, inputTokens: 3000, outputTokens: 600, seconds: 9, failed: 1 },
      { ...base, day: "2026-11-30", name: "ai_call", a: "copilot", b: "anthropic claude-sonnet-4-5", count: 1, inputTokens: 1000, outputTokens: 100, seconds: 3 },
      { ...base, day: "2026-11-30", name: "ai_call", a: "chat", b: "local qwen2.5:7b", count: 2, seconds: 10 },
      { ...base, day: "2026-11-30", name: "ai_tool", a: "agent", b: "data.profile", count: 4, seconds: 2, failed: 1 },
    ];
    expect(aiModelRows(tallies)).toEqual([
      { surface: "copilot", provider: "anthropic", model: "claude-sonnet-4-5", calls: 4, failed: 1, inputTokens: 4000, outputTokens: 700, meanSeconds: 3 },
      { surface: "chat", provider: "local", model: "qwen2.5:7b", calls: 2, failed: 0, inputTokens: 0, outputTokens: 0, meanSeconds: 5 },
    ]);
    expect(aiToolRows(tallies)).toEqual([{ surface: "agent", tool: "data.profile", calls: 4, failed: 1, meanSeconds: 0.5 }]);
    expect(aiSeries(tallies, ["2026-11-29", "2026-11-30"])).toEqual([
      { day: "2026-11-29", calls: 3, inputTokens: 3000, outputTokens: 600 },
      { day: "2026-11-30", calls: 3, inputTokens: 1000, outputTokens: 100 },
    ]);
  });
});
