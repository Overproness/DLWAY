// Tells whether this browser can draw the landing page's 3D scene on a graphics card. When it cannot
// (graphics acceleration is turned off in the browser, or the machine has no usable GPU or driver) the
// browser either offers no WebGL at all or runs it on the CPU, where the scene crawls and keeps the
// page busy. Those visitors are given the same plain page that a crawler gets (lib/crawlers.ts).
//
// Only the browser can answer this, so unlike the crawler check it cannot be made on the server.
// Two signals are used, because neither is enough alone:
//  - A context requested with failIfMajorPerformanceCaveat is refused when it would be software
//    rendered. That catches a machine with no GPU, where the browser falls back to a CPU rasterizer.
//  - The renderer's name. Chromium started with --disable-gpu (the switch behind the "use graphics
//    acceleration when available" setting) still hands a SwiftShader context to a request that sets
//    that flag, so the name is the only thing that gives it away.
//
// It is a best guess and errs towards showing the scene: when the browser hides the renderer's name
// and passes the performance check, the visitor gets the scene.

/** CPU rasterizers: Chrome's SwiftShader, Mesa's llvmpipe and softpipe, Windows' WARP, macOS's software renderer. */
const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|software|basic render/i;

/** True when a WebGL renderer name (`UNMASKED_RENDERER_WEBGL`) belongs to a CPU rasterizer. */
export function isSoftwareRenderer(name: string): boolean {
  return SOFTWARE_RENDERER.test(name);
}

/**
 * Opens a throwaway WebGL 2 context (the scene's three.js needs version 2) and says whether a graphics
 * card is behind it. False when there is no WebGL 2 at all, since there is then no scene to show.
 */
export function probeHardwareWebGL(canvas: Pick<HTMLCanvasElement, "getContext"> = document.createElement("canvas")): boolean {
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    if (!gl) return false;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    if (!info) return true;
    return !isSoftwareRenderer(String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)));
  } catch {
    return false;
  } finally {
    // Browsers keep only a handful of contexts alive, and the scene is about to need one.
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

let answer: boolean | undefined;

/** Asked once per page: it costs a context, and the answer does not change while the page is open. Browser only. */
export function hasHardwareWebGL(): boolean {
  return (answer ??= probeHardwareWebGL());
}
