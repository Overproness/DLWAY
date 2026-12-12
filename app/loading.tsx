import { StudioLoader } from "@/components/studio/StudioLoading";
import { StillLoading } from "@/components/layout/StillLoading";

// Shown while a page of the website is on its way from the server (on a slow connection this can take a while). It waits a moment
// before appearing, so a fast load never flashes it.
export default function Loading() {
  return (
    <div className="page-loading grid min-h-dvh place-items-center bg-background text-foreground" aria-busy="true">
      <div className="flex flex-col items-center text-center">
        <StudioLoader />
        <p role="status" className="mt-6 text-sm text-muted-foreground">Loading…</p>
        <StillLoading />
      </div>
    </div>
  );
}
