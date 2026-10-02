import { describe, it, expect } from "vitest";
import { sniffFormat } from "../../lib/dataHub/formats/sniff";
import "../../lib/dataHub/formats";

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe("sniffFormat for SVG", () => {
  it("matches .svg by extension, never promoted from generic XML content-sniffing", () => {
    const svg = `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`;
    const result = sniffFormat({ name: "icon.svg", size: svg.length, head: bytes(svg) });
    expect(result.formatId).toBe("image");
  });

  it("does not classify a same-content .xml file as an image (extension-only match)", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"></svg>`;
    const result = sniffFormat({ name: "not-really.xml", size: svg.length, head: bytes(svg) });
    expect(result.formatId).not.toBe("image");
  });
});
