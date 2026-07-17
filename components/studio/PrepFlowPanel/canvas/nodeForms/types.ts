import type { DataFrame } from "../../../../../lib/ml/preprocessing/types";

/** Shared prop contract for every bespoke node form (PLAN §4.2-§4.5) — each edits a slice of
 *  the node's local draft params (owned by NodeConfigPanel, committed on Apply) against the
 *  live-connected input DataFrame(s) and the panel's already-computed live preview. */
export interface NodeFormProps {
  draftParams: Record<string, unknown>;
  onChange: (params: Record<string, unknown>) => void;
  /** Connected input DataFrames in port order (index 0 = left/primary). */
  inputDfs: DataFrame[];
  /** The panel's debounced live-preview result for the CURRENT draftParams, or null while
   *  invalid/pending — reused here instead of recomputing so the row-count estimate banner
   *  can't drift from what Apply will actually produce. */
  previewDf: DataFrame | null;
}
