import { z } from "zod";
import { copilotAuthHeaders } from "../authHeaders";
import { errorResult, okResult, type ToolModule } from "./tool-module";

const DEFAULT_MAX_LENGTH = 50 * 1024;

const webFetchSchema = z.object({
  url: z.string().url(),
  max_length: z.number().int().min(1024).optional(),
});

export const webFetchTool: ToolModule = {
  definition: {
    name: "web_fetch",
    description: "Fetch a public URL and return its content as markdown. Useful for docs, READMEs, API references.",
    input_schema: {
      type: "object",
      properties: {
        url: { type: "string" },
        max_length: { type: "number", description: `Max characters to return (default ${DEFAULT_MAX_LENGTH}).` },
      },
      required: ["url"],
    },
  },
  async execute(rawInput) {
    const parsed = webFetchSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);

    let response: Response;
    try {
      response = await fetch("/api/studio/copilot/web-fetch", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await copilotAuthHeaders()) },
        body: JSON.stringify({ url: parsed.data.url, maxBytes: parsed.data.max_length ?? DEFAULT_MAX_LENGTH }),
      });
    } catch {
      return errorResult("web_fetch request failed (network error).");
    }

    const data = await response.json().catch(() => null);
    if (!response.ok) return errorResult(data?.error ?? `web_fetch failed with status ${response.status}`);
    return okResult(data.content ?? "(empty response)");
  },
};

const webSearchSchema = z.object({
  query: z.string().min(1),
  max_results: z.number().int().min(1).max(10).optional(),
});

export const webSearchTool: ToolModule = {
  definition: {
    name: "web_search",
    description: "Search the web and return titles, URLs, and snippets. Use web_fetch to read a promising result.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string" },
        max_results: { type: "number", description: "Default 5, max 10." },
      },
      required: ["query"],
    },
  },
  async execute(rawInput) {
    const parsed = webSearchSchema.safeParse(rawInput);
    if (!parsed.success) return errorResult(`Invalid input: ${parsed.error.message}`);

    let response: Response;
    try {
      response = await fetch("/api/studio/copilot/web-search", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await copilotAuthHeaders()) },
        body: JSON.stringify({ query: parsed.data.query, max_results: parsed.data.max_results ?? 5 }),
      });
    } catch {
      return errorResult("web_search request failed (network error).");
    }

    const data = await response.json().catch(() => null);
    if (!response.ok) return errorResult(data?.error ?? `web_search failed with status ${response.status}`);
    if (!data.results || data.results.length === 0) return errorResult(`No results for "${parsed.data.query}".`);

    const text = data.results
      .map((r: { title: string; url: string; snippet: string }, i: number) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}`)
      .join("\n\n");
    return okResult(text);
  },
};
