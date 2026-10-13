// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDatasetProfile } from "@/components/studio/datahub/useDatasetProfile";
import { getCachedProfile, putCachedProfile } from "@/lib/dataHub/profile/profileStore";
import { openProfileSession } from "@/lib/dataHub/profile/session";
import { profileDataset } from "@/lib/dataHub/profile";
import type { DatasetVersion } from "@/lib/dataHub/model/types";
import type { ProfileSession } from "@/lib/dataHub/profile/session";

vi.mock("@/lib/dataHub/profile/profileStore", () => ({ getCachedProfile: vi.fn(), putCachedProfile: vi.fn(), getProfileCacheRevision: () => 0, subscribeProfileCache: () => () => {} }));
vi.mock("@/lib/dataHub/profile/session", () => ({ openProfileSession: vi.fn(), readProfileIssueRows: vi.fn() }));
vi.mock("@/lib/dataHub/profile", () => ({ profileDataset: vi.fn() }));
vi.mock("@/lib/dataHub/profile/qualityIssues", () => ({ detectQualityIssues: vi.fn().mockResolvedValue([]), ANALYSIS_REVISION: 2 }));
vi.mock("@/lib/dataHub/profile/correlations", () => ({ computeCorrelations: vi.fn().mockResolvedValue([]) }));

const version = { id: "v1", treeId: "tree1", primaryAssetPath: "iris.csv" } as DatasetVersion;
const df = { rowCount: 2, columns: [{ name: "a", type: "float64" as const, values: [1, 2] }] };
const profiles = [{ header: "a", kind: "numeric" as const, count: 2, missing: 0, distinct: 2 }];
const cached = { versionId: "v1", assetPath: "iris.csv", computedAt: 1, profiles, analysis: { qualityIssues: [], correlations: [], revision: 2 }, preview: df };
const session = (): ProfileSession => ({ sampleDf: df, source: { kind: "js", headers: ["a"], rows: [[1], [2]] }, close: vi.fn().mockResolvedValue(undefined) });

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];
function renderHook<Props = void>(hook: (props: Props) => ReturnType<typeof useDatasetProfile>, options?: { initialProps: Props }) {
  const result = { current: undefined as unknown as ReturnType<typeof useDatasetProfile> };
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  function Probe(props: { input: Props }) {
    result.current = hook(props.input);
    return null;
  }
  const rerender = (input: Props) => act(() => root.render(createElement(Probe, { input })));
  rerender(options?.initialProps as Props);
  return { result, rerender };
}
async function waitFor(assertion: () => void) {
  await vi.waitFor(async () => { await act(async () => {}); assertion(); });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCachedProfile).mockResolvedValue(null);
  vi.mocked(openProfileSession).mockImplementation(async () => session());
  vi.mocked(profileDataset).mockResolvedValue(profiles);
  vi.mocked(putCachedProfile).mockResolvedValue(undefined);
});
afterEach(() => { for (const root of roots.splice(0)) act(() => root.unmount()); });

describe("dataset preview and requested analysis", () => {
  it("loads preview without profiling or persisting analysis", async () => {
    const { result } = renderHook(() => useDatasetProfile("p1", version, true));
    await waitFor(() => expect(result.current.preview).toEqual(df));
    expect(result.current.profiling).toBe(false);
    expect(profileDataset).not.toHaveBeenCalled();
    expect(putCachedProfile).not.toHaveBeenCalled();
    expect(openProfileSession).toHaveBeenCalledWith("p1", version, false, expect.any(AbortSignal));
  });

  it("renders saved statistics, quality, correlations and preview without opening a session", async () => {
    vi.mocked(getCachedProfile).mockResolvedValue(cached);
    const { result } = renderHook(() => useDatasetProfile("p1", version, true));
    await waitFor(() => expect(result.current.result).toEqual(cached));
    expect(result.current.preview).toEqual(df);
    expect(openProfileSession).not.toHaveBeenCalled();
    expect(profileDataset).not.toHaveBeenCalled();
  });

  it("keeps older column-only caches usable without automatically recomputing analysis", async () => {
    vi.mocked(getCachedProfile).mockResolvedValue({ ...cached, analysis: undefined, preview: undefined });
    const { result } = renderHook(() => useDatasetProfile("p1", version, false));
    await waitFor(() => expect(result.current.result?.profiles).toEqual(profiles));
    expect(openProfileSession).not.toHaveBeenCalled();
  });

  it("handles startup failure, retains preview and allows retry", async () => {
    const { result } = renderHook(() => useDatasetProfile("p1", version, true));
    await waitFor(() => expect(result.current.preview).toEqual(df));
    vi.mocked(openProfileSession).mockRejectedValueOnce(new Error("startup failed"));
    await act(async () => { await result.current.runProfile(); });
    expect(result.current.profiling).toBe(false);
    expect(result.current.error?.message).toBe("startup failed");
    expect(result.current.preview).toEqual(df);
    await act(async () => { await result.current.runProfile(); });
    expect(result.current.error).toBeNull();
    expect(result.current.result?.analysis).toEqual({ qualityIssues: [], correlations: [], revision: 2 });
    expect(putCachedProfile).toHaveBeenCalledWith("v1", "iris.csv", profiles, expect.objectContaining({ preview: df, analysis: { qualityIssues: [], correlations: [], revision: 2 } }));
  });

  it("discards an in-flight result after changing versions", async () => {
    let resolveSession!: (session: ProfileSession) => void;
    vi.mocked(openProfileSession).mockImplementation(() => new Promise((resolve) => { resolveSession = resolve; }));
    const { result, rerender } = renderHook(({ current }) => useDatasetProfile("p1", current, false), { initialProps: { current: version } });
    let pending!: Promise<void>;
    act(() => { pending = result.current.runProfile(); });
    await waitFor(() => expect(openProfileSession).toHaveBeenCalled());
    rerender({ current: { ...version, id: "v2" } });
    const abandoned = session();
    await act(async () => { resolveSession(abandoned); await pending; });
    expect(abandoned.close).toHaveBeenCalled();
    expect(putCachedProfile).not.toHaveBeenCalled();
    expect(result.current.result).toBeNull();
  });

  it("allows profiling after opening an issue's rows fails", async () => {
    vi.mocked(getCachedProfile).mockResolvedValue(cached);
    const { result } = renderHook(() => useDatasetProfile("p1", version, false));
    await waitFor(() => expect(result.current.result).toEqual(cached));
    vi.mocked(openProfileSession).mockRejectedValueOnce(new Error("startup failed"));
    await expect(result.current.readIssueRows({ kind: "duplicate-rows", count: 1 }, null)).rejects.toThrow("startup failed");
    await act(async () => { await result.current.runProfile(true); });
    expect(profileDataset).toHaveBeenCalled();
    expect(result.current.error).toBeNull();
  });
});
