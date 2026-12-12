import { useCallback } from "react";
import { usePyodide, type PyodideStatus, type SyntaxCheckError } from "./use-pyodide";
import { connectionLabel } from "@/lib/runtime/jupyter/connection";
import { useRemoteRuntimeStore } from "@/lib/runtime/remoteRuntimeStore";

interface RunOptions {
  onOutput: (text: string) => void;
  onError: (text: string) => void;
  onImage?: (base64: string) => void;
  onDone: () => void;
}

interface InstallPackageOptions {
  onOutput?: (text: string) => void;
  onError?: (text: string) => void;
}

/**
 * One Python execution surface for the editor, Copilot, and future modules.
 * With no attached server this is exactly the existing Pyodide hook. Once a
 * remote kernel is attached, execution/package installs/interrupts switch as
 * a unit while the local worker remains available as the zero-config fallback.
 */
export function usePythonRuntime() {
  const local = usePyodide();
  const config = useRemoteRuntimeStore((state) => state.config);
  const remoteStatus = useRemoteRuntimeStore((state) => state.status);
  const executeRemote = useRemoteRuntimeStore((state) => state.execute);
  const interruptRemote = useRemoteRuntimeStore((state) => state.interrupt);
  const remoteAttached = config !== null;

  const status: PyodideStatus = remoteAttached
    ? remoteStatus === "ready"
      ? "ready"
      : remoteStatus === "running"
        ? "running"
        : remoteStatus === "connecting" || remoteStatus === "reconnecting"
          ? "loading"
          : "error"
    : local.status;

  const runCode = useCallback((code: string, options: RunOptions): string => {
    if (!remoteAttached) return local.runCode(code, options);
    return executeRemote(code, {
      onOutput: options.onOutput,
      onError: options.onError,
      onImage: (data) => options.onImage?.(data),
      onDone: options.onDone,
    });
  }, [executeRemote, local, remoteAttached]);

  const installPackages = useCallback((packages: string[], options: InstallPackageOptions = {}) => {
    if (!remoteAttached) return local.installPackages(packages, options);
    return new Promise<{ installed: string[] }>((resolve, reject) => {
      const packageJson = JSON.stringify(packages);
      let installError: string | null = null;
      executeRemote(
        [
          "import subprocess as __dlway_subprocess",
          "import sys as __dlway_sys",
          `__dlway_packages = ${packageJson}`,
          "__dlway_subprocess.check_call([__dlway_sys.executable, '-m', 'pip', 'install', *__dlway_packages])",
          "print('Installed ' + ', '.join(__dlway_packages))",
        ].join("\n"),
        {
          onOutput: (text) => options.onOutput?.(text),
          onError: (text) => {
            installError = text;
            options.onError?.(text);
          },
          onDone: () => installError
            ? reject(new Error(installError))
            : resolve({ installed: packages }),
        },
        290_000,
      );
    });
  }, [executeRemote, local, remoteAttached]);

  const checkSyntax = useCallback((code: string): Promise<SyntaxCheckError | null> => {
    // Syntax diagnostics should not make a network round trip on each edit.
    // Monaco keeps its ordinary diagnostics; remote Python is authoritative at run time.
    return remoteAttached ? Promise.resolve(null) : local.checkSyntax(code);
  }, [local, remoteAttached]);

  const stop = useCallback(() => {
    if (remoteAttached) void interruptRemote();
    else local.stop();
  }, [interruptRemote, local, remoteAttached]);

  const whenReady = useCallback((): Promise<boolean> => {
    if (!remoteAttached) return local.whenReady();
    const settled = (state: string) => (state === "ready" || state === "running" ? true : state === "connecting" || state === "reconnecting" ? null : false);
    const now = settled(useRemoteRuntimeStore.getState().status);
    if (now !== null) return Promise.resolve(now);
    return new Promise<boolean>((resolve) => {
      const unsubscribe = useRemoteRuntimeStore.subscribe((state) => {
        const next = settled(state.status);
        if (next === null) return;
        unsubscribe();
        resolve(next);
      });
    });
  }, [local, remoteAttached]);

  return {
    /** The Pyodide worker itself, for the notebook editor, which drives an attached server on its own. */
    notebookRuntime: { notebook: local.notebook, status: local.status, stop: local.stop },
    status,
    whenReady,
    runCode,
    installPackages,
    checkSyntax,
    stop,
    runtimeKind: remoteAttached ? "remote" as const : "pyodide" as const,
    runtimeLabel: config ? connectionLabel(config) : "Pyodide",
  };
}
