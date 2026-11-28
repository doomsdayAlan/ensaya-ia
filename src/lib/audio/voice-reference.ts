import type { ProjectionReference } from "./score-local.ts";

const KEY = "ensaya-ia-projection-reference";

export function loadProjectionReference(): ProjectionReference | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ProjectionReference;
    if (!Number.isFinite(parsed?.nivelMedianaDbfs)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveProjectionReference(ref: ProjectionReference) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(KEY, JSON.stringify(ref));
}

export function clearProjectionReference() {
  if (typeof localStorage === "undefined") return;
  localStorage.removeItem(KEY);
}
