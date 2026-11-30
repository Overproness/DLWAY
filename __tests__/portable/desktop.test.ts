import { afterEach, describe, expect, it, vi } from "vitest";
import { desktopUrl, gpuCommands, launchDesktop, parseDesktopUrl } from "@/lib/portable/desktop";

describe("the dlway:// link", () => {
  it("carries ids, never paths, and reads back", () => {
    const url = desktopUrl({ projectId: "proj_1", runId: "run_20261101_ab12cd" });
    expect(url).toBe("dlway://open?project=proj_1&run=run_20261101_ab12cd");
    expect(parseDesktopUrl(url)).toEqual({ projectId: "proj_1", runId: "run_20261101_ab12cd" });
    expect(desktopUrl({ projectId: "p" })).toBe("dlway://open?project=p");
    expect(parseDesktopUrl("dlway://open?project=p")).toEqual({ projectId: "p", runId: null });
  });

  it("escapes what an id might hold and refuses what is not ours", () => {
    const url = desktopUrl({ projectId: "a b&c=d/é", runId: "r#1" });
    expect(url).not.toMatch(/[ #]/);
    expect(parseDesktopUrl(url)).toEqual({ projectId: "a b&c=d/é", runId: "r#1" });
    expect(parseDesktopUrl("https://example.com/open?project=p")).toBeNull();
    expect(parseDesktopUrl("dlway://open?run=r")).toBeNull();
    expect(parseDesktopUrl("dlway://other?project=p")).toBeNull();
  });
});

describe("the by-hand commands", () => {
  it("adds the GPU to the training command only", () => {
    const commands = ["python -m pip install -r dlway/designs/a/pytorch/requirements.txt", "python dlway/designs/a/pytorch/runner/self_check.py --design dlway/designs/a", "python dlway/designs/a/pytorch/runner/train.py --run dlway/runs/r1"];
    expect(gpuCommands(commands)).toEqual([commands[0], commands[1], `${commands[2]} --device cuda`]);
    expect(gpuCommands([`${commands[2]} --device cpu`])).toEqual([`${commands[2]} --device cpu`]);
  });
});

describe("launching the Desktop", () => {
  afterEach(() => vi.useRealTimers());

  const environment = () => {
    const win = new EventTarget() as unknown as Window;
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" }) as unknown as Document;
    return { window: Object.assign(win, { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number, clearTimeout: (id: number) => clearTimeout(id) }), document: doc };
  };

  it("opens the link it was given", async () => {
    vi.useFakeTimers();
    const navigate = vi.fn();
    const result = launchDesktop("dlway://open?project=p", { ...environment(), navigate, timeoutMs: 2000 });
    expect(navigate).toHaveBeenCalledWith("dlway://open?project=p");
    await vi.advanceTimersByTimeAsync(2000);
    expect(await result).toBe("no-answer");
  });

  it("says it was answered when the page loses focus, hides, or goes", async () => {
    for (const event of [{ target: "window", type: "blur" }, { target: "window", type: "pagehide" }, { target: "document", type: "visibilitychange" }]) {
      vi.useFakeTimers();
      const env = environment();
      const result = launchDesktop("dlway://open?project=p", { ...env, navigate: () => undefined });
      if (event.target === "document") (env.document as unknown as { visibilityState: string }).visibilityState = "hidden";
      (event.target === "window" ? env.window : env.document).dispatchEvent(new Event(event.type));
      expect(await result).toBe("answered");
      vi.useRealTimers();
    }
  });

  it("does not take a visibility change back to visible for an answer", async () => {
    vi.useFakeTimers();
    const env = environment();
    const result = launchDesktop("dlway://open?project=p", { ...env, navigate: () => undefined, timeoutMs: 500 });
    env.document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(500);
    expect(await result).toBe("no-answer");
  });

  it("says nothing answered when the browser refuses to open the link, and lets go of its listeners", async () => {
    const env = environment();
    const removed: string[] = [];
    const remove = env.window.removeEventListener.bind(env.window);
    env.window.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject) => (removed.push(type), remove(type, listener))) as typeof env.window.removeEventListener;
    const result = await launchDesktop("dlway://open?project=p", {
      ...env,
      navigate: () => {
        throw new Error("blocked");
      },
    });
    expect(result).toBe("no-answer");
    expect(removed).toEqual(expect.arrayContaining(["blur", "pagehide"]));
  });
});
