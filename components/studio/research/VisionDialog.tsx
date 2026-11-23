"use client";

// Asking before page images leave this device. Reading pages with the user's AI provider sends a
// picture of each chosen page (not the PDF) through DLWAY's server to the provider's model, so it
// happens only when page images are allowed in Settings and only after this dialog says which pages,
// to whom, and what it will cost of the session's budget, and the person confirms.

import { useEffect, useMemo, useState } from "react";
import { Sparkles } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { getAISettings } from "@/lib/account-store";
import { pageReadingEstimate } from "@/lib/ai/client";
import { QUARTER_TURNS, type QuarterTurn } from "@/lib/dataHub/parse/ocr/rotation";
import { localReadingText } from "@/lib/research/ingestion/visionPages";
import { loadPages } from "@/lib/research/storage";
import { RESEARCH_LIMITS } from "@/lib/research/limits";
import type { PaperDocument, PaperPage } from "@/lib/research/types";
import { requestOpenView } from "@/lib/studioNavigation";
import { formatCompact, plural } from "../datahub/ui/format";
import { Caution, SelectField } from "./kit";
import type { ResearchController } from "./useResearch";

/** Pages whose local reading is below this confidence are the ones a model is likely to read better. */
const WEAK_CONFIDENCE = 80;

interface Row {
  page: PaperPage;
  label: string;
  /** Looks like the local reading was poor, or there is none. */
  weak: boolean;
  hintChars: number;
}

function describe(page: PaperPage): { label: string; weak: boolean } {
  if (page.vision) return { label: `read by ${page.vision.model}`, weak: false };
  if (page.needsOcr) return { label: "scanned, not read yet", weak: true };
  if (page.editedAt !== undefined) return { label: "corrected by hand", weak: false };
  if (page.ocr) return { label: `OCR ${Math.round(page.ocr.meanConfidence)}%`, weak: page.ocr.meanConfidence < WEAK_CONFIDENCE };
  return { label: "text layer", weak: false };
}

export function VisionDialog({ r }: { r: ResearchController }) {
  const request = r.vision;
  const source = request ? r.documents.find((item) => item.id === request.documentId) : undefined;
  if (!request || !source) return null;
  // Keyed, so each request starts from its own selection.
  return <VisionDialogBody key={`${request.documentId}:${(request.pages ?? []).join(",")}`} r={r} source={source} initial={request.pages} />;
}

