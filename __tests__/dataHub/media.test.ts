import { describe, it, expect } from "vitest";
import { readMediaMeta } from "../../lib/dataHub/parse/media";

/** Builds a minimal valid PCM WAV file buffer (silence) so music-metadata can parse real headers. */
function buildWavBuffer(durationSec: number, sampleRate = 8000, channels = 1): ArrayBuffer {
  const bytesPerSample = 2;
  const numFrames = Math.round(durationSec * sampleRate);
  const dataSize = numFrames * channels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true); // byte rate
  view.setUint16(32, channels * bytesPerSample, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeString(36, "data");
  view.setUint32(40, dataSize, true);
  // PCM data left as zeros (silence)

  return buffer;
}

describe("readMediaMeta", () => {
  it("reads duration/sampleRate/channels from a WAV file", async () => {
    const buffer = buildWavBuffer(2, 8000, 1);
    const blob = new Blob([buffer], { type: "audio/wav" });
    const meta = await readMediaMeta(blob);
    expect(meta.sampleRate).toBe(8000);
    expect(meta.channels).toBe(1);
    expect(meta.durationSec).toBeCloseTo(2, 1);
  });
});
