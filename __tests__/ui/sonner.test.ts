// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster, toast } from "@/components/ui/sonner";
import { useTheme } from "@/hooks/use-theme";

vi.mock("@/hooks/use-theme", () => ({ useTheme: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;

async function advance(ms: number) {
  await act(async () => { vi.advanceTimersByTime(ms); });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(useTheme).mockReturnValue({ theme: "light", resolvedTheme: "light", setTheme: vi.fn() });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(Toaster)));
});

afterEach(async () => {
  act(() => { toast.dismiss(); });
  await advance(10_000);
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("Sonner notifications", () => {
  it("uses the website's selected theme and follows theme changes", async () => {
    act(() => { toast("Theme check"); });
    await advance(1);
    expect(container.querySelector("[data-sonner-toaster]")?.getAttribute("data-sonner-theme")).toBe("light");
    vi.mocked(useTheme).mockReturnValue({ theme: "dark", resolvedTheme: "dark", setTheme: vi.fn() });
    act(() => root.render(createElement(Toaster)));
    expect(container.querySelector("[data-sonner-toaster]")?.getAttribute("data-sonner-theme")).toBe("dark");
  });

  it("automatically expires a standard notification after five seconds", async () => {
    act(() => { toast.success("Saved successfully"); });
    await advance(1);
    expect(container.textContent).toContain("Saved successfully");
    await advance(5_000);
    expect(container.querySelector("[data-sonner-toast]")?.getAttribute("data-removed")).toBe("true");
    await advance(200);
    expect(container.textContent).not.toContain("Saved successfully");
  });
});
