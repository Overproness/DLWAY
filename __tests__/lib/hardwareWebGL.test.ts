import { describe, it, expect, vi } from "vitest";
import { isSoftwareRenderer, probeHardwareWebGL } from "../../lib/hardwareWebGL";

// Renderer names as browsers report them (UNMASKED_RENDERER_WEBGL).
const SOFTWARE = {
  chromeSwiftShader: "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
  mesaLlvmpipe: "llvmpipe (LLVM 15.0.7, 256 bits)",
  mesaSoftpipe: "softpipe",
  windowsWarp: "ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)",
  macSoftware: "Apple Software Renderer",
};

const HARDWARE = {
  nvidiaWindows: "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)",
  intelMesa: "ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)",
  appleSilicon: "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)",
  adreno: "Adreno (TM) 650",
  mali: "Mali-G78",
};

const RENDERER_INFO = { UNMASKED_RENDERER_WEBGL: 0x9246 };

/** A WebGL 2 context that reports `renderer`, or hides it (null) as a browser that masks the name does. */
function fakeContext(renderer: string | null) {
  const loseContext = vi.fn();
  const gl = {
    getExtension: vi.fn((name: string) => {
      if (name === "WEBGL_debug_renderer_info") return renderer === null ? null : RENDERER_INFO;
      if (name === "WEBGL_lose_context") return { loseContext };
      return null;
    }),
    getParameter: vi.fn((parameter: number) => (parameter === RENDERER_INFO.UNMASKED_RENDERER_WEBGL ? renderer : null)),
  };
  return { gl, loseContext };
}

function fakeCanvas(context: unknown) {
  const getContext = vi.fn(() => context);
  return { canvas: { getContext } as unknown as Pick<HTMLCanvasElement, "getContext">, getContext };
}

describe("isSoftwareRenderer", () => {
  it.each(Object.entries(SOFTWARE))("recognises %s as a CPU rasterizer", (_, name) => {
    expect(isSoftwareRenderer(name)).toBe(true);
  });

  it.each(Object.entries(HARDWARE))("does not mistake %s for one", (_, name) => {
    expect(isSoftwareRenderer(name)).toBe(false);
  });
});

describe("probeHardwareWebGL", () => {
  it("asks for a WebGL 2 context that the browser refuses to software render", () => {
    const { canvas, getContext } = fakeCanvas(fakeContext(HARDWARE.nvidiaWindows).gl);
    probeHardwareWebGL(canvas);
    expect(getContext).toHaveBeenCalledWith("webgl2", { failIfMajorPerformanceCaveat: true });
  });

  it("is true for a graphics card, and hands the context back", () => {
    const { gl, loseContext } = fakeContext(HARDWARE.appleSilicon);
    expect(probeHardwareWebGL(fakeCanvas(gl).canvas)).toBe(true);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it("is false when the browser refuses a context that would be software rendered", () => {
    expect(probeHardwareWebGL(fakeCanvas(null).canvas)).toBe(false);
  });

  it("is false when the browser grants a context but it is a CPU rasterizer", () => {
    // Chromium started with --disable-gpu does this: it ignores failIfMajorPerformanceCaveat.
    const { gl, loseContext } = fakeContext(SOFTWARE.chromeSwiftShader);
    expect(probeHardwareWebGL(fakeCanvas(gl).canvas)).toBe(false);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it("gives the scene to a browser that hides the renderer's name but passed the performance check", () => {
    const { gl, loseContext } = fakeContext(null);
    expect(probeHardwareWebGL(fakeCanvas(gl).canvas)).toBe(true);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it("is false when asking for a context throws", () => {
    const canvas = {
      getContext: () => {
        throw new Error("WebGL is disabled");
      },
    } as unknown as Pick<HTMLCanvasElement, "getContext">;
    expect(probeHardwareWebGL(canvas)).toBe(false);
  });

  it("is false, and still hands the context back, when reading the renderer throws", () => {
    const { gl, loseContext } = fakeContext(HARDWARE.nvidiaWindows);
    gl.getParameter.mockImplementation(() => {
      throw new Error("context lost");
    });
    expect(probeHardwareWebGL(fakeCanvas(gl).canvas)).toBe(false);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });
});
