export const RESEARCH_LIMITS = Object.freeze({
  documents: 10, pdfBytes: 25 * 1024 * 1024, sourceBytes: 100 * 1024 * 1024,
  documentPages: 200, sessionPages: 500, parsers: 2, aiCalls: 2,
  chunkTokens: 4000, taskBytes: 1024 * 1024, responseBytes: 2 * 1024 * 1024,
  deadlineMs: 120_000, transportRetries: 2, schemaRepairs: 1,
  archiveEntries: 1000, archiveBytes: 100 * 1024 * 1024,
  artifactBytes: 16 * 1024 * 1024, transferBytes: 64 * 1024 * 1024,
});
export const RESEARCH_VERSIONS = Object.freeze({ schema: 1, parser: "1", prompt: "1", compiler: "1", template: "1", figures: "1", export: 1 });
