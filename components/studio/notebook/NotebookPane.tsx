"use client";

// One .ipynb open in the Explorer: the shared notebook editor with this Studio's Python behind it.

import type { ComponentProps } from "react";
import "@/lib/net/monacoLoader";
import NotebookView, { type NotebookHandle } from "@/lib/notebook/NotebookView";
import { useNotebookKernel } from "./useNotebookKernel";
import type { usePyodide } from "@/hooks/use-pyodide";

type Pyodide = ReturnType<typeof usePyodide>;

export function NotebookPane(props: {
  path: string;
  value: string;
  theme: string;
  fontSize: number;
  python: { notebook: Pyodide["notebook"]; status: Pyodide["status"]; stop: Pyodide["stop"] };
  onChange: (value: string) => void;
  latest: () => string | undefined;
  onSave: () => void;
  onShowSource: () => void;
  beforeMount?: ComponentProps<typeof NotebookView>["beforeMount"];
  handleRef?: { current: NotebookHandle | null };
}) {
  const kernel = useNotebookKernel(props.path, props.python);
  return (
    <NotebookView
      key={props.path}
      id={props.path}
      host="web"
      value={props.value}
      theme={props.theme}
      fontSize={props.fontSize}
      kernel={kernel}
      onChange={props.onChange}
      latest={props.latest}
      onSave={props.onSave}
      onShowSource={props.onShowSource}
      handleRef={props.handleRef}
      beforeMount={props.beforeMount}
    />
  );
}
