import type { PermissionMode, PermissionRequest, PermissionDecision, ToolClass } from "./types";
import { TOOL_CLASSIFICATION } from "./tools";

// Classes that are always safe to auto-approve regardless of PermissionMode:
// read_only never mutates anything, and state_mutating (todo_write) only
// touches in-memory session state, never workspace files.
const ALWAYS_AUTO: ToolClass[] = ["read_only", "state_mutating"];

function classAllowsAuto(cls: ToolClass, mode: PermissionMode): boolean {
  if (ALWAYS_AUTO.includes(cls)) return true;
  if (mode === "auto-all") return true;
  if (mode === "auto-edits" && cls === "file_mutating") return true;
  return false;
}

function abortDecision(signal: AbortSignal): Promise<PermissionDecision> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve({ allow: false, reason: "Turn was cancelled." });
      return;
    }
    signal.addEventListener(
      "abort",
      () => resolve({ allow: false, reason: "Turn was cancelled." }),
      { once: true },
    );
  });
}

export interface PermissionEngine {
  requestPermission(req: PermissionRequest): Promise<PermissionDecision>;
  /** Tool names the user has granted "always allow" for the rest of this session. */
  sessionAllowlist: Set<string>;
}

/**
 * Builds a permission engine bound to one turn's abort signal. `onPrompt` is
 * only invoked when the coarse mode + classification can't auto-resolve —
 * it's expected to render the approval UI and resolve when the user acts.
 * `exit_plan` (Phase 4B) always prompts regardless of mode/classification,
 * since it represents "review my plan," not a mutation to gate.
 *
 * Pass the *same* `sharedAllowlist` Set across every turn in a session (not
 * a fresh one per turn) so "Always allow" grants actually persist for the
 * session, as the name promises.
 */
export function createPermissionEngine(
  mode: PermissionMode,
  onPrompt: (req: PermissionRequest) => Promise<PermissionDecision>,
  abortSignal: AbortSignal,
  sharedAllowlist?: Set<string>,
): PermissionEngine {
  const sessionAllowlist = sharedAllowlist ?? new Set<string>();

  async function requestPermission(req: PermissionRequest): Promise<PermissionDecision> {
    if (abortSignal.aborted) return { allow: false, reason: "Turn was cancelled." };

    if (req.tool !== "exit_plan") {
      if (sessionAllowlist.has(req.tool)) return { allow: true };
      const cls = TOOL_CLASSIFICATION[req.tool] ?? "execution";
      if (classAllowsAuto(cls, mode)) return { allow: true };
    }

    const decision = await Promise.race([onPrompt(req), abortDecision(abortSignal)]);
    if (decision.allow && decision.always && req.tool !== "exit_plan") {
      sessionAllowlist.add(req.tool);
    }
    return decision;
  }

  return { requestPermission, sessionAllowlist };
}
