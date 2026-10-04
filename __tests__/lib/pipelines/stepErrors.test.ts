import { describe, it, expect } from "vitest";
import { asStorageFullError, isStorageFullError, STORAGE_FULL_MESSAGE } from "../../../lib/dataHub/storage/storageErrors";
import { ENGINE_MEMORY_MESSAGE, explainFailureReason, explainStepError } from "../../../lib/pipelines/runtime/stepErrors";

describe("isStorageFullError", () => {
  it("recognises the browser's way of saying the disk is full", () => {
    expect(isStorageFullError(new DOMException("The quota has been exceeded.", "QuotaExceededError"))).toBe(true);
    expect(isStorageFullError({ name: "NS_ERROR_DOM_QUOTA_REACHED" })).toBe(true);
    expect(isStorageFullError({ name: "QuotaExceededError", code: 22 })).toBe(true);
  });

  it("is not fooled by other errors, other values, or a message that only mentions a quota", () => {
    expect(isStorageFullError(new Error("quota exceeded"))).toBe(false);
    expect(isStorageFullError(new DOMException("denied", "NotAllowedError"))).toBe(false);
    expect(isStorageFullError("QuotaExceededError")).toBe(false);
    expect(isStorageFullError(null)).toBe(false);
    expect(isStorageFullError(undefined)).toBe(false);
  });
});

describe("asStorageFullError", () => {
  it("rewrites a full disk into what happened and what to do, still named as one, with the original as its cause", () => {
    const original = new DOMException("The quota has been exceeded.", "QuotaExceededError");
    const explained = asStorageFullError(original) as DOMException & { cause?: unknown };
    expect(explained.message).toBe(STORAGE_FULL_MESSAGE);
    expect(explained.name).toBe("QuotaExceededError");
    expect(isStorageFullError(explained)).toBe(true);
    expect(explained.cause).toBe(original);
  });

  it("hands every other error back as it was", () => {
    const other = new Error("Column 'x' not found");
    expect(asStorageFullError(other)).toBe(other);
    expect(asStorageFullError("plain text")).toBe("plain text");
  });
});

describe("explainStepError", () => {
  it("explains a full disk and leaves other failures alone", () => {
    expect((explainStepError(new DOMException("x", "QuotaExceededError")) as Error).message).toBe(STORAGE_FULL_MESSAGE);
    const other = new Error("boom");
    expect(explainStepError(other)).toBe(other);
  });

  it("explains the data engine running out of memory, keeping the engine's own words after the explanation", () => {
    const engine = "Out of Memory Error: could not allocate block of size 256.0 KiB (3.1 GiB/3.1 GiB used)";
    const explained = explainStepError(new Error(engine)) as Error;
    expect(explained.message.startsWith(ENGINE_MEMORY_MESSAGE)).toBe(true);
    expect(explained.message).toContain(`The engine said: ${engine}`);
  });

  it("explains it when it arrives inside a step's own failure text, and leaves other failure text alone", () => {
    expect(explainFailureReason(`The query failed: Out of Memory Error: could not allocate block of size 8.0 MiB`)).toMatch(
      /^The browser's data engine ran out of memory.*The engine said: Out of Memory Error: could not allocate block of size 8\.0 MiB\)$/,
    );
    expect(explainFailureReason('The key column "id" isn\'t in the rows being merged in.')).toBe('The key column "id" isn\'t in the rows being merged in.');
    expect(explainFailureReason("The table ran out of space")).toBe("The table ran out of space");
  });
});
