export type SupportedImageMime = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

export interface ImageAttachment {
  data: string; // base64, no data: prefix
  mimeType: SupportedImageMime;
  source: "paste" | "drop" | "file";
}

const SUPPORTED_MIME_TYPES: SupportedImageMime[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];
export const MAX_IMAGE_DIMENSION = 1568;
export const MAX_IMAGES_PER_MESSAGE = 5;
export const WARN_FILE_SIZE_BYTES = 5 * 1024 * 1024;

export function isSupportedImageMime(mime: string): mime is SupportedImageMime {
  return (SUPPORTED_MIME_TYPES as string[]).includes(mime);
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

/** Downscales an image to fit within MAX_IMAGE_DIMENSION×MAX_IMAGE_DIMENSION, preserving aspect ratio. */
async function resizeIfNeeded(dataUrl: string, mimeType: SupportedImageMime): Promise<string> {
  const img = new Image();
  const loaded = new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Failed to decode image"));
  });
  img.src = dataUrl;
  await loaded;

  if (img.width <= MAX_IMAGE_DIMENSION && img.height <= MAX_IMAGE_DIMENSION) {
    return dataUrl.split(",")[1] ?? "";
  }

  const scale = MAX_IMAGE_DIMENSION / Math.max(img.width, img.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl.split(",")[1] ?? "";
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL(mimeType).split(",")[1] ?? "";
}

export interface ProcessImageResult {
  attachment: ImageAttachment | null;
  warning?: string;
  error?: string;
}

export async function processImageFile(file: File, source: ImageAttachment["source"]): Promise<ProcessImageResult> {
  if (!isSupportedImageMime(file.type)) {
    return { attachment: null, error: `Unsupported image type: ${file.type || "unknown"}` };
  }
  const warning = file.size > WARN_FILE_SIZE_BYTES ? `Large image (${(file.size / 1024 / 1024).toFixed(1)} MB), consider resizing.` : undefined;

  try {
    const dataUrl = await fileToDataUrl(file);
    const data = await resizeIfNeeded(dataUrl, file.type as SupportedImageMime);
    return { attachment: { data, mimeType: file.type as SupportedImageMime, source }, warning };
  } catch (err) {
    return { attachment: null, error: err instanceof Error ? err.message : "Failed to process image" };
  }
}

export function imageAttachmentsToContentBlocks(images: Array<{ data: string; mimeType: string }>) {
  return images.map((img) => ({
    type: "image" as const,
    source: { type: "base64" as const, media_type: img.mimeType, data: img.data },
  }));
}
