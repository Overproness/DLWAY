import * as tf from "@tensorflow/tfjs";

function channelsFor(inputShape: number[]): number {
  const last = inputShape[inputShape.length - 1];
  return last === 1 || last === 3 || last === 4 ? last : 3;
}

// Image inputs are conventionally [H, W, C] in this app's Model Builder
// (e.g. the Simple CNN template's "1,28,28" — channels-first, but height/width
// are what matter for resizing); fall back to a common default when unclear.
function inferHeightWidth(inputShape: number[]): [number, number] {
  const dims = inputShape.filter((d) => d > 1);
  if (dims.length >= 2) return [dims[0], dims[1]];
  return [224, 224];
}

function loadImageElement(file: File | Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (e) => {
      URL.revokeObjectURL(url);
      reject(e instanceof Error ? e : new Error("Failed to decode image"));
    };
    img.src = url;
  });
}

/** Decodes an uploaded image and resizes/normalizes it to a model's expected input shape, batched. */
export async function preprocessImage(
  file: File | Blob,
  inputShape: number[],
): Promise<tf.Tensor> {
  const imgEl = await loadImageElement(file);
  const [h, w] = inferHeightWidth(inputShape);
  const channels = channelsFor(inputShape);
  return tf.tidy(() => {
    const pixels = tf.browser.fromPixels(imgEl, channels);
    const resized = tf.image.resizeBilinear(pixels, [h, w]);
    return resized.toFloat().div(255).expandDims(0);
  });
}
