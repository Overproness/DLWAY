/** The original chapter cross-fade, used by the scroll overlays. */
export function chapterPresentation(stage: number, chapter: number) {
  const d = stage - chapter;
  const t = Math.min(1, Math.abs(d) / 0.42);
  const eased = t * t * (3 - 2 * t);
  const opacity = Math.round((1 - eased) * 1000) / 1000;
  return {
    opacity,
    shift: Math.round((d > 0 ? -26 : 30) * eased * 10) / 10,
  };
}

/** Long jumps keep a similar cruising speed instead of racing through every chapter. */
export function flightDuration(steps: number) {
  return 1400 + Math.max(0, steps - 1) * 1200;
}

/** Follow native scroll jumps at a bounded speed; snapped scroll remains closely tracked. */
export function followStage(current: number, target: number, dt: number) {
  const delta = target - current;
  if (Math.abs(delta) < 1e-4) return target;
  const follow = delta * (1 - Math.exp(-dt * 8));
  const limit = dt * 1.35;
  return current + Math.max(-limit, Math.min(limit, follow));
}
