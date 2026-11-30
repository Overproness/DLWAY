import { after } from "next/server";

/** Runs counting work after the response has gone, so signing in is never slower for it. Outside a request (a test, a script) it runs at once. */
export function later(task: () => Promise<unknown>): void {
  try {
    after(task);
  } catch {
    void task().catch(() => {});
  }
}