function VisionDialogBody({ r, source, initial }: { r: ResearchController; source: PaperDocument; initial?: number[] }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [chosen, setChosen] = useState<Set<number> | null>(initial ? new Set(initial) : null);
  const [turn, setTurn] = useState<QuarterTurn>(0);

  useEffect(() => {
    let stopped = false;
    loadPages(source)
      .then((pages) => {
        if (stopped) return;
        setRows(
          pages.map((page) => ({
            page,
            ...describe(page),
            hintChars: Math.min(RESEARCH_LIMITS.ocrHintChars, (localReadingText(page) ?? "").length),
          })),
        );
      })
      .catch((e: unknown) => {
        if (!stopped) setError(e instanceof Error ? e.message : "The pages of this source could not be read.");
      });
    return () => {
      stopped = true;
    };
  }, [source]);

  // Without a choice made, the pages that look worst are selected; a person who opened this from one page has chosen it.
  const selected = useMemo(() => chosen ?? new Set((rows ?? []).filter((row) => row.weak).map((row) => row.page.page)), [chosen, rows]);
  const picked = (rows ?? []).filter((row) => selected.has(row.page.page));

  const { provider, usage } = r;
  const maxTokens = getAISettings().maxTokens;
  const estimate = picked.reduce(
    (sum, row) => {
      const page = pageReadingEstimate(maxTokens, row.hintChars);
      return { requests: sum.requests + page.requests, tokens: sum.tokens + page.tokens };
    },
    { requests: 0, tokens: 0 },
  );
  const leftRequests = usage ? usage.maxRequests - usage.requests : Infinity;
  const leftTokens = usage ? usage.maxTokens - usage.tokens : Infinity;
  const overBudget = estimate.requests > leftRequests || estimate.tokens > leftTokens;

  const blocker = !source.blobHash
    ? "The original PDF is not stored in this browser, so its pages cannot be sent as images. Add the PDF again."
    : !provider.ready
      ? "No model or key is configured."
      : provider.currencyBudget
        ? "A currency budget is set. Research cannot price this connection; remove the ceiling and rely on the request and token caps."
        : !provider.shareImages
          ? "Sending page images is off. Allow it in Settings → Research first."
          : provider.imageInput === "failed"
            ? "This connection's model did not read the test image. Test it again in Settings, or use a model that takes images."
            : overBudget
              ? "This is more than the session's budget has left. Choose fewer pages, or raise the cap in Settings."
              : !picked.length
                ? "Choose at least one page."
                : "";

  const toggle = (page: number) => {
    const next = new Set(selected);
    if (next.has(page)) next.delete(page);
    else next.add(page);
    setChosen(next);
  };

  return (
    <AlertDialog open onOpenChange={(open) => !open && r.closeVision()}>
      <AlertDialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <Sparkles aria-hidden className="h-4 w-4 text-primary" />
            Read pages with your AI provider
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2 text-left text-[13px] leading-relaxed">
              <p>
                A picture of each page you choose (not the PDF) will be sent through DLWAY&apos;s server to{" "}
                <strong className="text-foreground">
                  {provider.label} · {provider.model || "no model"}
                </strong>
                , which transcribes it. The local OCR reading of the page goes with it, to help with the layout. Its text replaces the page&apos;s text and any value read from it is marked to be checked against the page.
              </p>
              <p>Nothing is sent until you confirm here. It uses your key, not DLWAY&apos;s, and each page counts as a request against this session&apos;s budget.</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="space-y-3">
          {error ? (
            <p role="alert" className="text-[12.5px] text-destructive">
              {error}
            </p>
          ) : !rows ? (
            <p className="text-[12.5px] text-muted-foreground">Loading pages…</p>
          ) : (
            <fieldset>
              <legend className="mb-1 text-[12px] font-medium">
                Pages to read <span className="font-normal text-muted-foreground">({picked.length} of {rows.length} chosen)</span>
              </legend>
              <ul className="max-h-56 space-y-0.5 overflow-y-auto rounded-md border border-border p-1.5">
                {rows.map((row) => (
                  <li key={row.page.page}>
                    <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[12.5px] hover:bg-foreground/[0.04]">
                      <input type="checkbox" checked={selected.has(row.page.page)} onChange={() => toggle(row.page.page)} className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" />
                      <span className="w-14 font-medium">Page {row.page.page}</span>
                      <span className={row.weak ? "text-hub-warn" : "text-muted-foreground"}>{row.label}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          )}

          <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
            Turn the pages before sending
            <SelectField size="sm" aria-label="Turn the pages before sending" value={turn} onChange={(event) => setTurn(Number(event.target.value) as QuarterTurn)}>
              {QUARTER_TURNS.map((value) => (
                <option key={value} value={value}>
                  {value === 0 ? "Not turned" : `${value}° clockwise`}
                </option>
              ))}
            </SelectField>
          </label>

          <div className="rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-[12px] leading-relaxed">
            <p>
              <span className="font-medium">Estimate:</span> {plural(estimate.requests, "request")} and up to about {formatCompact(estimate.tokens)} tokens
              {usage ? (
                <>
                  , of the {usage.maxRequests - usage.requests} requests and {formatCompact(Math.max(0, usage.maxTokens - usage.tokens))} tokens this session has left
                </>
              ) : null}
              . What the provider reports is charged once each page is read; this is the most it can be.
            </p>
            {provider.imageInput === "untested" && <p className="mt-1 text-muted-foreground">This model has not been tested on images yet (Settings → Provider and model → Test image input).</p>}
          </div>

          {blocker && (
            <Caution>
              {blocker}
              {!provider.shareImages && (
                <>
                  {" "}
                  <button type="button" className="font-medium text-primary hover:underline" onClick={() => {
                      // The dialog is not part of the Research view it was opened from, so it would stay over Settings.
                      r.closeVision();
                      requestOpenView({ view: "settings", tab: "research" });
                    }}
                  >
                    Open Settings
                  </button>
                </>
              )}
            </Caution>
          )}
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={!!blocker}
            onClick={() => {
              if (!blocker) r.confirmVision(source, picked.map((row) => row.page.page), turn);
            }}
          >
            Send {plural(picked.length, "page")} and read
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
