// Shown at once while an admin page reads its numbers, so a click on a section or a range answers straight away.
export default function AdminLoading() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6" aria-busy="true" aria-label="Loading">
      <div className="h-7 w-80 animate-pulse rounded-md bg-muted" />
      <div className="h-12 animate-pulse rounded-xl bg-muted/60" />
      <div className="flex flex-wrap gap-3">
        {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-20 w-40 animate-pulse rounded-xl bg-muted/60" />)}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="h-60 animate-pulse rounded-xl bg-muted/50" />
        <div className="h-60 animate-pulse rounded-xl bg-muted/50" />
      </div>
      <div className="h-48 animate-pulse rounded-xl bg-muted/40" />
    </div>
  );
}
