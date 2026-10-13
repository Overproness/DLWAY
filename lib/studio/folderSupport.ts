// Whether this browser can save a project to a real folder on the person's computer. That is the
// File System Access API: Chromium browsers (Chrome, Edge, Brave, Arc, Opera) have it, Firefox and
// Safari don't. Everywhere else a project lives in the browser's own storage, which is fully
// supported — it just isn't a folder you can see in a file manager.

export function canSaveToFolder(): boolean {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

/** One sentence for the places that need to say where a browser-only project lives. */
export const BROWSER_ONLY_EXPLANATION =
  "The project is saved in this browser's own storage. It comes back when you reopen Studio in this browser, but it isn't a folder you can see in your file manager.";

export const NO_FOLDER_SUPPORT_EXPLANATION =
  "This browser can't save to a folder on your computer. Use Chrome, Edge or another Chromium-based browser if you want your project as real files.";
