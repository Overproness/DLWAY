// What a click, a bookmark or a story step does to the state of a dashboard, as plain functions over that state (Dashboard.tsx holds the state and calls these). Kept apart from the
// component so the same steps can be run, and checked, without a screen.
import type { CrossFilterState, DashboardBookmark, DashboardPage, DashboardStory, DrillthroughContext, FilterCondition } from "./types";

/** A click on a mark, as the chart frame reports it. */
export interface MarkClick {
  field: string;
  value: string | number;
  widgetId: string;
}

/** The cross-filter after a click: the clicked mark filters the other visuals, and clicking the same mark again clears it. */
export function nextCrossFilter(current: CrossFilterState | null, click: MarkClick): CrossFilterState | null {
  const same = current && current.field === click.field && String(current.value) === String(click.value) && current.sourceWidgetId === click.widgetId;
  return same ? null : { field: click.field, value: click.value, sourceWidgetId: click.widgetId };
}

/** The filter a drill-through puts on its target page: the one value that was clicked. */
export function drillthroughCondition(id: string, field: string, value: string | number): FilterCondition {
  return { id, field, fieldType: "dimension", op: "in", values: [value], scope: "page" };
}

/** The page's filters without the one a drill-through added (going back from the detail page). */
export function withoutDrillthrough(conditions: FilterCondition[], context: Pick<DrillthroughContext, "field" | "value">): FilterCondition[] {
  return conditions.filter((c) => !(c.field === context.field && c.op === "in" && String(c.values?.[0]) === String(context.value)));
}

/** The pages that offer a drill-through for a field (the pages that list it in their drill-through fields). */
export function drillthroughTargets(pages: DashboardPage[], field: string, fromPageId: string): DashboardPage[] {
  return pages.filter((p) => p.id !== fromPageId && (p.drillthroughFields ?? []).includes(field));
}

/** A bookmark of the page as it is now: its filters, the cross-filter, what each slicer has selected and which visual is selected. */
export function bookmarkOfPage(id: string, name: string, page: Pick<DashboardPage, "id" | "widgets" | "filterConditions" | "crossFilter">, selectedWidgetId: string | null): DashboardBookmark {
  const sliceSelections: Record<string, (string | number)[]> = {};
  for (const w of page.widgets) if (w.chartType === "slicer" && w.sliceSelection) sliceSelections[w.id] = w.sliceSelection;
  return { id, name, pageId: page.id, filterConditions: page.filterConditions, crossFilter: page.crossFilter, sliceSelections, selectedWidgetId };
}

/** The pages after a bookmark is applied: its page gets the bookmark's filters, cross-filter and slicer selections back. A slicer the bookmark has no selection for was untouched when it was taken, so it is cleared. */
export function applyBookmarkToPages(pages: DashboardPage[], bookmark: DashboardBookmark): DashboardPage[] {
  return pages.map((p) =>
    p.id !== bookmark.pageId
      ? p
      : {
          ...p,
          filterConditions: bookmark.filterConditions,
          crossFilter: bookmark.crossFilter,
          widgets: p.widgets.map((w) => (w.chartType === "slicer" ? { ...w, sliceSelection: bookmark.sliceSelections[w.id] ?? [] } : w)),
        },
  );
}

/** One step of a story: the bookmark it replays and the step number, kept inside the story. */
export function storyStep(story: DashboardStory, bookmarks: DashboardBookmark[], stepIndex: number): { bookmark: DashboardBookmark | undefined; stepIndex: number } {
  const clamped = Math.max(0, Math.min(stepIndex, story.pointBookmarkIds.length - 1));
  return { bookmark: bookmarks.find((b) => b.id === story.pointBookmarkIds[clamped]), stepIndex: clamped };
}
