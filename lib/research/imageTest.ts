// "Can this model read an image?" A connection that cannot would fail a person's pages one at a time,
// after they had chosen them and confirmed; so a small picture of a few words, made here and holding
// nothing of theirs, is sent first, and the connection remembers how it went.

import { getAISettings } from "@/lib/account-store";
import { authenticatedPost } from "@/lib/ai/http-client";
import { activeProviderProfile, recordImageInputTest } from "@/lib/ai/settings";

/** What the test image says. A model that reads the image says it; one that does not cannot guess it. */
export const TEST_IMAGE_WORDS = "DLWAY 4271";

function drawTestImage(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 200;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("A canvas could not be created for the test image.");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#111";
  context.font = "bold 72px sans-serif";
  context.textBaseline = "middle";
  context.fillText(TEST_IMAGE_WORDS, 40, 100);
  return canvas.toDataURL("image/jpeg", 0.9).replace(/^data:image\/jpeg;base64,/, "");
}

/** True when `reply` contains the test image's number, however the model spaced or decorated it. */
export function readsTestImage(reply: string): boolean {
  return reply.replace(/[^0-9]/g, "").includes("4271");
}

/** The connection to test, when it is not the saved one (the settings form tests what is typed in it before it is saved). */
export type TestConnection = Pick<ReturnType<typeof getAISettings>, "provider" | "apiKey" | "baseUrl" | "model" | "maxTokens">;

export interface ImageTestResult {
  ok: boolean;
  message: string;
}

/**
 * Asks the active connection's model to read the test image, and records on the connection whether it
 * did. A model that cannot take images answers with an error, or with something that is not the
 * image's words; both count as failed.
 */
export async function testImageInput(options: { connection?: TestConnection; signal?: AbortSignal } = {}): Promise<ImageTestResult> {
  const { signal } = options;
  const settings = options.connection ?? getAISettings();
  const profile = activeProviderProfile();
  if (!profile) return { ok: false, message: "No connection is set up." };
  if (!settings.apiKey || !settings.model) return { ok: false, message: "Enter a model and a key first." };
  const record = (result: ImageTestResult): ImageTestResult => {
    recordImageInputTest(profile.id, { ...result, model: settings.model, endpoint: settings.baseUrl });
    return result;
  };
  try {
    const connection = { provider: settings.provider, apiKey: settings.apiKey, baseUrl: settings.baseUrl, model: settings.model, maxTokens: settings.maxTokens };
    const response = await authenticatedPost("/api/studio/research/ocr", { requestId: crypto.randomUUID(), schemaVersion: 1, page: 1, connection, image: { mime: "image/jpeg", data: drawTestImage() }, hint: "" }, signal);
    const result = await response.json();
    if (!response.ok) {
      const refused: ImageTestResult = { ok: false, message: result.message ?? "The model did not accept the image." };
      // Only an answer about images counts: the model refusing the image, or having nothing to say about it. A busy provider, a bad key or a spent budget say nothing about whether it reads images.
      return result.code === "CAPABILITY_UNSUPPORTED" || result.code === "SCHEMA_INVALID" ? record(refused) : refused;
    }
    return readsTestImage(String(result.text))
      ? record({ ok: true, message: "The model read the test image. No paper content was sent." })
      : record({ ok: false, message: "The model answered, but did not read the test image. It may not take images." });
  } catch (error) {
    if (signal?.aborted) throw error;
    // Not being able to reach the model at all says nothing about images, so nothing is recorded.
    return { ok: false, message: error instanceof Error ? error.message : "The test could not be run." };
  }
}
