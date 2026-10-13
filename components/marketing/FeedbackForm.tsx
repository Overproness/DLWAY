"use client";

import { useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { useAccountStore } from "@/lib/account-store";
import { FEEDBACK_KINDS, FEEDBACK_LIMITS, FEEDBACK_MODULES, type FeedbackKind, type FeedbackModuleId } from "@/lib/feedback";
import { trackAnalytics } from "@/lib/analytics/browser";
import { SUPPORT_EMAIL } from "@/lib/site";
import { cn } from "@/lib/utils";

const FIELD =
  "w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-primary";

interface FeedbackFormProps {
  initialKind: FeedbackKind;
  initialModule: FeedbackModuleId | "";
  /** The page the person came from, when they followed the link from Studio. */
  from?: string;
}

/** Browser details that help reproduce a bug. Nothing from a project: no file names, no data. */
function collectDiagnostics(from?: string) {
  return {
    page: from || (typeof location !== "undefined" ? location.pathname : undefined),
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : undefined,
    viewport: typeof window !== "undefined" ? `${window.innerWidth}x${window.innerHeight}` : undefined,
    language: typeof navigator !== "undefined" ? navigator.language : undefined,
    theme: typeof document !== "undefined" ? (document.documentElement.classList.contains("dark") ? "dark" : "light") : undefined,
  };
}

export function FeedbackForm({ initialKind, initialModule, from }: FeedbackFormProps) {
  const user = useAccountStore((s) => s.user);
  const [kind, setKind] = useState<FeedbackKind>(initialKind);
  const [module, setModule] = useState<FeedbackModuleId | "">(initialModule);
  const [summary, setSummary] = useState("");
  const [details, setDetails] = useState("");
  // null: not typed in yet, so a signed-in person's own details are shown. Typing replaces them.
  const [typedName, setName] = useState<string | null>(null);
  const [typedEmail, setEmail] = useState<string | null>(null);
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [honeypot, setHoneypot] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  // Someone who is signed in doesn't have to type who they are; they can still change it.
  const name = typedName ?? user?.name ?? "";
  const email = typedEmail ?? user?.email ?? "";

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if (!module) {
      setError("Choose which part of DLWAY this is about.");
      return;
    }
    setStatus("sending");
    try {
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          module,
          summary,
          details,
          name,
          email,
          website: honeypot,
          ...(includeDiagnostics ? { diagnostics: collectDiagnostics(from) } : {}),
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || "The report couldn't be sent.");
      }
      trackAnalytics("feedback_sent", { module, kind });
      setStatus("sent");
    } catch (reason) {
      setStatus("idle");
      setError(reason instanceof Error ? reason.message : "The report couldn't be sent.");
    }
  };

  if (status === "sent") {
    return (
      <div className="rounded-2xl border border-border p-8 text-center" role="status">
        <CheckCircle2 className="mx-auto h-9 w-9 text-green-500" aria-hidden="true" />
        <h2 className="mt-4 font-display text-xl font-semibold">Thank you, it&apos;s sent</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          {email ? `We'll write back to ${email} if we need to know more.` : "You didn't leave an email address, so we can't reply, but we read every report."}
        </p>
        <button
          type="button"
          onClick={() => {
            setSummary("");
            setDetails("");
            setStatus("idle");
          }}
          className="mt-6 rounded-md border border-border px-4 py-2 text-sm font-medium transition-colors hover:bg-muted"
        >
          Send another
        </button>
      </div>
    );
  }

  const hint = FEEDBACK_KINDS.find((k) => k.id === kind)?.hint;

  return (
    <form onSubmit={submit} className="space-y-5 rounded-2xl border border-border p-7" noValidate>
      <fieldset>
        <legend className="mb-2 text-xs font-medium">What are you sending?</legend>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Kind of report">
          {FEEDBACK_KINDS.map((option) => (
            <label
              key={option.id}
              className={cn(
                "cursor-pointer rounded-lg border px-4 py-3 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                kind === option.id ? "border-primary bg-primary/5" : "border-border hover:bg-muted/60",
              )}
            >
              <input type="radio" name="kind" value={option.id} checked={kind === option.id} onChange={() => setKind(option.id)} className="sr-only" />
              <span className="font-medium">{option.label}</span>
            </label>
          ))}
        </div>
        {hint && <p className="mt-2 text-xs text-muted-foreground">{hint}</p>}
      </fieldset>

      <div>
        <label htmlFor="feedback-module" className="mb-1.5 block text-xs font-medium">
          Which part of DLWAY? <span className="text-destructive">*</span>
        </label>
        <select id="feedback-module" value={module} onChange={(e) => setModule(e.target.value as FeedbackModuleId | "")} className={FIELD} required>
          <option value="" disabled>
            Choose a module
          </option>
          {FEEDBACK_MODULES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="feedback-summary" className="mb-1.5 block text-xs font-medium">
          {kind === "bug" ? "What went wrong, in one line?" : "What would you like, in one line?"} <span className="text-destructive">*</span>
        </label>
        <input
          id="feedback-summary"
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          maxLength={FEEDBACK_LIMITS.summary}
          placeholder={kind === "bug" ? "Histogram stays blank after changing the dataset" : "Let me rename columns from the preview table"}
          className={FIELD}
          required
        />
      </div>

      <div>
        <label htmlFor="feedback-details" className="mb-1.5 block text-xs font-medium">
          {kind === "bug" ? "What happened?" : "Tell us more"} <span className="text-destructive">*</span>
        </label>
        <textarea
          id="feedback-details"
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          maxLength={FEEDBACK_LIMITS.details}
          rows={7}
          placeholder={
            kind === "bug"
              ? "The steps you took, what you expected to happen, and what happened instead. An error message, if you saw one, is very useful."
              : "What are you trying to do, and what gets in the way today?"
          }
          className={cn(FIELD, "resize-y")}
          required
        />
        <p className="mt-1 text-right text-[11px] text-muted-foreground">
          {details.length.toLocaleString()} / {FEEDBACK_LIMITS.details.toLocaleString()}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="feedback-name" className="mb-1.5 block text-xs font-medium">
            Name <span className="font-normal text-muted-foreground">(optional)</span>
          </label>
          <input id="feedback-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={FEEDBACK_LIMITS.name} className={FIELD} autoComplete="name" />
        </div>
        <div>
          <label htmlFor="feedback-email" className="mb-1.5 block text-xs font-medium">
            Email <span className="font-normal text-muted-foreground">(so we can reply)</span>
          </label>
          <input id="feedback-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={FEEDBACK_LIMITS.email} placeholder="you@example.com" className={FIELD} autoComplete="email" />
        </div>
      </div>

      {/* A field people never see. Bots fill every field they find. */}
      <div aria-hidden="true" className="absolute left-[-9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} />
        </label>
      </div>

      <label className="flex cursor-pointer items-start gap-2.5 text-xs text-muted-foreground">
        <input type="checkbox" name="includeDiagnostics" checked={includeDiagnostics} onChange={(e) => setIncludeDiagnostics(e.target.checked)} className="mt-0.5 h-3.5 w-3.5 accent-[hsl(var(--primary))]" />
        <span>
          Include technical details: your browser and version, screen size, light or dark theme, and the page you were on. Never your files or data.
        </span>
      </label>

      {error && (
        <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={status === "sending"}
        className="flex w-full items-center justify-center gap-2 rounded-md bg-primary py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60"
      >
        {status === "sending" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {status === "sending" ? "Sending" : kind === "bug" ? "Send bug report" : "Send suggestion"}
      </button>
      <p className="text-center text-xs text-muted-foreground">
        Prefer email? Write to{" "}
        <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-primary hover:underline">
          {SUPPORT_EMAIL}
        </a>
        .
      </p>
    </form>
  );
}
