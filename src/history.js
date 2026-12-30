import { screened } from './layerKinds.js';

// Undo history for the open project. It lives in memory only and is never
// written to browser storage.

// Imported geometry, map tiles and embedded images are replaced rather than
// edited in place, so snapshots share them instead of copying megabytes.
const shared = new Set(['tiles', 'cells', 'bounds', 'raster']);
export function copyProject(value, key) {
  if (value === null || typeof value !== 'object' || shared.has(key)) return value;
  if (key === 'features' || key === 'omitted') return [...value];
  if (Array.isArray(value)) return value.map((v) => copyProject(v));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, copyProject(v, k)]));
}

const pause = 1500;
// Each step remembers the place it was made in, such as a figure or a template, so
// undo can show what it changed.
export class History {
  constructor(limit = 100) {
    this.limit = limit;
    this.entries = [];
    this.at = -1;
  }
  #entry(project, place, label, key, time) {
    return { project: copyProject(project), place, label, key, time };
  }
  reset(project, place) {
    this.entries = [this.#entry(project, place, '')];
    this.at = 0;
    this.saved = this.entries[0];
  }
  // Consecutive edits with the same key, such as typing in one field, become one
  // step. Moving a figure's view stays one step however long it takes. A saved
  // state always stays separate so it can be returned to.
  record(project, place, label, key, now = Date.now()) {
    const top = this.entries[this.at];
    const next = this.#entry(project, place, label, key, now);
    this.entries.length = this.at + 1;
    const same = key && top.key === key && (key.startsWith('view:') || now - top.time < pause);
    if (same && top !== this.saved) this.entries[this.at] = next;
    else this.entries.push(next);
    if (this.entries.length > this.limit) this.entries.shift();
    this.at = this.entries.length - 1;
  }
  // The next edit starts a step of its own.
  seal() {
    this.entries[this.at].key = undefined;
  }
  get current() {
    return this.entries[this.at];
  }
  // Pass the entry that was written when more edits may have followed it.
  markSaved(entry = this.current) {
    this.saved = entry;
  }
  get dirty() {
    return this.entries[this.at] !== this.saved;
  }
  get undoLabel() {
    return this.at > 0 ? this.entries[this.at].label : '';
  }
  get redoLabel() {
    return this.entries[this.at + 1]?.label || '';
  }
  // The state now current, with the label and place of the step taken.
  #restore({ label, place }) {
    return { project: copyProject(this.current.project), label, place };
  }
  undo() {
    if (this.at < 1) return null;
    const undone = this.current;
    this.at--;
    return this.#restore(undone);
  }
  redo() {
    if (this.at >= this.entries.length - 1) return null;
    this.at++;
    return this.#restore(this.current);
  }
}

const geometryKeys = ['hidden', 'mode', 'vertices', 'buffer', 'units', 'hollows', 'hollowMin'];
// Layers that the outline stays off while it is simplified.
export const clearLayers = (p) => p.layers.filter((l) => l.clear).map(screened);
// Restoring a text edit should not rebuild an identical boundary.
export function sameBoundary(a, b) {
  const list = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
  return (
    geometryKeys.every((k) => a[k] === b[k]) &&
    ['features', 'types', 'foldersOff'].every((k) => list(a[k], b[k])) &&
    ['id', 'vertices', 'buffer', 'hollows'].every((k) =>
      list(
        a.groups.map((g) => g[k]),
        b.groups.map((g) => g[k]),
      ),
    ) &&
    list(
      clearLayers(a).flatMap((l) => l.features),
      clearLayers(b).flatMap((l) => l.features),
    )
  );
}
