// Shared project persistence layer — localStorage-backed CRUD for saved
// Studio projects. CodeEditorView remains the single writer of *live* editor
// state (open files, tabs, tree); this module owns the saved-project list so
// other studio surfaces (the Projects view, recents) can read and mutate it
// without reaching into CodeEditorView's internals. Mutations fire
// "studio:projectsChanged" so any mounted view can stay in sync.

import type { FileItem } from "@/components/studio/CodeEditor";

export interface SavedSession {
  id?: string;
  projectName: string;
  fileTree: FileItem[];
  fileContents: Record<string, string>;
  openTabs: string[];
  activeFile: string;
  expandedFolders: string[];
  updatedAt?: number;
  sourceKey?: string;
}

export interface RecentProject {
  key: string;
  name: string;
  timestamp: number;
  projectId?: string;
}

const PROJECTS_KEY = "studio:projects";
const ACTIVE_PROJECT_KEY = "studio:activeProjectId";
const RECENTS_KEY = "studio:recentProjects";
const SESSION_KEY = "studio:lastSession";

function notifyProjectsChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("studio:projectsChanged"));
  }
}

export function createProjectId(name: string): string {
  const slug =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "project";
  const suffix =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : String(Date.now()).slice(-8);
  return `${slug}-${suffix}`;
}

export function getActiveProjectId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function setActiveProjectId(id: string | null) {
  try {
    if (id) localStorage.setItem(ACTIVE_PROJECT_KEY, id);
    else localStorage.removeItem(ACTIVE_PROJECT_KEY);
  } catch {
    /* ignore */
  }
  notifyProjectsChanged();
}

export function loadSavedProjects(): SavedSession[] {
  try {
    const projects = JSON.parse(
      localStorage.getItem(PROJECTS_KEY) || "[]",
    ) as SavedSession[];
    return Array.isArray(projects)
      ? projects
          .filter((project) => project.id && project.fileContents)
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      : [];
  } catch {
    return [];
  }
}

export function saveProjectList(projects: SavedSession[]) {
  try {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects.slice(0, 20)));
  } catch {
    /* quota */
  }
}

export function upsertProject(session: SavedSession) {
  const id = session.id || createProjectId(session.projectName);
  const projects = loadSavedProjects();
  const next = [
    { ...session, id, updatedAt: session.updatedAt || Date.now() },
    ...projects.filter((project) => project.id !== id),
  ];
  saveProjectList(next);
  notifyProjectsChanged();
}

/** Remove a saved project and any recents/active pointers referencing it. */
export function deleteProject(id: string) {
  saveProjectList(loadSavedProjects().filter((project) => project.id !== id));

  try {
    const recents: RecentProject[] = JSON.parse(
      localStorage.getItem(RECENTS_KEY) || "[]",
    );
    localStorage.setItem(
      RECENTS_KEY,
      JSON.stringify(recents.filter((r) => r.projectId !== id)),
    );
  } catch {
    /* ignore */
  }

  if (getActiveProjectId() === id) setActiveProjectId(null);

  // loadSession() falls back to this key when no saved project list entry
  // matches the active id — if it still points at the deleted project, that
  // fallback resurrects it on the next reload. Clear it too.
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw && (JSON.parse(raw) as SavedSession).id === id) {
      localStorage.removeItem(SESSION_KEY);
    }
  } catch {
    /* ignore */
  }

  notifyProjectsChanged();
}

/** Rename a saved project in place. Returns the updated record, or null if not found. */
export function renameProject(id: string, name: string): SavedSession | null {
  const projects = loadSavedProjects();
  const target = projects.find((project) => project.id === id);
  if (!target) return null;
  const updated: SavedSession = {
    ...target,
    projectName: name,
    updatedAt: Date.now(),
  };
  saveProjectList([
    updated,
    ...projects.filter((project) => project.id !== id),
  ]);
  notifyProjectsChanged();
  return updated;
}

export function saveRecentProject(
  key: string,
  name: string,
  projectId?: string,
) {
  try {
    const prev: RecentProject[] = JSON.parse(
      localStorage.getItem(RECENTS_KEY) || "[]",
    );
    const filtered = prev.filter((r) =>
      projectId ? r.projectId !== projectId : r.key !== key,
    );
    const updated = [
      { key, name, projectId, timestamp: Date.now() },
      ...filtered,
    ].slice(0, 8);
    localStorage.setItem(RECENTS_KEY, JSON.stringify(updated));
  } catch {
    /* ignore */
  }
}

export function loadRecentProjects(): RecentProject[] {
  try {
    return JSON.parse(localStorage.getItem(RECENTS_KEY) || "[]");
  } catch {
    return [];
  }
}

export function formatTimeAgo(ts: number): string {
  const sec = Math.floor((Date.now() - ts) / 1000);
  if (sec < 60) return "just now";
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}
