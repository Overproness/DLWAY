/* Pyodide Web Worker — runs Python code in a background thread */
importScripts("https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js");

let pyodide = null;
let interrupted = false;

async function loadPyodideInstance() {
  pyodide = await loadPyodide();

  // Capture stdout / stderr
  pyodide.setStdout({
    batched: (text) => self.postMessage({ type: "output", text }),
  });
  pyodide.setStderr({
    batched: (text) => self.postMessage({ type: "error", text }),
  });

  self.postMessage({ type: "ready" });
}

loadPyodideInstance().catch((err) => {
  self.postMessage({ type: "init-error", text: String(err) });
});

self.onmessage = async (e) => {
  const { type, code, id, packages } = e.data;

  if (type === "run") {
    interrupted = false;

    if (!pyodide) {
      self.postMessage({ type: "error", text: "Pyodide not ready yet.", id });
      self.postMessage({ type: "done", id });
      return;
    }

    try {
      // Wrap matplotlib to capture figures as base64 PNGs
      const wrappedCode = `
import sys
import io

_outputs = []

# Patch matplotlib if it's used
try:
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    _plt_show_orig = plt.show
    def _plt_show_patched(*args, **kwargs):
        import base64
        buf = io.BytesIO()
        plt.savefig(buf, format='png', bbox_inches='tight', dpi=100)
        buf.seek(0)
        b64 = base64.b64encode(buf.read()).decode('utf-8')
        from js import postMessage  # noqa
        postMessage({'type': 'image', 'content': b64})
        plt.clf()
    plt.show = _plt_show_patched
except ImportError:
    pass

${code}
`;

      await pyodide.runPythonAsync(wrappedCode);
    } catch (err) {
      self.postMessage({ type: "error", text: String(err), id });
    }

    self.postMessage({ type: "done", id });
  }

  if (type === "interrupt") {
    interrupted = true;
    // Pyodide doesn't have true interrupt yet; we just flag it
  }

  if (type === "install") {
    if (!pyodide) {
      self.postMessage({ type: "error", text: "Pyodide not ready yet.", id });
      self.postMessage({ type: "install-done", id, installed: [] });
      return;
    }

    const packageList = Array.isArray(packages)
      ? packages
      : String(code || "")
          .split(/\r?\n/)
          .map((pkg) => pkg.trim())
          .filter(Boolean);

    if (packageList.length === 0) {
      self.postMessage({ type: "install-done", id, installed: [] });
      return;
    }

    try {
      self.postMessage({
        type: "output",
        text: `micropip: installing ${packageList.join(", ")}`,
        id,
      });
      await pyodide.loadPackage("micropip");
      const micropip = pyodide.pyimport("micropip");
      await micropip.install(packageList);
      self.postMessage({ type: "install-done", id, installed: packageList });
    } catch (err) {
      self.postMessage({ type: "error", text: String(err), id });
      self.postMessage({ type: "install-done", id, installed: [] });
    }
  }
};
