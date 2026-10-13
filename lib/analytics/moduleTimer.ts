// Counts how long a module is actually in use. Time counts while the tab is visible and the person
// has done something in the last minute, so a tab left open overnight does not read as a long visit.
// A plain object with an injected clock so it can be tested without a browser.

export interface ModuleTimerOptions {
  now: () => number;
  emit: (module: string, seconds: number) => void;
  /** No input for this long means the person has stepped away. */
  idleMs?: number;
  /** Visits shorter than this are not reported. */
  minSeconds?: number;
}

export interface ModuleTimer {
  /** The person is now in this module. Reports the one they left. */
  enter(module: string): void;
  /** Any click, key press or scroll. */
  activity(): void;
  setVisible(visible: boolean): void;
  /** Report the current visit now and keep counting (tab closing, page hidden). */
  flush(): void;
}

export function createModuleTimer({ now, emit, idleMs = 60_000, minSeconds = 1 }: ModuleTimerOptions): ModuleTimer {
  let current: string | null = null;
  let activeMs = 0;
  let since: number | null = null;
  let lastActivity = now();
  let visible = true;

  const accrue = (t: number) => {
    if (since === null) return;
    const end = Math.min(t, lastActivity + idleMs);
    if (end > since) activeMs += end - since;
    since = t;
  };

  const report = () => {
    const seconds = Math.round(activeMs / 100) / 10;
    activeMs = 0;
    if (current && seconds >= minSeconds) emit(current, seconds);
  };

  return {
    enter(module) {
      if (module === current) return;
      const t = now();
      accrue(t);
      report();
      current = module;
      lastActivity = t;
      since = visible ? t : null;
    },
    activity() {
      const t = now();
      accrue(t);
      lastActivity = t;
      if (visible) since = t;
    },
    setVisible(next) {
      const t = now();
      accrue(t);
      visible = next;
      if (next) {
        lastActivity = t;
        since = t;
      } else {
        since = null;
      }
    },
    flush() {
      const t = now();
      accrue(t);
      report();
      since = visible ? t : null;
    },
  };
}
