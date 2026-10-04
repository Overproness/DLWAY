// @vitest-environment jsdom
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/toaster";
import { toast, useToast } from "@/hooks/use-toast";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
let state: ReturnType<typeof useToast>;

function Probe() {
  const current = useToast();
  useEffect(() => { state = current; }, [current]);
  return createElement(Toaster);
}

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(Probe)));
});

afterEach(() => {
  act(() => {
    state.dismiss();
    vi.advanceTimersByTime(1_000_000);
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
});

describe("toast lifetime", () => {
  it("automatically closes a normal toast and promptly removes its saved state", async () => {
    act(() => { toast({ title: "Dataset added" }); });
    expect(state.toasts[0].open).toBe(true);
    await act(async () => { vi.advanceTimersByTime(5_000); });
    expect(state.toasts[0]?.open).toBe(false);
    await act(async () => { vi.advanceTimersByTime(300); });
    expect(state.toasts).toHaveLength(0);
    expect(document.body.textContent).not.toContain("Dataset added");
  });

  it("keeps an explicit persistent notification open until dismissed", async () => {
    let notification: ReturnType<typeof toast>;
    act(() => { notification = toast({ title: "Reconnect", duration: Infinity }); });
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(state.toasts[0].open).toBe(true);
    act(() => notification.dismiss());
    await act(async () => { vi.advanceTimersByTime(300); });
    expect(state.toasts).toHaveLength(0);
  });

  it("does not leave later notifications paused after closing a focused toast", async () => {
    act(() => { toast({ title: "First" }); });
    const close = container.querySelector<HTMLButtonElement>("[toast-close]")!;
    act(() => { close.focus(); close.click(); });
    await act(async () => { vi.advanceTimersByTime(300); });
    act(() => { toast({ title: "Second" }); });
    await act(async () => { vi.advanceTimersByTime(5_000); });
    expect(state.toasts[0]?.open).toBe(false);
  });

  it("pauses while the user interacts and resumes when they leave", async () => {
    act(() => { toast({ title: "Read me" }); });
    await act(async () => { vi.advanceTimersByTime(2_000); });
    const viewport = container.querySelector("ol")!;
    const wrapper = viewport.parentElement!;
    act(() => { wrapper.dispatchEvent(new Event("pointermove")); });
    await act(async () => { vi.advanceTimersByTime(10_000); });
    expect(state.toasts[0].open).toBe(true);
    act(() => { wrapper.dispatchEvent(new Event("pointerleave")); });
    await act(async () => { vi.advanceTimersByTime(3_000); });
    expect(state.toasts[0]?.open).toBe(false);
  });
});
